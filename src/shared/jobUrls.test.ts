import { describe, it, expect } from 'vitest';
import {
  ALL_JOB_STATUSES, addUrls, applyStatus, deleteUrl, finishOnClose, jobUrlStats, makeEntry,
  normalizeEntry, pruneTombstones, recordStatus, removeUrl, statusForUrl, TOMBSTONE_TTL_MS,
  visibleUrls, lastAddedAt, finishedAt, jobView, staleBefore, deleteUrls, restoreUrls,
  batchOf, joinEvent, markDone, unfinish, RESTORE_GAP_MS,
} from './jobUrls';
import { mergeSnapshots, emptySnapshot } from './syncState';
import type { JobUrlEntry } from './types';

describe('statusForUrl — what the database says about the page in front of you', () => {
  const list = applyStatus(addUrls([], ['a://1', 'a://2'], 1000).list, 'a://1', 'done', 2000);

  it('reports a recorded status', () => {
    expect(statusForUrl(list, 'a://1')).toBe('done');
    expect(statusForUrl(list, 'a://2')).toBe('new');
  });

  /**
   * The commonest answer by far: most pages the extension runs on were browsed
   * rather than imported, and have never been near the database.
   */
  it('is undefined for a url it has never seen', () => {
    expect(statusForUrl(list, 'a://nope')).toBeUndefined();
  });

  /**
   * A tombstone answers `'deleted'`, not `undefined`. Callers compare against the
   * one status they care about, so a deleted posting falls out of every such test
   * without this needing to know about tombstones at all.
   */
  it('reports a tombstone as deleted rather than hiding it', () => {
    expect(statusForUrl(deleteUrl(list, 'a://1', 3000), 'a://1')).toBe('deleted');
  });
});

describe('ALL_JOB_STATUSES', () => {
  /**
   * Derived from STATUS_RANK rather than typed out again, so a new status cannot
   * be added to the model without appearing everywhere it is offered as a choice.
   */
  it('is every status a posting can be in, in flow order', () => {
    expect(ALL_JOB_STATUSES).toEqual(['new', 'done']);
  });

  it('leaves out the tombstone, which is not a state a posting is shown in', () => {
    expect(ALL_JOB_STATUSES).not.toContain('deleted');
  });
});

describe('addUrls — unique by URL', () => {
  it('adds new urls with new status and history', () => {
    const { list, added } = addUrls([], ['https://x.com/1', 'https://x.com/2'], 1000);
    expect(added).toBe(2);
    expect(list.map((e) => e.url)).toEqual(['https://x.com/1', 'https://x.com/2']);
    expect(list[0].status).toBe('new');
    expect(list[0].addedAt).toBe(1000);
    expect(list[0].history).toEqual([{ status: 'new', at: 1000 }]);
  });

  it('does not add a url that already exists (URL is the unique key)', () => {
    const first = addUrls([], ['https://x.com/1'], 1000).list;
    const { list, added } = addUrls(first, ['https://x.com/1', 'https://x.com/3'], 2000);
    expect(added).toBe(1);
    expect(list.map((e) => e.url)).toEqual(['https://x.com/1', 'https://x.com/3']);
  });

  it('dedupes within the same batch', () => {
    const { list, added } = addUrls([], ['https://x.com/1', 'https://x.com/1'], 1000);
    expect(added).toBe(1);
    expect(list).toHaveLength(1);
  });

  it('names the URLs it added, so the add can be undone exactly', () => {
    const first = addUrls([], ['https://x.com/1'], 1000).list;
    const { addedUrls } = addUrls(first, ['https://x.com/1', 'https://x.com/2', 'https://x.com/3'], 2000);
    expect(addedUrls).toEqual(['https://x.com/2', 'https://x.com/3']);
  });

  it('brings back a removed posting as a later event — removing a link must not ban it', () => {
    const removed = deleteUrl(addUrls([], ['https://x.com/1'], 1000).list, 'https://x.com/1', 2000);
    const { list, added, addedUrls } = addUrls(removed, ['https://x.com/1'], 3000);
    expect(added).toBe(1);
    expect(addedUrls).toEqual(['https://x.com/1']);
    expect(list).toHaveLength(1);
    expect(list[0].status).toBe('new');
    expect(list[0].history.map((h) => h.status)).toEqual(['new', 'deleted', 'new']);
    expect(visibleUrls(list)).toHaveLength(1);
  });
});

describe('lastAddedAt — the order the posting list shows', () => {
  it('is when the posting was added', () => {
    const [e] = addUrls([], ['https://x.com/1'], 1000).list;
    expect(lastAddedAt(e)).toBe(1000);
  });

  it('is when it was last put back in the queue, for one added again after a removal', () => {
    const removed = deleteUrl(addUrls([], ['https://x.com/1'], 1000).list, 'https://x.com/1', 2000);
    const [e] = addUrls(removed, ['https://x.com/1'], 3000).list;
    expect(lastAddedAt(e)).toBe(3000);
  });

  it('is not moved by finishing it', () => {
    const [e] = applyStatus(addUrls([], ['https://x.com/1'], 1000).list, 'https://x.com/1', 'done', 5000);
    expect(lastAddedAt(e)).toBe(1000);
  });

  /**
   * An Undo of a removal is not a re-add: the posting goes back to its place in
   * the list and in its batch, instead of jumping to the top as "added now".
   */
  it('is not moved by a removal and its Undo', () => {
    const removed = deleteUrl(addUrls([], ['https://x.com/1'], 1000).list, 'https://x.com/1', 2000);
    const [e] = restoreUrls(removed, [{ url: 'https://x.com/1', status: 'new' }]);
    expect(e.status).toBe('new');
    expect(lastAddedAt(e)).toBe(1000);
  });
});

describe('deleteUrls — many tombstones in one pass', () => {
  it('tombstones exactly the given postings at one time, and leaves the rest alone', () => {
    const { list } = addUrls([], ['a://1', 'a://2', 'a://3'], 0);
    const out = deleteUrls(list, ['a://1', 'a://3'], 10);
    expect(out.map((e) => e.status)).toEqual(['deleted', 'new', 'deleted']);
    expect(out[0].history.at(-1)).toEqual({ status: 'deleted', at: 10 });
    expect(out[1]).toBe(list[1]);
  });

  it('logs nothing for a posting already removed', () => {
    const once = deleteUrls(addUrls([], ['a://1'], 0).list, ['a://1'], 10);
    expect(deleteUrls(once, ['a://1'], 20)[0].history).toHaveLength(2);
  });
});

describe('restoreUrls — the Undo of a removal', () => {
  const build = () => {
    let { list } = addUrls([], ['a://new', 'a://done'], 0);
    list = applyStatus(list, 'a://done', 'done', 100);
    return list;
  };

  it('puts each posting back in its own previous status, just after its tombstone', () => {
    const removed = deleteUrls(build(), ['a://new', 'a://done'], 1000);
    const back = restoreUrls(removed, [
      { url: 'a://new', status: 'new' }, { url: 'a://done', status: 'done' },
    ]);
    expect(back.map((e) => e.status)).toEqual(['new', 'done']);
    expect(back[0].history.at(-1)).toEqual({ status: 'new', at: 1001 });
    expect(finishedAt(back[1])).toBe(100);
  });

  /** Re-added (or restored) meanwhile, on this device or another: the later word stands. */
  it('leaves alone a posting whose last word is no longer that removal', () => {
    let list = deleteUrls(build(), ['a://new'], 1000);
    list = addUrls(list, ['a://new'], 2000).list;
    const back = restoreUrls(list, [{ url: 'a://new', status: 'new' }]);
    expect(back[0].history).toHaveLength(3);
    expect(lastAddedAt(back[0])).toBe(2000);
  });

  it('keeps a stale posting stale', () => {
    const removed = deleteUrls(build(), ['a://done'], 1000);
    const [, done] = restoreUrls(removed, [{ url: 'a://done', status: 'done' }]);
    expect(jobView(done, 500)).toBe('stale');
  });
});

describe('applyStatus — history + timestamps', () => {
  const base = addUrls([], ['https://x.com/1'], 1000).list;

  it('records a status change with timestamp and history', () => {
    const list = applyStatus(base, 'https://x.com/1', 'done', 2000);
    const e = list[0];
    expect(e.status).toBe('done');
    expect(e.updatedAt).toBe(2000);
    expect(e.history).toEqual([
      { status: 'new', at: 1000 },
      { status: 'done', at: 2000 },
    ]);
  });

  it('does not duplicate a no-op status change in history', () => {
    const list = applyStatus(base, 'https://x.com/1', 'new', 2000);
    expect(list[0].history).toHaveLength(1);
    expect(list[0].updatedAt).toBe(1000);
  });

  it('is a no-op for an unknown url', () => {
    const list = applyStatus(base, 'https://nope.com', 'done', 2000);
    expect(list).toEqual(base);
  });
});

/**
 * Skipping happens on whatever posting is in front of the user, and that is often
 * one they opened by hand rather than imported. `applyStatus` alone silently
 * drops those, so the record the user thinks they just made never existed.
 * `recordStatus` is the pairing that cannot be forgotten at a call site.
 */
describe('recordStatus — records a posting that was never queued', () => {
  const base = addUrls([], ['https://x.com/1'], 1000).list;

  it('adds an unknown url and gives it the status', () => {
    const list = recordStatus([], 'https://x.com/1', 'done', 2000);
    expect(list).toHaveLength(1);
    expect(list[0].status).toBe('done');
    expect(list[0].addedAt).toBe(2000);
  });

  it('keeps the full history when the url was already known', () => {
    const list = recordStatus(base, 'https://x.com/1', 'done', 2000);
    expect(list).toHaveLength(1);
    expect(list[0].history).toEqual([
      { status: 'new', at: 1000 },
      { status: 'done', at: 2000 },
    ]);
  });
});

describe('jobUrlStats', () => {
  it('counts by status', () => {
    let { list } = addUrls([], ['a://1', 'a://2', 'a://3'], 0);
    list = applyStatus(list, 'a://2', 'done', 1);
    list = applyStatus(list, 'a://3', 'done', 1);
    expect(jobUrlStats(list)).toEqual({ total: 3, new: 1, done: 2, stale: 0 });
  });

  it('counts a status from a newer peer toward the total only', () => {
    let { list } = addUrls([], ['a://1'], 0);
    list = applyStatus(list, 'a://1', 'interviewing', 1);
    expect(jobUrlStats(list)).toEqual({ total: 1, new: 0, done: 0, stale: 0 });
  });
});

describe('removeUrl', () => {
  it('removes by url', () => {
    const { list } = addUrls([], ['a://1', 'a://2'], 0);
    expect(removeUrl(list, 'a://1').map((e) => e.url)).toEqual(['a://2']);
  });
});

describe('deleteUrl — tombstones', () => {
  it('keeps the entry and logs the removal, so a sync cannot resurrect it', () => {
    const { list } = addUrls([], ['a://1'], 0);
    const out = deleteUrl(list, 'a://1', 10);
    expect(out).toHaveLength(1);
    expect(out[0].status).toBe('deleted');
    expect(out[0].history).toEqual([{ status: 'new', at: 0 }, { status: 'deleted', at: 10 }]);
  });

  it('is hidden from every surface by visibleUrls', () => {
    const { list } = addUrls([], ['a://1', 'a://2'], 0);
    expect(visibleUrls(deleteUrl(list, 'a://1', 10)).map((e) => e.url)).toEqual(['a://2']);
  });

  it('un-deletes by logging the old status again, as a later event', () => {
    const { list } = addUrls([], ['a://1'], 0);
    const back = applyStatus(deleteUrl(list, 'a://1', 10), 'a://1', 'done', 20);
    expect(back[0].status).toBe('done');
    expect(visibleUrls(back)).toHaveLength(1);
  });

  it('drops out of the stats it can never contribute to', () => {
    const { list } = addUrls([], ['a://1', 'a://2'], 0);
    const stats = jobUrlStats(deleteUrl(list, 'a://1', 10));
    expect(stats.total).toBe(1);
    expect(stats.new).toBe(1);
  });
});

describe('pruneTombstones', () => {
  it('keeps a fresh tombstone and forgets an expired one', () => {
    const { list } = addUrls([], ['a://1'], 0);
    const dead = deleteUrl(list, 'a://1', 1_000);
    expect(pruneTombstones(dead, 1_000 + TOMBSTONE_TTL_MS - 1)).toHaveLength(1);
    expect(pruneTombstones(dead, 1_000 + TOMBSTONE_TTL_MS)).toHaveLength(0);
  });

  it('never touches a live entry, however old', () => {
    const { list } = addUrls([], ['a://1'], 0);
    expect(pruneTombstones(list, TOMBSTONE_TTL_MS * 10)).toHaveLength(1);
  });
});

describe('normalizeEntry — legacy backfill', () => {
  it('fills missing updatedAt/history on old entries', () => {
    const legacy = { id: 'x', url: 'a://1', status: 'new', addedAt: 500 } as unknown as JobUrlEntry;
    const e = normalizeEntry(legacy);
    expect(e.updatedAt).toBe(500);
    expect(e.history).toEqual([{ status: 'new', at: 500 }]);
  });

  /**
   * Six statuses became two. Everything that meant "dealt with" is done; `opened`
   * meant "a tab is on it", which the queue's tab map now says on its own, so the
   * posting is still waiting. Mapped on every read — stored lists, imported
   * backups and an old remote file all pass through here.
   */
  it('maps every old status, in the status and in the log', () => {
    const old = {
      id: 'x', url: 'a://1', status: 'applied', addedAt: 1, updatedAt: 4,
      history: [
        { status: 'new', at: 1 }, { status: 'opened', at: 2 },
        { status: 'skipped', at: 3 }, { status: 'applied', at: 4 },
      ],
    } as JobUrlEntry;
    const e = normalizeEntry(old);
    expect(e.status).toBe('done');
    expect(e.history).toEqual([
      { status: 'new', at: 1 }, { status: 'new', at: 2 },
      { status: 'done', at: 3 }, { status: 'done', at: 4 },
    ]);
    for (const s of ['redirected', 'markedDone', 'skipped', 'applied']) {
      expect(normalizeEntry({ ...old, status: s, history: [] }).status, s).toBe('done');
    }
    expect(normalizeEntry({ ...old, status: 'opened', history: [] }).status).toBe('new');
  });

  it('drops two events the mapping made identical, and is idempotent', () => {
    const old = {
      id: 'x', url: 'a://1', status: 'applied', addedAt: 1, updatedAt: 2,
      history: [{ status: 'skipped', at: 2 }, { status: 'applied', at: 2 }],
    } as JobUrlEntry;
    const once = normalizeEntry(old);
    expect(once.history).toEqual([{ status: 'done', at: 2 }]);
    expect(normalizeEntry(once)).toEqual(once);
  });

  it('strips the fields the two-step flow used to write', () => {
    const old = {
      ...makeEntry('a://1', 1), openedAt: 2, appliedAt: 3, sourceUrl: 'a://0', redirectUrl: 'a://2',
    } as JobUrlEntry;
    const e = normalizeEntry(old) as unknown as Record<string, unknown>;
    for (const k of ['openedAt', 'appliedAt', 'sourceUrl', 'redirectUrl']) expect(e[k], k).toBeUndefined();
  });

  it('carries a status it has never heard of untouched', () => {
    const e = normalizeEntry({ ...makeEntry('a://1', 1), status: 'interviewing' });
    expect(e.status).toBe('interviewing');
  });
});

describe('finishOnClose', () => {
  const at = (status: JobUrlEntry['status']) => applyStatus([makeEntry('u', 1)], 'u', status, 2);

  it('moves a waiting posting to done', () => {
    const out = finishOnClose(at('new'), 'u', 3);
    expect(out[0].status).toBe('done');
    expect(out[0].history.at(-1)).toEqual({ status: 'done', at: 3 });
  });

  it('never rewrites a posting that already has an answer', () => {
    for (const status of ['done', 'deleted', 'interviewing']) {
      const list = at(status);
      expect(finishOnClose(list, 'u', 3), status).toBe(list);
    }
  });

  it('leaves a URL the database does not know alone', () => {
    const list = at('new');
    expect(finishOnClose(list, 'other', 3)).toBe(list);
  });
});

describe('finishedAt — when the posting was finished', () => {
  it('is the latest done event', () => {
    let { list } = addUrls([], ['a://1'], 0);
    list = applyStatus(list, 'a://1', 'done', 100);
    expect(finishedAt(list[0])).toBe(100);
  });

  /**
   * Remove then Undo logs a later `done`, but nothing was finished again: the
   * posting keeps the time it was really finished, so a stale one restored by
   * Undo comes back stale and its row does not say "done today".
   */
  it('is not moved by a removal and its undo', () => {
    let { list } = addUrls([], ['a://1'], 0);
    list = applyStatus(list, 'a://1', 'done', 100);
    list = deleteUrl(list, 'a://1', 200);
    list = applyStatus(list, 'a://1', 'done', 300);
    expect(finishedAt(list[0])).toBe(100);
  });

  it('moves when the posting is sent back to new and finished again', () => {
    let { list } = addUrls([], ['a://1'], 0);
    list = applyStatus(list, 'a://1', 'done', 100);
    list = applyStatus(list, 'a://1', 'new', 200);
    list = applyStatus(list, 'a://1', 'done', 300);
    expect(finishedAt(list[0])).toBe(300);
  });

  it('falls back to updatedAt when only a restore is logged', () => {
    const entry: JobUrlEntry = {
      id: 'x', url: 'a://1', status: 'done', addedAt: 0, updatedAt: 50,
      history: [{ status: 'deleted', at: 10 }, { status: 'done', at: 50 }],
    };
    expect(finishedAt(entry)).toBe(50);
  });
});

describe('jobView — Stale is a view of done, never a stored status', () => {
  // Two batches: 0 (old) and 500 (the one the latest queue ran).
  const build = (): JobUrlEntry[] => {
    let { list } = addUrls([], ['a://old', 'a://oldwait'], 0);
    list = addUrls(list, ['a://now', 'a://wait'], 500).list;
    list = applyStatus(list, 'a://old', 'done', 2000);
    list = applyStatus(list, 'a://now', 'done', 100);
    return list;
  };

  it('is stale when done in a batch older than the run batch — whenever it was finished', () => {
    const view = Object.fromEntries(build().map((e) => [e.url, jobView(e, 500)]));
    expect(view).toEqual({ 'a://old': 'stale', 'a://oldwait': 'new', 'a://now': 'done', 'a://wait': 'new' });
  });

  it('marks nothing stale before any queue has run', () => {
    expect(build().map((e) => jobView(e, 0))).toEqual(['done', 'new', 'done', 'new']);
  });

  it('has no view for a tombstone or a newer peer\'s status', () => {
    let list = deleteUrl(build(), 'a://old', 1000);
    list = applyStatus(list, 'a://wait', 'interviewing', 1000);
    expect(jobView(list[0], 500)).toBeUndefined();
    expect(jobView(list[3], 500)).toBeUndefined();
  });

  it('counts stale apart from done, inside the same total', () => {
    expect(jobUrlStats(build(), 500)).toEqual({ total: 4, new: 2, done: 1, stale: 1 });
  });

  it('keeps a stale posting stale through a removal and its Undo', () => {
    const removed = deleteUrls(build(), ['a://old'], 3000);
    const [back] = restoreUrls(removed, [{ url: 'a://old', status: 'done' }]);
    expect(jobView(back, 500)).toBe('stale');
  });
});

describe('staleBefore — the one reader of markStalePostings', () => {
  it('draws the line at the batch the latest queue ran, or nowhere when off', () => {
    expect(staleBefore({ markStalePostings: true }, 500)).toBe(500);
    expect(staleBefore({ markStalePostings: false }, 500)).toBe(0);
  });
});

describe('batchOf — the batch a posting is in', () => {
  it('is its own add when it started a batch', () => {
    expect(batchOf(addUrls([], ['a://1'], 1000).list[0])).toBe(1000);
  });

  it('is the batch an add joined', () => {
    const [e] = addUrls([], ['a://1'], 2000, 1000).list;
    expect(e.history).toEqual([{ status: 'new', at: 2000, batch: 1000 }]);
    expect(batchOf(e)).toBe(1000);
  });

  it('follows a re-add of a removed link into the batch it was added to', () => {
    let { list } = addUrls([], ['a://1'], 1000);
    list = deleteUrl(list, 'a://1', 1500);
    list = addUrls(list, ['a://1'], 3000, 2000).list;
    expect(batchOf(list[0])).toBe(2000);
  });

  it('stays where it was when it is set back to new', () => {
    let { list } = addUrls([], ['a://1'], 2000, 1000);
    list = applyStatus(list, 'a://1', 'done', 2500);
    list = applyStatus(list, 'a://1', 'new', 4000);
    expect(batchOf(list[0])).toBe(1000);
  });

  it('stays where it was through a removal and its Undo', () => {
    let { list } = addUrls([], ['a://1'], 2000, 1000);
    list = deleteUrls(list, ['a://1'], 3000);
    list = restoreUrls(list, [{ url: 'a://1', status: 'new' }]);
    expect(batchOf(list[0])).toBe(1000);
  });

  it('falls back to addedAt with no add in the log', () => {
    const e: JobUrlEntry = { id: 'x', url: 'a://1', status: 'done', addedAt: 7, updatedAt: 9, history: [{ status: 'done', at: 9 }] };
    expect(batchOf(e)).toBe(7);
  });
});

describe('addUrls — into a batch', () => {
  it('leaves a link already waiting or done in its own batch', () => {
    let { list } = addUrls([], ['a://1', 'a://2'], 1000);
    list = applyStatus(list, 'a://2', 'done', 1100);
    const out = addUrls(list, ['a://1', 'a://2', 'a://3'], 5000, 4000);
    expect(out.addedUrls).toEqual(['a://3']);
    expect(out.list.map(batchOf)).toEqual([1000, 1000, 4000]);
  });

  it('writes no batch on the event that starts one', () => {
    expect(addUrls([], ['a://1'], 1000, 1000).list[0].history).toEqual([{ status: 'new', at: 1000 }]);
  });
});

describe('joinEvent / normalizeEntry — the batch survives every read', () => {
  it('keeps a batch on a new event, and drops one that says nothing', () => {
    const e: JobUrlEntry = {
      id: 'x', url: 'a://1', status: 'done', addedAt: 1, updatedAt: 3,
      history: [{ status: 'new', at: 1, batch: 1 }, { status: 'new', at: 2, batch: 0.5 }, { status: 'done', at: 3, batch: 9 }],
    };
    expect(normalizeEntry(e).history).toEqual([
      { status: 'new', at: 1 }, { status: 'new', at: 2, batch: 0.5 }, { status: 'done', at: 3 },
    ]);
  });

  it('joins two copies of one event the same way in either order', () => {
    const a = { status: 'new', at: 5 };
    const b = { status: 'new', at: 5, batch: 3 };
    const c = { status: 'new', at: 5, batch: 4 };
    expect(joinEvent(a, b)).toEqual(b);
    expect(joinEvent(b, a)).toEqual(b);
    expect(joinEvent(b, c)).toEqual(c);
    expect(joinEvent(c, b)).toEqual(c);
    expect(joinEvent(b, b)).toEqual(b);
  });

  it('combines same-instant duplicates in the log, and stays idempotent', () => {
    const e: JobUrlEntry = {
      id: 'x', url: 'a://1', status: 'new', addedAt: 5, updatedAt: 5,
      history: [{ status: 'new', at: 5 }, { status: 'new', at: 5, batch: 3 }],
    };
    const once = normalizeEntry(e);
    expect(once.history).toEqual([{ status: 'new', at: 5, batch: 3 }]);
    expect(normalizeEntry(once)).toEqual(once);
  });
});

describe('markDone — many postings to done in one pass', () => {
  it('moves each waiting posting to done at one time, and leaves the rest alone', () => {
    let { list } = addUrls([], ['a://1', 'a://2', 'a://3'], 0);
    list = applyStatus(list, 'a://2', 'done', 5);
    const out = markDone(list, ['a://1', 'a://2'], 10);
    expect(out.map((e) => e.status)).toEqual(['done', 'done', 'new']);
    expect(out[0].history.at(-1)).toEqual({ status: 'done', at: 10 });
    // Already done: its finish keeps its own day.
    expect(out[1].history.at(-1)).toEqual({ status: 'done', at: 5 });
    expect(out[2]).toBe(list[2]);
  });

  it('never revives a removed posting', () => {
    const removed = deleteUrls(addUrls([], ['a://1'], 0).list, ['a://1'], 5);
    expect(markDone(removed, ['a://1'], 10)[0].status).toBe('deleted');
  });
});

describe('unfinish — the Undo of a mark done or of a tab that finished its posting', () => {
  const build = () => {
    let { list } = addUrls([], ['a://1'], 100);
    list = addUrls(list, ['a://2'], 200, 100).list; // joins batch 100
    return list;
  };

  it('puts each posting back to New just after its finish — same place, same batch', () => {
    const list = build();
    const done = markDone(list, ['a://1', 'a://2'], 1000);
    const back = unfinish(done, ['a://1', 'a://2'], 1000);
    for (const [i, e] of back.entries()) {
      expect(e.status).toBe('new');
      expect(e.history.at(-1)).toEqual({ status: 'new', at: 1000 + RESTORE_GAP_MS });
      expect(batchOf(e)).toBe(batchOf(list[i]));
      expect(lastAddedAt(e)).toBe(lastAddedAt(list[i]));
    }
  });

  it('leaves a posting finished before the action alone', () => {
    const list = applyStatus(build(), 'a://1', 'done', 500);
    const out = unfinish(markDone(list, ['a://2'], 1000), ['a://1', 'a://2'], 1000);
    expect(out[0].status).toBe('done');
    expect(out[1].status).toBe('new');
  });

  it('leaves a posting whose last word is no longer that finish alone', () => {
    let list = markDone(build(), ['a://1', 'a://2'], 1000);
    list = applyStatus(list, 'a://1', 'new', 2000); // set back by hand
    list = deleteUrls(list, ['a://2'], 2000); // removed since
    const out = unfinish(list, ['a://1', 'a://2'], 1000);
    expect(out[0].history.at(-1)).toMatchObject({ status: 'new', at: 2000 });
    expect(out[1].status).toBe('deleted');
  });

  it('treats unknown postings and an empty list of urls as a no-op', () => {
    const list = markDone(build(), ['a://1'], 1000);
    expect(unfinish(list, [], 1000)).toBe(list);
    expect(unfinish(list, ['a://nope'], 1000)[0]).toBe(list[0]);
  });

  it('merges commutatively with a peer that never saw the Undo', () => {
    const done = markDone(build(), ['a://1', 'a://2'], 1000);
    const back = unfinish(done, ['a://1', 'a://2'], 1000);
    const a = { ...emptySnapshot(), jobUrls: done };
    const b = { ...emptySnapshot(), jobUrls: back };
    const ab = mergeSnapshots(a, b).jobUrls;
    expect(mergeSnapshots(b, a).jobUrls).toEqual(ab);
    expect(ab.map((e) => e.status)).toEqual(['new', 'new']);
    expect(ab.map(batchOf)).toEqual([100, 100]);
  });
});
