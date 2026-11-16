/**
 * Sync a few seconds after anything that syncs changes on this browser.
 *
 * The worker listens to `chrome.storage.onChanged` itself rather than having each
 * save site send a message: the profile, the lessons and the hit counts are
 * written from content scripts, the popup and Options as well as from here, and a
 * listener cannot be forgotten by a new save site.
 *
 * Only the keys that mean "synced state changed" wake it: the job list, and the
 * four stamp maps — `stampedSet` dates a synced unit only when it really changed,
 * so a local-only setting, a lesson's hit count, the sync's own `syncStatus` and
 * the token in `syncAuth` never start a sync.
 *
 * The sync's *own* writes (`applySnapshot` writes the job list and the stamps)
 * wake it too. That is not filtered here: `syncIfReady('change')` compares this
 * browser with the digest the last sync left and finds nothing to send. It holds
 * whatever the browser does with a write of an unchanged value, and across a
 * worker restart.
 *
 * A debounce, not a queue: a burst of changes (typing through a profile, a queue
 * closing three tabs) is one sync. Storage events keep the worker alive well past
 * `AUTO_SYNC_DELAY_MS`, so a plain `setTimeout` is enough — no `alarms` permission.
 */

import { STAMP_KEYS } from '../shared/storage';
import { syncIfReady } from './sync';

export const AUTO_SYNC_DELAY_MS = 5_000;

const TRIGGER_KEYS = new Set<string>(['jobUrls', ...Object.values(STAMP_KEYS)]);

let timer: ReturnType<typeof setTimeout> | undefined;
let inFlight: Promise<void> | undefined;
/** A change's timer fired while a sync ran: look again once it is done. */
let again = false;

export function handleStorageChange(
  changes: Record<string, unknown>,
  area: string,
): void {
  if (area !== 'local') return;
  if (!Object.keys(changes).some((k) => TRIGGER_KEYS.has(k))) return;
  schedule();
}

function schedule(): void {
  if (timer !== undefined) clearTimeout(timer);
  timer = setTimeout(fire, AUTO_SYNC_DELAY_MS);
}

function fire(): void {
  timer = undefined;
  if (inFlight) {
    again = true;
    return;
  }
  inFlight = syncIfReady('change')
    .catch((e) => console.warn('[chromium-filler:sync] automatic sync failed', e))
    .finally(() => {
      inFlight = undefined;
      if (again) {
        again = false;
        schedule();
      }
    });
}

/** Resolves once no automatic sync is running — for tests. */
export async function autoSyncIdle(): Promise<void> {
  while (inFlight) await inFlight;
}
