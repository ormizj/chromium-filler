/**
 * Pure logic for the job-queue session — the flow that turns a 60-link import
 * into something a person can actually work through.
 *
 * The queue is *derived* from the job-URL database rather than copied into a
 * separate list: an entry with status `new` is waiting, and anything else has
 * already been dealt with. That keeps one source of truth, so importing more
 * URLs or editing a status by hand feed the queue automatically.
 *
 * The session itself is a window, not a dump: at most `batchSize` tabs exist at
 * once, and closing one is what pulls in the next.
 */

import type { JobUrlEntry } from './types';
import { batchOf, visibleUrls } from './jobUrls';

/** Statuses that mean "this posting still needs to be looked at". */
const WAITING = 'new';

/**
 * The URLs to open right now: the oldest waiting entries of the running batch,
 * enough to bring the number of open tabs back up to `batchSize` (tabs at once —
 * the setting's name predates batches).
 *
 * `inFlight` is passed in rather than inferred from status because status does
 * not say it: a posting with a tab on it is still `new` until the user finishes
 * it. Trusting status alone would open the same posting twice.
 *
 * `seen` is everything this session has already opened, for the same reason: a
 * posting whose tab was closed without finishing it (a finish that lost a
 * race) is still `new`, and must not come straight back.
 * It takes no slot — only `inFlight` does.
 */
export function nextToOpen(
  list: JobUrlEntry[],
  inFlight: string[],
  batchSize: number,
  seen: string[] = [],
  /** Only this batch's postings (`batchOf`) — the one the queue is running. */
  batch?: number,
): string[] {
  const slots = Math.min(batchSize, batchSize - inFlight.length);
  if (slots <= 0) return [];
  const open = new Set([...inFlight, ...seen]);
  const out: string[] = [];
  for (const entry of list) {
    if (out.length >= slots) break;
    if (entry.status !== WAITING || open.has(entry.url)) continue;
    if (batch !== undefined && batchOf(entry) !== batch) continue;
    out.push(entry.url);
  }
  return out;
}

export interface QueueProgress {
  /** The batch's postings: waiting, open, and done (see `batchProgress`). */
  total: number;
  /** Waiting to be opened. */
  queued: number;
  /** Tabs open right now. Their postings are still `new`, but not `queued`. */
  inFlight: number;
  /** Postings the user finished — closed, skipped or marked done by hand. */
  done: number;
  /** `done / total`, clamped to 0 for an empty database. */
  ratio: number;
}

/**
 * Summarize one batch for the popup, card, chip and Options headers: its own
 * postings, waiting, open or done — so a batch of 60 stopped at 9 and started again
 * reads 9/60, however long ago those nine were finished. Links added to the batch
 * while it runs join its total. Without a batch, the whole database.
 */
export function batchProgress(rawList: JobUrlEntry[], inFlight: string[], batch?: number): QueueProgress {
  // A tombstone is a posting the user removed; counting it would leave the
  // session reporting progress against a denominator it can never finish.
  const list = visibleUrls(rawList);
  const open = new Set(inFlight);
  let queued = 0;
  let done = 0;
  let live = 0;
  for (const entry of list) {
    if (batch !== undefined && batchOf(entry) !== batch) continue;
    if (entry.status === WAITING) {
      // A waiting posting with a tab on it is in flight, not queued.
      if (open.has(entry.url)) live++;
      else queued++;
    } else if (entry.status === 'done') {
      done++;
    }
  }
  const total = queued + live + done;
  return {
    total,
    queued,
    inFlight: live,
    done,
    ratio: total === 0 ? 0 : done / total,
  };
}
