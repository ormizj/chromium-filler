/**
 * Pure logic for the job-URL database: the URL is the unique key, and every
 * status change is timestamped and logged — the log is what the sync merge
 * unions. A posting is `new` (waiting) or `done`.
 */

import type { JobLogStatus, JobStatusEvent, JobUrlEntry, JobUrlStats, JobUrlStatus, Settings } from './types';

/**
 * How far through the flow each status is. There are two statuses now — a
 * posting is waiting or it is done — and the rank is what the sync merge uses
 * as a *deterministic* tie-break when two devices log different statuses in the
 * same millisecond.
 *
 * Tombstones outrank everything ordinary — a removal is the user's most recent
 * word on a posting. An unrecognised status (a newer peer's) ranks -1: it is
 * never chosen as a tie-break winner by a build that cannot interpret it, while
 * the event itself is still carried in the log.
 */
export const STATUS_RANK: Record<JobUrlStatus | 'deleted', number> = {
  new: 0, done: 1, deleted: 2,
};

/**
 * What the six statuses of earlier builds mean now. Everything that said "dealt
 * with" — skipped, applied, marked done, handed off to another site — is `done`.
 * `opened` said "a tab is on it", which the queue's tab map says on its own, so
 * that posting is still waiting.
 *
 * Applied on every read by `normalizeEntry`, so stored lists, imported backups
 * and an old remote file all arrive in today's two.
 */
const LEGACY_STATUS: Record<string, JobUrlStatus> = {
  opened: 'new',
  redirected: 'done',
  applied: 'done',
  skipped: 'done',
  markedDone: 'done',
};

function currentStatus(status: JobLogStatus): JobLogStatus {
  return LEGACY_STATUS[status] ?? status;
}

/**
 * Every status a posting can be *in*, in flow order — derived from the rank
 * table rather than written out a second time. The queue filters and the row
 * status control render from it. The tombstone is not one of them — a deleted
 * posting is not shown, let alone filtered for.
 */
export const ALL_JOB_STATUSES: JobUrlStatus[] = (
  Object.keys(STATUS_RANK) as Array<JobUrlStatus | 'deleted'>
)
  .filter((s): s is JobUrlStatus => s !== 'deleted')
  .sort((a, b) => STATUS_RANK[a] - STATUS_RANK[b]);

export function statusRank(status: JobLogStatus): number {
  return STATUS_RANK[status as JobUrlStatus] ?? -1;
}

/** A status this build understands well enough to act on. */
export function isKnownStatus(status: JobLogStatus): status is JobUrlStatus {
  return status !== 'deleted' && statusRank(status) >= 0;
}

/** Removed on some device. Kept as a log entry so a sync cannot resurrect it. */
export function isDeleted(entry: JobUrlEntry): boolean {
  return entry.status === 'deleted';
}

function newId(): string {
  return (globalThis.crypto?.randomUUID?.() ?? `id-${Math.random().toString(36).slice(2)}`);
}

/**
 * A `new` event at `at`, in `batch`. The batch is written only when it is not the
 * event's own moment: a batch's id is the time of its first add, so the add that
 * starts one says it by its time alone, and every log an older build wrote reads the
 * same way — each add its own batch, which is what Clean up called a batch before.
 */
function addEvent(at: number, batch: number = at): JobStatusEvent {
  return batch === at ? { status: 'new', at } : { status: 'new', at, batch };
}

export function makeEntry(url: string, now: number, batch: number = now): JobUrlEntry {
  return {
    id: newId(),
    url,
    status: 'new',
    addedAt: now,
    updatedAt: now,
    history: [addEvent(now, batch)],
  };
}

/** An event as this build keeps it: a batch only on a `new` that joined another. */
function cleanEvent(e: JobStatusEvent): JobStatusEvent {
  const status = currentStatus(e.status);
  const batch = e.batch;
  if (status === 'new' && typeof batch === 'number' && Number.isFinite(batch) && batch !== e.at) {
    return { status, at: e.at, batch };
  }
  return { status, at: e.at };
}

/**
 * Two records of one event (`status` at `at`) as one: the one that names a batch
 * beats one that does not (an older build drops the field), and between two batches
 * the larger. A plain maximum — commutative, associative and idempotent, which is
 * what lets the sync merge and `normalizeEntry` use it in any order.
 */
export function joinEvent(a: JobStatusEvent, b: JobStatusEvent): JobStatusEvent {
  if (b.batch === undefined) return a;
  if (a.batch === undefined) return b;
  return b.batch > a.batch ? b : a;
}

/** Fields the two-step flow wrote, which nothing reads any more. */
const DROPPED_FIELDS = ['openedAt', 'appliedAt', 'sourceUrl', 'redirectUrl'] as const;

/**
 * Today's shape, whatever build wrote the entry: missing `updatedAt`/`history`
 * backfilled, old statuses mapped (`LEGACY_STATUS`) in the status *and* the log,
 * and the two-step fields dropped.
 *
 * Idempotent, which the sync merge relies on: it normalizes both sides and its
 * output again on the next run. That is why two events the mapping made identical
 * (`skipped` and `applied` at one instant) collapse to one, but two *different*
 * consecutive events are kept — collapsing those would make a merged log differ
 * from the same log normalized again.
 */
export function normalizeEntry(entry: JobUrlEntry): JobUrlEntry {
  const status = currentStatus(entry.status ?? 'new');
  const addedAt = entry.addedAt ?? Date.now();
  const seen = new Map<string, number>();
  const history: JobStatusEvent[] = [];
  for (const raw of entry.history?.length ? entry.history : [{ status, at: addedAt }]) {
    const e = cleanEvent(raw);
    const key = `${e.status} ${e.at}`;
    const at = seen.get(key);
    if (at === undefined) {
      seen.set(key, history.length);
      history.push(e);
    } else {
      history[at] = joinEvent(history[at], e);
    }
  }
  const out: JobUrlEntry = {
    ...entry,
    status,
    addedAt,
    updatedAt: entry.updatedAt ?? addedAt,
    history,
  };
  for (const key of DROPPED_FIELDS) delete (out as unknown as Record<string, unknown>)[key];
  return out;
}

/**
 * Add the URLs not already in the queue (unique by URL), returning the count and
 * the URLs themselves — the import's Undo removes exactly those.
 *
 * A *removed* posting is not "already in the queue": its tombstone is how the
 * removal syncs, not a ban. It comes back as a later `new` event in its own log
 * (never a second entry, and never a splice — see `deleteUrl`), which is also
 * what lets an Undo of an import be followed by the same paste again.
 */
export function addUrls(
  list: JobUrlEntry[],
  urls: string[],
  now: number = Date.now(),
  batch: number = now,
): { list: JobUrlEntry[]; added: number; addedUrls: string[] } {
  const index = new Map(list.map((e, i) => [e.url, i]));
  let out = [...list];
  const addedUrls: string[] = [];
  for (const url of urls) {
    const at = index.get(url);
    if (at === undefined) {
      index.set(url, out.length);
      out.push(makeEntry(url, now, batch));
      addedUrls.push(url);
    } else if (isDeleted(out[at])) {
      // A link already waiting or done is "already in the queue" and stays in its own
      // batch; a removed one comes back into the batch it is being added to.
      out = applyStatus(out, url, 'new', now, batch);
      addedUrls.push(url);
    }
  }
  return { list: out, added: addedUrls.length, addedUrls };
}

/**
 * How long after the event it takes back an Undo logs the posting's old status:
 * one millisecond, exactly. A hand cannot re-add a link that fast, so a `new` that
 * close behind a `deleted` (`restoreUrls`) or a `done` (`unfinish`) is known to be
 * an Undo, not a re-add.
 */
export const RESTORE_GAP_MS = 1;

/** A status event that is the Undo of the removal or the finish logged just before it. */
function isRestore(history: JobUrlEntry['history'], i: number): boolean {
  const prev = history[i - 1];
  if (!prev || history[i].at - prev.at !== RESTORE_GAP_MS) return false;
  return prev.status === 'deleted' || (prev.status === 'done' && history[i].status === 'new');
}

/**
 * When a posting last joined the queue: its latest `new` event, else `addedAt`.
 * The posting list sorts newest first on this, so a link added again after a
 * removal sits with today's imports rather than where it first was. Which batch
 * it is in is `batchOf`.
 *
 * The Undo of a removal is passed over (`isRestore`): it puts the posting back
 * where it was, in its own batch, instead of dating it to now.
 */
export function lastAddedAt(entry: JobUrlEntry): number {
  const add = latestAdd(entry);
  return add ? add.at : entry.addedAt;
}

function latestAdd(entry: JobUrlEntry): JobStatusEvent | undefined {
  for (let i = entry.history.length - 1; i >= 0; i--) {
    if (entry.history[i].status === 'new' && !isRestore(entry.history, i)) return entry.history[i];
  }
  return undefined;
}

/**
 * The batch a posting is in: the batch its latest add joined, else that add's own
 * time (it started one). A batch's id is the time of its first add, so an add
 * logged by an older build — no `batch` on it — is a batch of its own, exactly as
 * Clean up counted batches before. The Undo of a removal is passed over, so a
 * restored posting stays in its batch; setting one back to New keeps it there too
 * (`applyStatus`).
 */
export function batchOf(entry: JobUrlEntry): number {
  const add = latestAdd(entry);
  if (!add) return entry.addedAt;
  return add.batch ?? add.at;
}

/** Update a URL's status, appending to history and stamping timestamps. */
export function applyStatus(
  list: JobUrlEntry[],
  url: string,
  status: JobLogStatus,
  now: number = Date.now(),
  batch?: number,
): JobUrlEntry[] {
  return list.map((entry) => {
    if (entry.url !== url) return entry;
    const e = normalizeEntry(entry);
    if (e.status === status) return e; // no-op, don't spam history
    // Back to New is a later add: it keeps the posting in its batch unless told otherwise.
    const event = status === 'new' ? addEvent(now, batch ?? batchOf(e)) : { status, at: now };
    const next: JobUrlEntry = {
      ...e,
      status,
      updatedAt: now,
      history: [...e.history, event],
    };
    return next;
  });
}

/**
 * A tab the queue opened was closed: the user is done with that posting.
 *
 * Only a waiting posting moves, and only to `done` — the user's own word, which
 * closing the tab is. One already done keeps its log as it is, and one never in
 * the database is not this tab's to finish. The same list back when nothing
 * changes, so the caller can skip the write.
 */
export function finishOnClose(list: JobUrlEntry[], url: string, now: number = Date.now()): JobUrlEntry[] {
  const entry = list.find((e) => e.url === url);
  if (!entry || normalizeEntry(entry).status !== 'new') return list;
  return applyStatus(list, url, 'done', now);
}

/** Append an entry for `url` unless the database already has one. */
function ensureUrl(list: JobUrlEntry[], url: string, now: number, batch?: number): JobUrlEntry[] {
  return list.some((e) => e.url === url) ? list : [...list, makeEntry(url, now, batch)];
}

/**
 * Set a URL's status, adding it to the database first if it is not there yet.
 *
 * This is what the *user's* actions want, as opposed to the queue's. Skipping
 * happens on whatever posting is on screen, and that is routinely one
 * they opened by hand rather than imported — for which bare `applyStatus` maps
 * over a list containing no such entry and quietly changes nothing, so a skip
 * the user watched happen leaves no trace. Pairing the two here rather than at
 * each call site is deliberate: the failure is invisible, so it must not be
 * something a caller can forget.
 */
export function recordStatus(
  list: JobUrlEntry[],
  url: string,
  status: JobLogStatus,
  now: number = Date.now(),
  /** The batch a posting the database has never seen joins (the queue's, on a queue tab). */
  batch?: number,
): JobUrlEntry[] {
  return applyStatus(ensureUrl(list, url, now, batch), url, status, now);
}

/**
 * What the database currently says about one URL, or `undefined` if it has never
 * seen it.
 *
 * Exported because the *page* now needs to ask this, not just the merge rules:
 * `content/main.ts` reads it to find out whether the posting in front of the user
 * was already finished on an earlier visit, which is the one thing that retires
 * Skip. Note a tombstone answers `'deleted'` rather than `undefined` —
 * callers compare against the status they care about, so a deleted entry falls
 * out on its own without a special case here.
 */
export function statusForUrl(list: JobUrlEntry[], url: string): JobLogStatus | undefined {
  return list.find((e) => e.url === url)?.status;
}

/**
 * Delete a posting: record a tombstone rather than splice it out.
 *
 * Sync merges two databases by unioning their logs, and a union can only grow —
 * so a spliced entry is re-added by the next sync from the other device, and the
 * delete appears to work and then silently undoes itself. Logging the removal
 * keeps it a fact both devices can see, and makes un-deleting simply a later
 * event rather than a special case.
 */
export function deleteUrl(
  list: JobUrlEntry[],
  url: string,
  now: number = Date.now(),
): JobUrlEntry[] {
  return applyStatus(list, url, 'deleted', now);
}

/**
 * Tombstone many postings in one pass, all at one time — Clean up's Remove. One
 * read and one write of the list, rather than a whole-list map per link: the background writes the same list as queue tabs close, and the shorter
 * the read-modify-write, the smaller the window for either side to lose the other's.
 */
export function deleteUrls(
  list: JobUrlEntry[],
  urls: Iterable<string>,
  now: number = Date.now(),
): JobUrlEntry[] {
  const doomed = new Set(urls);
  if (doomed.size === 0) return list;
  return list.map((entry) => {
    if (!doomed.has(entry.url)) return entry;
    const e = normalizeEntry(entry);
    if (e.status === 'deleted') return e;
    return { ...e, status: 'deleted', updatedAt: now, history: [...e.history, { status: 'deleted', at: now }] };
  });
}

/** A posting as it was before a removal: what its Undo puts back. */
export interface RemovedPosting {
  url: string;
  status: JobLogStatus;
}

/**
 * The Undo of a removal: each posting goes back to **its own** previous status,
 * logged `RESTORE_GAP_MS` after its tombstone — so `lastAddedAt` and `finishedAt`
 * both know it for an Undo, and the posting keeps its place, its batch and its
 * staleness. A posting whose last word is no longer that tombstone (re-added, or
 * restored, meanwhile — here or on the other device) is left as it is.
 */
export function restoreUrls(list: JobUrlEntry[], removed: RemovedPosting[]): JobUrlEntry[] {
  const before = new Map(removed.map((r) => [r.url, r.status]));
  if (before.size === 0) return list;
  return list.map((entry) => {
    const status = before.get(entry.url);
    if (status === undefined) return entry;
    const e = normalizeEntry(entry);
    const last = e.history.at(-1);
    if (e.status !== 'deleted' || !last || last.status !== 'deleted') return entry;
    const at = last.at + RESTORE_GAP_MS;
    return { ...e, status, updatedAt: at, history: [...e.history, { status, at }] };
  });
}

/**
 * Postings → Mark done: every waiting posting in `urls` to `done`, at one time. A
 * posting already done keeps its own finish, and a removed one stays removed.
 */
export function markDone(list: JobUrlEntry[], urls: string[], now: number = Date.now()): JobUrlEntry[] {
  const wanted = new Set(urls);
  return list.map((entry) => {
    if (!wanted.has(entry.url)) return entry;
    const e = normalizeEntry(entry);
    if (e.status !== 'new') return entry;
    return applyStatus([e], e.url, 'done', now)[0];
  });
}

/**
 * The Undo of a finish the user just made in bulk — Mark done, or the tabs Open all
 * new opened and closed: each posting whose last word is a `done` logged at or after
 * `since` goes back to `new`, `RESTORE_GAP_MS` after it. `isRestore` knows that
 * event for an Undo, so the posting keeps its place, its batch and its "added" day.
 * A posting finished before `since`, or set back, re-added or removed since, is left
 * as it is.
 */
export function unfinish(list: JobUrlEntry[], urls: string[], since: number): JobUrlEntry[] {
  if (urls.length === 0) return list;
  const wanted = new Set(urls);
  return list.map((entry) => {
    if (!wanted.has(entry.url)) return entry;
    const e = normalizeEntry(entry);
    const last = e.history.at(-1);
    if (e.status !== 'done' || !last || last.status !== 'done' || last.at < since) return entry;
    const at = last.at + RESTORE_GAP_MS;
    return { ...e, status: 'new', updatedAt: at, history: [...e.history, { status: 'new', at }] };
  });
}

/**
 * Forget an entry outright, tombstone and all. For pruning only — user-facing
 * deletion is `deleteUrl`, because this cannot survive a sync.
 */
export function removeUrl(list: JobUrlEntry[], url: string): JobUrlEntry[] {
  return list.filter((e) => e.url !== url);
}

/** The postings a surface should show: everything not tombstoned. */
export function visibleUrls(list: JobUrlEntry[]): JobUrlEntry[] {
  return list.filter((e) => !isDeleted(e));
}

export const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Drop tombstones that have outlived their purpose. A tombstone only has to
 * outlast the other device's next sync; keeping them forever would grow the
 * file without bound.
 */
export function pruneTombstones(
  list: JobUrlEntry[],
  now: number = Date.now(),
  maxAgeMs: number = TOMBSTONE_TTL_MS,
): JobUrlEntry[] {
  return list.filter((e) => !isDeleted(e) || now - e.updatedAt < maxAgeMs);
}

/**
 * When a finished posting was finished: its latest move from waiting to `done`,
 * else `updatedAt`.
 *
 * A `done` logged straight after a removal is not a finish — it is the Undo of
 * that removal putting the posting back — so it is passed over and the walk goes
 * on to the finish before it. Without that, an Undo re-dated the posting to now:
 * the row read "done today", and a stale posting restored by Undo came back as
 * this batch's.
 */
export function finishedAt(entry: JobUrlEntry): number {
  const h = entry.history;
  for (let i = h.length - 1; i >= 0; i--) {
    if (h[i].status === 'done' && (i === 0 || h[i - 1].status !== 'deleted')) return h[i].at;
  }
  return entry.updatedAt;
}

/**
 * How a posting is shown: waiting, done, or **stale** — done in a batch older than
 * the one the latest queue ran (`staleBefore`; 0 = no line, nothing is stale).
 * Stale is a *view* of `done`, never a stored status: the log says only `new` and
 * `done`, the user's own word. When it was finished does not matter — the batch
 * does: a posting finished today in an older batch is that batch's business.
 * A tombstone or a newer peer's status has no view.
 */
export type JobView = 'new' | 'done' | 'stale';

export function jobView(entry: JobUrlEntry, staleBefore: number): JobView | undefined {
  if (entry.status === 'new') return 'new';
  if (entry.status !== 'done') return undefined;
  return staleBefore > 0 && batchOf(entry) < staleBefore ? 'stale' : 'done';
}

/**
 * Where the stale line falls, given the batch the latest queue ran: the one place
 * `settings.markStalePostings` is read. Off, there is no line (0).
 */
export function staleBefore(settings: Pick<Settings, 'markStalePostings'>, runBatch: number): number {
  return settings.markStalePostings ? runBatch : 0;
}

export function jobUrlStats(list: JobUrlEntry[], staleLine = 0): JobUrlStats {
  const visible = visibleUrls(list);
  const stats: JobUrlStats = { total: visible.length, new: 0, done: 0, stale: 0 };
  // A status from a newer peer counts toward `total` and nothing else — there is
  // no honest bucket for it, and inventing one would misreport the queue.
  for (const e of visible) {
    const view = jobView(e, staleLine);
    if (view) stats[view]++;
  }
  return stats;
}
