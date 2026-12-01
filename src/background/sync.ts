/**
 * One sync: fetch, merge, write both ends.
 *
 * The interesting decisions are all next door — `syncState.mergeSnapshots` decides
 * what the answer is, `drive.ts` stops two devices overwriting each other. What
 * is left here is sequencing, and one rule: **runs never overlap**. Two triggers
 * landing together (the button pressed just as the browser starts) would
 * otherwise both read the same remote version and one would lose the race for
 * nothing. Serialized through a promise chain, the same way `session.ts` stops
 * two events claiming the same tab slot.
 *
 * There is no timer. Sync happens when the user asks, at browser startup, and —
 * with "Sync automatically" on — a few seconds after anything that syncs changes
 * here (`autoSync.ts`) and when Options opens. Every one of those is an event
 * that wakes the worker, which is why the extension needs no `alarms` permission.
 * The automatic ones go through `syncIfReady`, which never combines anyway.
 *
 * Every run checks whose data the far side holds before merging
 * (`syncIdentity.emailMismatch`): two different profile emails stop it, with
 * nothing written at either end, until the user presses Combine anyway.
 */

import type { SyncState } from '../shared/messages';
import { getSettings } from '../shared/storage';
import {
  clientProblem, isSyncConfigured, normalizeClient, readSyncClient, saveSyncClient,
  type SyncClient,
} from '../shared/syncConfig';
import { SYNC_SCHEMA, emptySnapshot, mergeSnapshots, type Snapshot } from '../shared/syncState';
import {
  buildSnapshot, applySnapshot, deviceFingerprint, parseSnapshot, snapshotDigest,
} from '../shared/syncSnapshot';
import { emailMismatch, type EmailMismatch } from '../shared/syncIdentity';
import { canonical } from '../shared/syncUnits';
import { connect, connectedAccount, disconnect, isConnected } from './googleAuth';
import { RemoteConflictError, download, upload, type RemoteFile } from './drive';

const KEY = 'syncStatus';
/** Enough to clear a collision; past that, something is wrong rather than busy. */
const MAX_ATTEMPTS = 3;
/** Past this, a `runningSince` is a worker that died mid-run, not a run. */
const RUN_STALE_MS = 2 * 60_000;
/** Opening Options pulls at most once a minute — a reload is not news. */
export const OPEN_THROTTLE_MS = 60_000;

interface StoredStatus {
  lastSyncAt?: number;
  lastError?: string;
  /**
   * The last run stopped because the two sides name different profile emails —
   * what the Sync tab's Combine anyway answers. Cleared by the next success.
   */
  emailMismatch?: EmailMismatch;
  /** A run started then and has not finished — the badge's "Syncing…". */
  runningSince?: number;
  /**
   * `snapshotDigest` of this browser just after the last successful sync. An
   * automatic sync whose digest still matches has nothing to send: the change
   * event that woke it was the sync's own write.
   */
  localDigest?: string;
  /**
   * The last sync that changed something here besides the job list — the profile,
   * lessons, settings, documents. An open Options page reloads on it, because a
   * dozen of its sections read storage once at load, and saving a stale profile
   * form would re-stamp the old values over what just arrived.
   */
  arrivedAt?: number;
}

let chain: Promise<unknown> = Promise.resolve();

/** Queue `fn` behind whatever sync is already running. */
function serialize<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => undefined);
  return next;
}

async function readStatus(): Promise<StoredStatus> {
  const raw = await chrome.storage.local.get(KEY);
  // `awaitingConfirm` is what older builds left while their "Combine?" prompt
  // waited; dropped here, it goes from storage with the next write.
  const { awaitingConfirm: _retired, ...status } = (raw[KEY] as StoredStatus & { awaitingConfirm?: boolean }) ?? {};
  return status;
}

async function writeStatus(patch: Partial<StoredStatus>): Promise<void> {
  await chrome.storage.local.set({ [KEY]: { ...(await readStatus()), ...patch } });
}

export async function syncState(): Promise<SyncState> {
  const [status, account, client, connected] = await Promise.all([
    readStatus(), connectedAccount(), readSyncClient(), isConnected(),
  ]);
  return {
    configured: client.clientId.length > 0,
    connected,
    clientId: client.clientId,
    account,
    lastSyncAt: status.lastSyncAt,
    lastError: status.lastError,
    running: !!status.runningSince && Date.now() - status.runningSince < RUN_STALE_MS,
    emailMismatch: status.emailMismatch,
  };
}

/**
 * Store the OAuth client the user entered, and drop the tokens if it is a
 * different one.
 *
 * A refresh token belongs to the client that issued it, so keeping it across a
 * change would leave the account line naming an account this build can no longer
 * get a token for — a connected state that fails at every sync. Forgetting it
 * asks for one more Connect and is honest about what happened.
 */
export async function setSyncClient(input: Partial<SyncClient>): Promise<SyncState> {
  const client = normalizeClient(input);
  const clearing = !client.clientId && !client.clientSecret;
  const problem = clearing ? undefined : clientProblem(client);
  if (problem) throw new Error(problem);

  const before = await readSyncClient();
  await saveSyncClient(client);
  if (before.clientId !== client.clientId) await disconnect();
  await writeStatus({ lastError: undefined });
  return syncState();
}

/** Authorize an account. Whose data it holds is checked at every sync, not here. */
export async function connectAccount(): Promise<SyncState> {
  const account = await connect();
  await writeStatus({ lastError: undefined, emailMismatch: undefined });
  return { ...(await syncState()), account };
}

export async function disconnectAccount(): Promise<SyncState> {
  await disconnect();
  await chrome.storage.local.remove(KEY);
  return syncState();
}

function decode(text: string | undefined): Snapshot {
  // Absent means this account has never synced; unreadable is a different thing
  // and `parseSnapshot` throws rather than quietly starting over, which would
  // replace a database it merely failed to understand.
  //
  // Blank counts as absent. A zero-byte file is what an interrupted create or
  // PATCH leaves behind, and refusing it was a dead end: every later sync failed
  // with "not a backup from this extension" and nothing in the UI can reset the remote
  // copy. There is no content there to protect, which is the whole difference.
  return text === undefined || text.trim() === '' ? emptySnapshot() : parseSnapshot(text);
}

/** The far side holds someone else's profile; nothing was combined. */
export class EmailMismatchError extends Error {
  constructor(readonly mismatch: EmailMismatch) {
    super(
      `Not combined: this Google account holds the details of ${mismatch.remote}, `
        + `and this browser's are ${mismatch.local}.`,
    );
    this.name = 'EmailMismatchError';
  }
}

/**
 * Fetch, merge, write back — retrying if the far side moved underneath us.
 *
 * Retrying is safe precisely because the merge is idempotent and commutative:
 * re-reading after a conflict and merging again produces the same answer as
 * having got there first.
 *
 * Before anything is written, the two sides' profile emails must not disagree
 * (`emailMismatch`), unless `combineAnyway` — checked on every pass, since a
 * retry re-reads a file the other side may just have written.
 */
async function runSync(combineAnyway: boolean): Promise<SyncState> {
  let arrived = false;
  for (let attempt = 1; ; attempt++) {
    const remote = await download();
    const local = await buildSnapshot();
    const far = decode(remote.text);
    const mismatch = combineAnyway ? undefined : emailMismatch(local, far);
    if (mismatch) throw new EmailMismatchError(mismatch);
    // What is stored locally is what goes up: `applySnapshot` prunes, and both
    // ends should be holding the same answer when this returns.
    const merged = await applySnapshot(mergeSnapshots(local, far));
    // Read back at once, before the slow upload: a change made while the upload
    // is in flight must not be folded into the digest, or it would never go up.
    const applied = await buildSnapshot();
    arrived ||= (await deviceFingerprint(applied)) !== (await deviceFingerprint(local));
    const body = { ...merged, schema: SYNC_SCHEMA };
    try {
      // Nothing new for the far side: leave its file (and its version) alone. The
      // raw text is compared, not the decoded one — an older schema still on
      // Drive has to be rewritten even when it decodes to the same answer.
      if (!remote.file || !sameContent(remote.text, body)) {
        await upload(JSON.stringify(body), remote.file as RemoteFile);
      }
      await writeStatus({
        lastSyncAt: Date.now(),
        lastError: undefined,
        emailMismatch: undefined,
        localDigest: snapshotDigest(applied),
        ...(arrived ? { arrivedAt: Date.now() } : {}),
      });
      return syncState();
    } catch (e) {
      if (!(e instanceof RemoteConflictError) || attempt >= MAX_ATTEMPTS) throw e;
      // The local side already holds the merge, so the next pass only has to
      // fold in whatever the other device wrote.
    }
  }
}

function sameContent(text: string | undefined, body: Snapshot): boolean {
  if (!text?.trim()) return false;
  try {
    return canonical(JSON.parse(text)) === canonical(body);
  } catch {
    return false;
  }
}

/**
 * Sync now.
 *
 * Connecting the wrong Google account is the plausible mistake — the two profiles
 * are meant to share one account, and picking a different one in the chooser is a
 * single misclick — and it would quietly fold a stranger's job list, profile and
 * lessons into this one. So a run whose two sides name different profile emails
 * stops (`EmailMismatchError`) and says so, and only `combineAnyway` — the Sync
 * tab's button, pressed by the user — merges past it.
 *
 * This replaced a "Combine?" prompt before the first merge: shown as a toast, it
 * could be missed, and sync then waited for it for ever with nothing saying why.
 */
export async function syncNow(combineAnyway = false): Promise<SyncState> {
  return serialize(async () => {
    let result: SyncState;
    try {
      if (!(await isSyncConfigured())) {
        throw new Error('Add your Google OAuth client below before syncing.');
      }
      if (!(await isConnected())) throw new Error('Connect a Google account first.');
      if (!(await getSettings()).syncEnabled) throw new Error('Sync is turned off.');

      // Past the guards, so a refused press does not flash "Syncing…".
      await writeStatus({ runningSince: Date.now() });
      result = await runSync(combineAnyway);
    } catch (e) {
      const message = (e as Error).message;
      const mismatch = e instanceof EmailMismatchError ? e.mismatch : undefined;
      await writeStatus({ lastError: message, emailMismatch: mismatch });
      result = { ...(await syncState()), lastError: message, emailMismatch: mismatch };
    }
    await finishRun();
    return { ...result, running: false };
  });
}

/** Clear the running mark, without touching a status a disconnect just removed. */
async function finishRun(): Promise<void> {
  const raw = await chrome.storage.local.get(KEY);
  const status = raw[KEY] as StoredStatus | undefined;
  if (!status || status.runningSince === undefined) return;
  const { runningSince: _done, ...rest } = status;
  await chrome.storage.local.set({ [KEY]: rest });
}

/** What woke an automatic sync. */
export type AutoSyncReason = 'change' | 'open' | 'startup';

/**
 * Sync if an automatic sync may run now — the one gate every sync the user did
 * not press goes through, and the one place `syncAutomatically` is read:
 *
 * - sync is on, a client is entered and an account connected;
 * - it **never** combines anyway: two different profile emails stay refused
 *   until the user presses the button (or makes the emails agree);
 * - `change` and `open` need "Sync automatically"; the startup sync predates that
 *   setting and keeps running without it;
 * - `change` runs only if this browser differs from what the last sync left
 *   (`localDigest`) — the sync's own writes wake it too;
 * - `open` runs at most once a minute.
 *
 * Silent: a failure is in `lastError` for the badge and the Sync tab.
 */
export async function syncIfReady(reason: AutoSyncReason): Promise<void> {
  const settings = await getSettings();
  if (!settings.syncEnabled) return;
  if (reason !== 'startup' && !settings.syncAutomatically) return;
  if (!(await isSyncConfigured()) || !(await isConnected())) return;
  const status = await readStatus();
  if (reason === 'open' && status.lastSyncAt && Date.now() - status.lastSyncAt < OPEN_THROTTLE_MS) return;
  if (reason === 'change' && status.localDigest
    && status.localDigest === snapshotDigest(await buildSnapshot())) return;
  await syncNow(false);
}

/**
 * Pull once when the browser starts, so a profile that was left behind is
 * current before the first posting is opened. Silent: nothing is on screen to
 * report to, and a failure is reported by the Sync section next time it is read.
 */
export async function syncOnStartup(): Promise<void> {
  await syncIfReady('startup');
}
