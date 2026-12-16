/**
 * A mock `chrome.*` API for the standalone dev harness (see dev/README-less
 * note in the repo README). It lets the REAL popup.ts / options.ts run inside
 * an ordinary browser tab — no extension install — so the UI can be iterated on
 * with instant Vite HMR.
 *
 * IMPORTANT: this is a *simulation*. `chrome.storage.local` is backed by
 * `localStorage` (so edits persist across reloads), and the content script is
 * faked so the popup's Fill / Reset buttons visibly change state. It does NOT
 * exercise real messaging, real content-script injection, or real sites — those
 * are only covered by the load-unpacked flow and the Playwright E2E suite.
 *
 * This module assigns `globalThis.chrome` at import time, so it MUST be imported
 * before any code that reads `chrome.*` (the harness imports it first).
 */

import {
  MSG, type SessionState, type StatusResponse, type SyncState,
} from '../src/shared/messages';
import { clientProblem, normalizeClient, type SyncClient } from '../src/shared/syncConfig';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import type { FieldKey, JobUrlEntry, Lesson } from '../src/shared/types';
import { applyStatus, batchOf, makeEntry } from '../src/shared/jobUrls';
import { batchProgress, nextToOpen } from '../src/shared/queue';
import { batchSummaries, nextRunBatch } from '../src/shared/batches';
import { batchName } from '../src/shared/labels';

const LS_KEY = 'cf-dev:store';

function readAll(): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || '{}');
  } catch {
    return {};
  }
}

function writeAll(obj: Record<string, unknown>): void {
  localStorage.setItem(LS_KEY, JSON.stringify(obj));
}

/**
 * `?state=fresh` — the store a brand-new profile has. The seed below ticks four
 * of the getting-started checklist's five steps off, so first-run UI is
 * otherwise unreachable in the harness.
 */
const FRESH = new URLSearchParams(location.search).get('state') === 'fresh';

/**
 * `?state=questions-long` / `answers-long` — a store some months of applying in:
 * thirty answers, a dozen details each asked a dozen ways, twenty questions set
 * aside. The lists past one page — Show more, the search box, the folded cards —
 * exist only there.
 */
const LONG = ['questions-long', 'answers-long'].includes(new URLSearchParams(location.search).get('state') ?? '');
/**
 * States that act on the store as they load — Clean up types a filter and presses
 * Remove — start from the full seed every time, or the second load would find the
 * first one's postings already gone.
 */
const STATE = new URLSearchParams(location.search).get('state') ?? '';
/**
 * Postings → Open all new past ten (`postings-confirm`, `postings-result`): the seed
 * waits on five, so these add eight more to its newest batch — from a fresh seed
 * every load, since `postings-result` acts on the store.
 */
const MANY_WAITING = ['postings-confirm', 'postings-result'].includes(STATE);
const RESEED = ['cleanup', 'cleanup-removed'].includes(STATE) || MANY_WAITING;

/** Seed realistic data on first run so the UI isn't empty. */
function seedIfEmpty(): void {
  const all = readAll();
  // Versioned: bump it whenever the seed's shape changes, or a browser that ran the
  // harness before keeps the old store and shows none of the new data.
  const mode = FRESH ? 'fresh' : LONG ? 'long-v2' : 'full-v13';
  // Keyed on the mode, not on a bare flag: the two share one localStorage, so
  // `?state=fresh` would otherwise inherit whatever the last page seeded — and
  // the page after it would inherit the empty store.
  if (all.__seeded === mode && !RESEED) return;
  if (FRESH) { writeAll({ __seeded: mode }); return; }
  if (LONG) { writeAll({ __seeded: mode, ...longSeed() }); return; }
  writeAll({
    __seeded: mode,
    profile: {
      values: {
        firstName: 'Ada',
        lastName: 'Lovelace',
        fullName: 'Ada Lovelace',
        email: 'ada@example.com',
        phone: '+1 555 123 4567',
        phoneLocal: '(555) 123-4567',
        city: 'London',
        coverLetter: 'I love building widgets.',
        additionalInfo: 'Available from March; happy to relocate within Europe.',
      },
      keywords: { firstName: ['christian name'] },
      // Two the user made, and three remembered from answers on forms — newest first
      // in Options, the learned ones marked and filling the questions they came from.
      customFields: [
        { id: 'c_exp', label: 'Years of experience', kind: 'text', value: '7', keywords: ['experience in years'] },
        { id: 'c_visa', label: 'Need sponsorship', kind: 'yesNo', value: 'No', keywords: ['visa sponsorship', 'right to work'] },
        { id: 'c_notice', label: 'Notice period', kind: 'text', value: '1 month', keywords: [], learned: true, createdAt: Date.now() - 3 * 86_400_000 },
        { id: 'c_ref', label: 'Name', kind: 'text', value: 'Grace Hopper', keywords: [], learned: true, createdAt: Date.now() - 2 * 86_400_000 },
        { id: 'c_adult', label: 'Are you over 18?', kind: 'yesNo', value: 'Yes', keywords: [], learned: true, createdAt: Date.now() - 3_600_000 },
      ],
    },
    lessons: seedLessons(),
    // A queue with something in it: an empty one hides every session control,
    // which is the part of the UI most worth iterating on.
    jobUrls: seedJobUrls(),
    // The latest queue ran the middle batch (so the oldest one's done are Stale),
    // and the links since then went into the newest, which Add to still points at.
    queueRunBatch: BATCH_RUN,
    queueAddTarget: BATCH_NEW,
    settings: DEFAULT_SETTINGS,
    // A cover-letter file and no CV: Options then shows a held document (with
    // Preview · Download) and an empty one, and the checklist keeps its open step.
    coverLetterFile: {
      name: 'cover-letter.pdf', type: 'application/pdf', uploadedAt: Date.now() - 5 * 86_400_000,
      dataBase64: SEED_PDF,
    },
  });
}

/** A one-page PDF ("Ada Lovelace - Cover letter"), so Preview has something real to open. */
const SEED_PDF =
  'JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA1OTUgODQyXSAvQ29udGVudHMgNCAwIFIgL1Jlc291cmNlcyA8PCAvRm9udCA8PCAvRjEgNSAwIFIgPj4gPj4gPj4KZW5kb2JqCjQgMCBvYmoKPDwgL0xlbmd0aCA1OCA+PgpzdHJlYW0KQlQgL0YxIDE4IFRmIDcyIDc2MCBUZCAoQWRhIExvdmVsYWNlIC0gQ292ZXIgbGV0dGVyKSBUaiBFVAplbmRzdHJlYW0KZW5kb2JqCjUgMCBvYmoKPDwgL1R5cGUgL0ZvbnQgL1N1YnR5cGUgL1R5cGUxIC9CYXNlRm9udCAvSGVsdmV0aWNhID4+CmVuZG9iagp4cmVmCjAgNgowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMDkgMDAwMDAgbiAKMDAwMDAwMDA1OCAwMDAwMCBuIAowMDAwMDAwMTE1IDAwMDAwIG4gCjAwMDAwMDAyNDEgMDAwMDAgbiAKMDAwMDAwMDM0OSAwMDAwMCBuIAp0cmFpbGVyCjw8IC9TaXplIDYgL1Jvb3QgMSAwIFIgPj4Kc3RhcnR4cmVmCjQxOQolJUVPRgo=';

function seedLessons(): Lesson[] {
  const at = Date.now() - 86_400_000;
  return [
    { id: 'l1', signature: { question: 'given name', kind: 'text' }, target: { field: 'firstName' }, label: 'Given name', taughtOn: 'jobs.acme.test', createdAt: at, hits: 4 },
    { id: 'l2', signature: { question: 'where are you based', kind: 'text' }, target: { field: 'city' }, label: 'Where are you based?', taughtOn: 'careers.widget.dev', createdAt: at, hits: 2 },
    { id: 'l3', signature: { question: 'name', kind: 'text', section: 'reference 1' }, target: { field: 'c_ref' }, label: 'Name', taughtOn: 'boards.example', createdAt: at, hits: 0 },
    { id: 'l4', signature: { question: 'how many years have you worked with kubernetes', kind: 'number' }, target: { field: 'c_exp' }, label: 'How many years have you worked with Kubernetes?', taughtOn: 'jobs.acme.test', createdAt: at, hits: 1 },
    { id: 'l5', signature: { question: 'how did you hear about us', kind: 'select' }, target: { ignore: true }, label: 'How did you hear about us?', taughtOn: 'jobs.acme.test', createdAt: at, hits: 6 },
    { id: 'l6', signature: { question: '', kind: 'text', host: 'boards.example' }, target: { field: 'phone' }, label: 'Unlabelled field', taughtOn: 'boards.example', createdAt: at, hits: 1 },
    { id: 'l7', signature: { question: 'notice period', kind: 'text' }, target: { field: 'c_notice' }, label: 'Notice period', taughtOn: 'jobs.acme.test', createdAt: at, hits: 3 },
    { id: 'l8', signature: { question: 'when could you start', kind: 'text' }, target: { field: 'c_notice' }, label: 'When could you start?', taughtOn: 'careers.widget.dev', createdAt: at, hits: 1 },
    { id: 'l9', signature: { question: 'are you over 18', kind: 'radio', options: 'yes|no' }, target: { field: 'c_adult' }, label: 'Are you over 18?', taughtOn: 'boards.example', createdAt: at, hits: 0 },
    { id: 'l10', signature: { question: 'preferred contact', kind: 'text' }, target: { field: 'email' }, label: 'Preferred contact', taughtOn: 'jobs.acme.test', createdAt: at, hits: 2 },
    { id: 'l11', signature: { question: 'expected salary', kind: 'text', host: 'jobs.acme.test' }, target: { ignore: true }, label: 'Expected salary', taughtOn: 'jobs.acme.test', createdAt: at + 1, hits: 0 },
  ];
}

function longSeed(): Record<string, unknown> {
  const at = Date.now() - 30 * 86_400_000;
  const topics = ['Notice period', 'Salary expectation', 'Years with React', 'Years with Python', 'Willing to relocate',
    'Earliest start date', 'Driving licence', 'Security clearance', 'Preferred pronouns', 'Highest degree',
    'University', 'Graduation year', 'Languages spoken', 'Portfolio', 'GitHub', 'Remote preference',
    'Travel percentage', 'Current employer', 'Current title', 'Referral', 'Visa status', 'Military service',
    'Hours per week', 'Shift preference', 'Certifications', 'Management experience', 'Team size managed',
    'Industry', 'Reason for leaving', 'Over 18'];
  const customFields = topics.map((label, i) => ({
    id: `c_${i}`, label, kind: label === 'Over 18' || label === 'Driving licence' ? 'yesNo' : 'text',
    value: label === 'Over 18' || label === 'Driving licence' ? 'Yes' : `Answer ${i + 1}`,
    keywords: [], learned: i % 3 !== 0, createdAt: at + i * 86_400_000,
  }));
  const details = ['firstName', 'lastName', 'fullName', 'email', 'phone', 'phoneLocal', 'city', 'country',
    'linkedin', 'website', 'address', 'zip'];
  const lessons: Lesson[] = [];
  details.forEach((field, d) => {
    for (let q = 0; q < 4 + (d % 4) * 3; q++) {
      lessons.push({ id: `la${d}_${q}`, signature: { question: `${field} question ${q}`, kind: 'text' },
        target: { field: field as FieldKey }, label: `${field.replace(/([A-Z])/g, ' $1').toLowerCase()} — asked way ${q + 1}`,
        taughtOn: 'jobs.acme.test', createdAt: at + q, hits: q });
    }
  });
  customFields.forEach((f, i) => lessons.push({ id: `lc${i}`, signature: { question: f.label.toLowerCase(), kind: 'text' },
    target: { field: f.id }, label: f.label, taughtOn: 'careers.widget.dev', createdAt: f.createdAt, hits: 1 }));
  for (let i = 0; i < 20; i++) {
    lessons.push({ id: `li${i}`, signature: { question: `set aside ${i}`, kind: 'text', host: i % 2 ? 'jobs.acme.test' : undefined },
      target: { ignore: true }, label: `Set-aside question number ${i + 1}`, taughtOn: 'boards.example', createdAt: at + i * 3_600_000, hits: 0 });
  }
  return {
    profile: {
      values: { firstName: 'Ada', lastName: 'Lovelace', fullName: 'Ada Lovelace', email: 'ada@example.com',
        phone: '+1 555 123 4567', phoneLocal: '(555) 123-4567', city: 'London', country: 'United Kingdom',
        linkedin: 'linkedin.com/in/ada', website: 'ada.dev', address: '12 St James’s Square', zip: 'SW1Y 4JH' },
      keywords: { firstName: ['christian name', 'forename'], email: ['e-mail address'] },
      customFields,
    },
    lessons,
    jobUrls: seedJobUrls(),
    settings: DEFAULT_SETTINGS,
  };
}

const HOUR = 3600_000;
/**
 * Four batches, one in each state the batch cards draw: six days ago (all done —
 * Stale), yesterday (the queue's — In progress, or Running with `?queue=running`),
 * ten hours ago (all done, newer than the run — Finished), three hours ago (Not
 * started).
 */
const BATCH_OLD = Date.now() - 6 * 24 * HOUR;
const BATCH_RUN = Date.now() - 26 * HOUR;
const BATCH_DONE = Date.now() - 10 * HOUR;
const BATCH_NEW = Date.now() - 3 * HOUR;

/**
 * Sixteen postings in four batches — what Start, Add to and the Batch lists of
 * Postings and Clean up name:
 * - six days ago: five, all done — Stale (its filter, its tile, Clean up's Stale);
 * - yesterday, the batch the latest queue ran: four done, three waiting — two
 *   of them added later into the same batch (Add to);
 * - ten hours ago: two, both done — Finished, not Stale (newer than the run);
 * - three hours ago: two waiting.
 * Every fourth is a LinkedIn link, for Clean up's site chips and "Link has".
 */
function seedJobUrls(): JobUrlEntry[] {
  const hosts = ['boards.example', 'jobs.acme.test', 'careers.widget.dev', 'www.linkedin.com'];
  return Array.from({ length: 16 }, (_, i) => {
    const host = hosts[i % hosts.length];
    const path = host === 'www.linkedin.com' ? `jobs/view/${38000 + i}` : `postings/${1000 + i}`;
    const url = `https://${host}/${path}`;
    if (i < 5) {
      const entry = makeEntry(url, BATCH_OLD);
      return applyStatus([entry], url, 'done', BATCH_OLD + (i + 1) * HOUR)[0];
    }
    if (i < 9) {
      const entry = makeEntry(url, BATCH_RUN);
      return applyStatus([entry], url, 'done', BATCH_RUN + (i + 1) * HOUR)[0];
    }
    if (i < 12) return makeEntry(url, i < 10 ? BATCH_RUN : BATCH_RUN + 5 * HOUR, BATCH_RUN);
    if (i < 14) return makeEntry(url, BATCH_NEW);
    const entry = makeEntry(url, BATCH_DONE);
    return applyStatus([entry], url, 'done', BATCH_DONE + (i - 13) * HOUR)[0];
  });
}
seedIfEmpty();
if (MANY_WAITING) {
  const all = readAll();
  const list = (all.jobUrls as JobUrlEntry[]) ?? [];
  const newest = list.reduce((a, b) => (b.addedAt > a.addedAt ? b : a));
  const more = Array.from({ length: 8 }, (_, i) =>
    makeEntry(`https://jobs.many.test/postings/${i + 1}`, newest.addedAt + (i + 1) * 60_000, batchOf(newest)));
  writeAll({ ...all, jobUrls: [...list, ...more] });
}

type StorageKeys = string | string[] | Record<string, unknown> | null | undefined;

function storageGet(keys: StorageKeys): Promise<Record<string, unknown>> {
  const all = readAll();
  if (keys == null) return Promise.resolve({ ...all });
  const out: Record<string, unknown> = {};
  if (typeof keys === 'string') {
    if (keys in all) out[keys] = all[keys];
  } else if (Array.isArray(keys)) {
    for (const k of keys) if (k in all) out[k] = all[k];
  } else {
    for (const [k, def] of Object.entries(keys)) out[k] = k in all ? all[k] : def;
  }
  return Promise.resolve(out);
}

function storageSet(items: Record<string, unknown>): Promise<void> {
  const all = readAll();
  writeAll({ ...all, ...items });
  return Promise.resolve();
}

function storageRemove(keys: string | string[]): Promise<void> {
  const all = readAll();
  for (const k of Array.isArray(keys) ? keys : [keys]) delete all[k];
  writeAll(all);
  return Promise.resolve();
}

/* --- Fake content script: the popup talks to a "matched" page. --- */

let hasRun = false;
const REPORTED = 6;
const FILLED = 5;

function fakeStatus(): StatusResponse {
  return {
    filledCount: hasRun ? FILLED : 0,
    reportedCount: hasRun ? REPORTED : 0,
    fresh: hasRun ? REPORTED - FILLED : 0,
    hasRun,
    inQueue: sessionActive,
  };
}

function contentReply(msg: { type?: string }): StatusResponse {
  if (msg?.type === MSG.RUN) hasRun = true;
  if (msg?.type === MSG.RESET) hasRun = false;
  return fakeStatus();
}

/* --- Fake queue session: enough to drive the options queue UI. --- */

let sessionActive = false;
/** The batch the simulated queue runs. */
let sessionRun: number | undefined;
let sessionBatch = DEFAULT_SETTINGS.sessionBatchSize;
/** URLs the simulated session has "open"; no real tabs exist in the harness. */
let openUrls: string[] = [];

function readJobUrls(): JobUrlEntry[] {
  return (readAll().jobUrls as JobUrlEntry[]) ?? [];
}

function writeJobUrls(list: JobUrlEntry[]): void {
  writeAll({ ...readAll(), jobUrls: list });
  changeListeners.forEach((fn) => fn({}, 'local'));
}

/** The batch a report is about: the running one, else the one Start would run. */
function reportedBatch(): number | undefined {
  if (sessionActive) return sessionRun;
  return nextRunBatch(readJobUrls(), { lastRun: readAll().queueRunBatch as number | undefined });
}

function sessionSnapshot(): SessionState {
  const list = readJobUrls();
  const batch = reportedBatch();
  return {
    active: sessionActive,
    batchSize: sessionBatch,
    batch,
    batchName: batch === undefined ? undefined : batchName(batch, batchSummaries(list).map((b) => b.id)),
    // Scoped as the background scopes it: the batch's own postings.
    progress: batchProgress(list, openUrls, batch),
  };
}

/** Start a queue on `batch` (else the one Start offers), as the background does. */
function startQueue(batch?: number): void {
  const run = batch ?? reportedBatch();
  if (run === undefined) return;
  sessionActive = true;
  sessionRun = run;
  openUrls = [];
  writeAll({ ...readAll(), queueRunBatch: run, queueAddTarget: undefined });
  topUp();
}

/**
 * `&queue=running` (on `page=popup` or `page=options`) — a queue already running:
 * the popup's queue block with Stop queue. Without it no queue runs until Start
 * is pressed.
 */
function seedQueue(mode: string | null): void {
  if (mode === 'running') startQueue();
}
seedQueue(new URLSearchParams(location.search).get('queue'));

/** Mirror the background's top-up: open enough of the batch's postings to fill the window. */
function topUp(): void {
  if (!sessionActive) return;
  const urls = nextToOpen(readJobUrls(), openUrls, sessionBatch, [], sessionRun);
  if (urls.length === 0) return;
  openUrls = [...openUrls, ...urls];
  // eslint-disable-next-line no-console
  console.log('[mock chrome] session opened', urls);
}

/* --- Fake sync: enough to walk through entering an OAuth client. --- */

function readSyncClientSync(): SyncClient {
  return normalizeClient(readAll().syncClient as Partial<SyncClient> | undefined);
}

/**
 * `&sync=synced|running|failed|mismatch|never` — a connected account in that
 * state, for the sync badge in the Options top bar and the popup's footer line.
 * Without it the harness is never connected: there is no OAuth flow behind it.
 */
const SYNC_MODE = new URLSearchParams(location.search).get('sync');

function fakeSyncState(): SyncState {
  const { clientId } = readSyncClientSync();
  if (SYNC_MODE) {
    const connected: SyncState = {
      configured: true, connected: true, clientId: '1234.apps.googleusercontent.com', account: 'ada@example.com',
    };
    const now = Date.now();
    switch (SYNC_MODE) {
      case 'running': return { ...connected, running: true, lastSyncAt: now - 20 * 60_000 };
      case 'failed': return { ...connected, lastSyncAt: now - 3 * 3600_000, lastError: 'Could not reach Google Drive.' };
      // The wrong-account guard: the far side names another profile email.
      case 'mismatch': return {
        ...connected,
        lastSyncAt: Date.now() - 3 * 60 * 60_000,
        lastError: 'Not combined: this Google account holds the details of grace@example.com, '
          + 'and this browser\'s are ada@example.com.',
        emailMismatch: { local: 'ada@example.com', remote: 'grace@example.com' },
      };
      case 'never': return connected;
      default: return { ...connected, lastSyncAt: now - 2 * 60_000 };
    }
  }
  return { configured: clientId.length > 0, connected: false, clientId };
}

function backgroundReply(
  msg: {
    type?: string; batchSize?: number; batch?: number; url?: string; urls?: string[]; clientId?: string;
    clientSecret?: string;
  },
): unknown {
  switch (msg?.type) {
    case MSG.SYNC_STATE:
      return fakeSyncState();
    case MSG.SYNC_SET_CLIENT: {
      const client = normalizeClient({ clientId: msg.clientId, clientSecret: msg.clientSecret });
      const clearing = !client.clientId && !client.clientSecret;
      const problem = clearing ? undefined : clientProblem(client);
      if (problem) return { error: problem };
      writeAll({ ...readAll(), syncClient: clearing ? undefined : client });
      return fakeSyncState();
    }
    case MSG.SESSION_START:
      if (msg.batchSize) sessionBatch = msg.batchSize;
      if (sessionActive) topUp();
      else startQueue(msg.batch);
      changeListeners.forEach((fn) => fn({}, 'local'));
      return sessionSnapshot();
    case MSG.SESSION_STOP:
      // Its tabs close; their postings stay waiting.
      sessionActive = false;
      openUrls = [];
      return sessionSnapshot();
    case MSG.SESSION_SKIP:
      if (msg.url) {
        openUrls = openUrls.filter((u) => u !== msg.url);
        writeJobUrls(applyStatus(readJobUrls(), msg.url, 'done'));
      }
      topUp();
      return sessionSnapshot();
    case MSG.SESSION_STATE:
      return sessionSnapshot();
    // Postings → Open all new: nothing opens in the harness; its Undo closes "them".
    case MSG.OPEN_URLS:
      return { ok: true, since: Date.now() };
    case MSG.UNDO_OPEN:
      return { ok: true, closed: msg.urls?.length ?? 0 };
    case MSG.QUEUE_TAB:
      return {
        inQueue: sessionActive, active: sessionActive, batchName: sessionSnapshot().batchName,
        progress: sessionSnapshot().progress,
      };
    default:
      return { ok: true };
  }
}

type ChangeListener = (changes: Record<string, unknown>, area: string) => void;
const changeListeners: ChangeListener[] = [];

const mockChrome = {
  storage: {
    local: {
      get: storageGet,
      set: storageSet,
      remove: storageRemove,
      clear: () => {
        localStorage.removeItem(LS_KEY);
        seedIfEmpty();
        return Promise.resolve();
      },
    },
    onChanged: {
      addListener(fn: ChangeListener) { changeListeners.push(fn); },
      removeListener(fn: ChangeListener) {
        const i = changeListeners.indexOf(fn);
        if (i >= 0) changeListeners.splice(i, 1);
      },
    },
  },
  runtime: {
    // Session messages get a simulated background; the rest just log.
    sendMessage(msg: unknown, cb?: (r: unknown) => void) {
      // eslint-disable-next-line no-console
      console.log('[mock chrome] runtime.sendMessage', msg);
      const reply = backgroundReply(msg as { type?: string });
      cb?.(reply);
      return Promise.resolve(reply);
    },
    onMessage: { addListener() {}, removeListener() {} },
    // The popup renders the build stamp from the manifest; without this the
    // whole popup throws before its first render.
    getManifest: () => ({ version: '0.0.0-dev' }),
    getURL: (p: string) => p,
    openOptionsPage: () => {
      // eslint-disable-next-line no-console
      console.log('[mock chrome] openOptionsPage()');
    },
    lastError: undefined as chrome.runtime.LastError | undefined,
  },
  // The Sync tab shows the redirect URI to paste into Google Cloud, and reads it
  // at init — without this the whole options page throws before its first render.
  identity: {
    getRedirectURL: () => 'https://dev-extension-id.chromiumapp.org/',
  },
  tabs: {
    query: () =>
      Promise.resolve([
        { id: 1, active: true, url: 'https://example.com/sample-form.html' },
      ]),
    // popup uses the callback form of sendMessage — with `{ frameId: 0 }` before the
    // callback for the questions only the top frame answers.
    sendMessage(_tabId: number, msg: { type?: string }, ...rest: unknown[]) {
      const cb = rest.find((r) => typeof r === 'function') as ((r: unknown) => void) | undefined;
      const reply = contentReply(msg);
      cb?.(reply);
      return Promise.resolve(reply);
    },
    create: (props: unknown) => {
      // eslint-disable-next-line no-console
      console.log('[mock chrome] tabs.create', props);
      return Promise.resolve({ id: Date.now() });
    },
  },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).chrome = mockChrome;
