import { describe, it, expect } from 'vitest';
import type { JobUrlEntry, JobUrlStatus } from './types';
import { makeEntry } from './jobUrls';
import { batchProgress, nextToOpen } from './queue';

/** Build a list from `[url, status]` pairs, preserving order. */
function list(...pairs: Array<[string, JobUrlStatus | (string & {})]>): JobUrlEntry[] {
  return pairs.map(([url, status]) => ({ ...makeEntry(url, 1000), status }));
}

describe('nextToOpen', () => {
  it('returns the "new" URLs in list order, up to the batch size', () => {
    const l = list(['a', 'new'], ['b', 'new'], ['c', 'new'], ['d', 'new']);
    expect(nextToOpen(l, [], 2)).toEqual(['a', 'b']);
  });

  it('only counts free slots — in-flight tabs occupy the batch', () => {
    const l = list(['a', 'new'], ['b', 'new'], ['c', 'new'], ['d', 'new']);
    expect(nextToOpen(l, ['a'], 3)).toEqual(['b', 'c']);
  });

  it('returns nothing when the batch is already full', () => {
    const l = list(['a', 'new'], ['b', 'new'], ['c', 'new']);
    expect(nextToOpen(l, ['a', 'b'], 2)).toEqual([]);
  });

  it('never re-opens a URL that is already in flight', () => {
    // A URL can still read "new" if the status write lost a race with the open.
    const l = list(['a', 'new'], ['b', 'new']);
    expect(nextToOpen(l, ['a'], 5)).toEqual(['b']);
  });

  it('skips every status except "new" — done and a newer peer\'s status are dealt with', () => {
    const l = list(['a', 'done'], ['b', 'interviewing'], ['c', 'deleted'], ['e', 'new']);
    expect(nextToOpen(l, [], 5)).toEqual(['e']);
  });

  /**
   * A posting stays `new` while its tab is open, and after it closes when
   * `markDoneOnClose` is off. Without the session's own record of what it has
   * opened, it would come straight back in the next top-up.
   */
  it('never re-opens a posting this session already opened', () => {
    const l = list(['a', 'new'], ['b', 'new'], ['c', 'new']);
    expect(nextToOpen(l, [], 2, ['a'])).toEqual(['b', 'c']);
  });

  it('returns an empty batch for an empty queue, a zero batch size, or a negative one', () => {
    expect(nextToOpen([], [], 5)).toEqual([]);
    expect(nextToOpen(list(['a', 'new']), [], 0)).toEqual([]);
    expect(nextToOpen(list(['a', 'new']), [], -1)).toEqual([]);
  });

  it('does not go negative when more tabs are open than the batch allows', () => {
    // The user can lower the batch size mid-session, or open tabs by hand.
    const l = list(['a', 'new'], ['b', 'new'], ['c', 'new'], ['d', 'new']);
    expect(nextToOpen(l, ['a', 'b', 'c'], 2)).toEqual([]);
  });
});

describe('batchProgress', () => {
  /** A posting with a tab on it is still waiting — the tab map says it is live. */
  it('summarizes the queue for the session headers', () => {
    const l = list(['a', 'new'], ['b', 'new'], ['c', 'new'], ['d', 'done'], ['e', 'done']);
    expect(batchProgress(l, ['c'])).toEqual({
      total: 5,
      queued: 2,
      inFlight: 1,
      done: 2,
      ratio: 0.4,
    });
  });

  it('ignores in-flight URLs that are no longer in the database', () => {
    const l = list(['a', 'new']);
    expect(batchProgress(l, ['gone']).inFlight).toBe(0);
  });

  it('reports a zero ratio for an empty database rather than dividing by zero', () => {
    expect(batchProgress([], [])).toEqual({
      total: 0, queued: 0, inFlight: 0, done: 0, ratio: 0,
    });
  });

  describe('scoped to a batch', () => {
    /** In batch `batch`, finished at `at` when given. */
    const posting = (url: string, batch: number, doneAt?: number): JobUrlEntry => {
      const e = makeEntry(url, batch);
      return doneAt === undefined ? e : { ...e, status: 'done', updatedAt: doneAt, history: [...e.history, { status: 'done', at: doneAt }] };
    };

    it('counts the batch\'s own postings — yesterday\'s batch is not today\'s', () => {
      const yesterday = Array.from({ length: 100 }, (_, i) => posting(`old${i}`, 1, 500));
      const today = Array.from({ length: 10 }, (_, i) => posting(`new${i}`, 1000));
      expect(batchProgress([...yesterday, ...today], [], 1000)).toEqual({ total: 10, queued: 10, inFlight: 0, done: 0, ratio: 0 });
    });

    it('keeps its count however long ago a posting in it was finished — 9/60 stays 9/60', () => {
      const l = [posting('a', 1000, 1), posting('b', 1000), posting('c', 1000)];
      expect(batchProgress(l, ['b'], 1000)).toEqual({ total: 3, queued: 1, inFlight: 1, done: 1, ratio: 1 / 3 });
    });
  });

  it('opens only the batch it is given', () => {
    const l = [makeEntry('a', 1), makeEntry('b', 2), makeEntry('c', 2)];
    expect(nextToOpen(l, [], 5, [], 2)).toEqual(['b', 'c']);
  });
});
