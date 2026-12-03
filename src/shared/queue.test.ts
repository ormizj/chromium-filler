import { describe, it, expect } from 'vitest';
import type { JobUrlEntry, JobUrlStatus } from './types';
import { makeEntry } from './jobUrls';
import { nextBatch, queueProgress } from './queue';

/** Build a list from `[url, status]` pairs, preserving order. */
function list(...pairs: Array<[string, JobUrlStatus | (string & {})]>): JobUrlEntry[] {
  return pairs.map(([url, status]) => ({ ...makeEntry(url, 1000), status }));
}

describe('nextBatch', () => {
  it('returns the "new" URLs in list order, up to the batch size', () => {
    const l = list(['a', 'new'], ['b', 'new'], ['c', 'new'], ['d', 'new']);
    expect(nextBatch(l, [], 2)).toEqual(['a', 'b']);
  });

  it('only counts free slots — in-flight tabs occupy the batch', () => {
    const l = list(['a', 'new'], ['b', 'new'], ['c', 'new'], ['d', 'new']);
    expect(nextBatch(l, ['a'], 3)).toEqual(['b', 'c']);
  });

  it('returns nothing when the batch is already full', () => {
    const l = list(['a', 'new'], ['b', 'new'], ['c', 'new']);
    expect(nextBatch(l, ['a', 'b'], 2)).toEqual([]);
  });

  it('never re-opens a URL that is already in flight', () => {
    // A URL can still read "new" if the status write lost a race with the open.
    const l = list(['a', 'new'], ['b', 'new']);
    expect(nextBatch(l, ['a'], 5)).toEqual(['b']);
  });

  it('skips every status except "new" — done and a newer peer\'s status are dealt with', () => {
    const l = list(['a', 'done'], ['b', 'interviewing'], ['c', 'deleted'], ['e', 'new']);
    expect(nextBatch(l, [], 5)).toEqual(['e']);
  });

  /**
   * A posting stays `new` while its tab is open, and after it closes when
   * `markDoneOnClose` is off. Without the session's own record of what it has
   * opened, it would come straight back in the next top-up.
   */
  it('never re-opens a posting this session already opened', () => {
    const l = list(['a', 'new'], ['b', 'new'], ['c', 'new']);
    expect(nextBatch(l, [], 2, ['a'])).toEqual(['b', 'c']);
  });

  it('returns an empty batch for an empty queue, a zero batch size, or a negative one', () => {
    expect(nextBatch([], [], 5)).toEqual([]);
    expect(nextBatch(list(['a', 'new']), [], 0)).toEqual([]);
    expect(nextBatch(list(['a', 'new']), [], -1)).toEqual([]);
  });

  it('does not go negative when more tabs are open than the batch allows', () => {
    // The user can lower the batch size mid-session, or open tabs by hand.
    const l = list(['a', 'new'], ['b', 'new'], ['c', 'new'], ['d', 'new']);
    expect(nextBatch(l, ['a', 'b', 'c'], 2)).toEqual([]);
  });
});

describe('queueProgress', () => {
  /** A posting with a tab on it is still waiting — the tab map says it is live. */
  it('summarizes the queue for the session headers', () => {
    const l = list(['a', 'new'], ['b', 'new'], ['c', 'new'], ['d', 'done'], ['e', 'done']);
    expect(queueProgress(l, ['c'])).toEqual({
      total: 5,
      queued: 2,
      inFlight: 1,
      done: 2,
      ratio: 0.4,
    });
  });

  it('ignores in-flight URLs that are no longer in the database', () => {
    const l = list(['a', 'new']);
    expect(queueProgress(l, ['gone']).inFlight).toBe(0);
  });

  it('reports a zero ratio for an empty database rather than dividing by zero', () => {
    expect(queueProgress([], [])).toEqual({
      total: 0, queued: 0, inFlight: 0, done: 0, ratio: 0,
    });
  });

  describe('scoped to a session', () => {
    /** Finished at `at` — the log says when, which is what the scope reads. */
    const doneAt = (url: string, at: number): JobUrlEntry => {
      const e = makeEntry(url, 100);
      return { ...e, status: 'done', updatedAt: at, history: [...e.history, { status: 'done', at }] };
    };

    it('leaves out postings finished before the session started — yesterday\'s queue is not today\'s', () => {
      const yesterday = Array.from({ length: 100 }, (_, i) => doneAt(`old${i}`, 500));
      const today = list(...Array.from({ length: 10 }, (_, i): [string, JobUrlStatus] => [`new${i}`, 'new']));
      const p = queueProgress([...yesterday, ...today], [], 1000);
      expect(p).toEqual({ total: 10, queued: 10, inFlight: 0, done: 0, ratio: 0 });
    });

    it('counts a posting finished during the session as done, out of the same total', () => {
      const l = [doneAt('a', 2000), ...list(['b', 'new'], ['c', 'new'])];
      expect(queueProgress(l, ['b'], 1000)).toEqual({
        total: 3, queued: 1, inFlight: 1, done: 1, ratio: 1 / 3,
      });
    });

    it('reads the latest finish — a posting reopened and finished again today belongs to today', () => {
      const e = doneAt('a', 500);
      const again: JobUrlEntry = {
        ...e,
        history: [...e.history, { status: 'new', at: 600 }, { status: 'done', at: 1500 }],
      };
      expect(queueProgress([again], [], 1000).done).toBe(1);
    });

    it('with no session running, is the next queue: what is waiting, nothing done yet', () => {
      const l = [doneAt('a', 500), ...list(['b', 'new'])];
      expect(queueProgress(l, [], Infinity)).toEqual({
        total: 1, queued: 1, inFlight: 0, done: 0, ratio: 0,
      });
    });

    it('falls back to updatedAt for a finished posting with no finish in its log', () => {
      const e: JobUrlEntry = { ...makeEntry('a', 100), status: 'done', updatedAt: 2000 };
      expect(queueProgress([e], [], 1000).done).toBe(1);
    });
  });
});
