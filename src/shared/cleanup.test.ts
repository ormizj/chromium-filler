import { describe, it, expect } from 'vitest';
import {
  addBatches, cleanupMatches, dayStart, dayValue, parseTerms, presetRange, siteOf, topSites, CLEANUP_PRESETS,
  type CleanupFilter,
} from './cleanup';
import { addUrls, applyStatus, deleteUrls } from './jobUrls';

const DAY = 24 * 60 * 60 * 1000;
const ANY: CleanupFilter = { view: 'any', match: '', keep: '' };

/** Two pastes, a finish before the queue line (stale) and one after (done). */
function build() {
  let { list } = addUrls([], [
    'https://www.linkedin.com/jobs/view/1',
    'https://boards.example/postings/remote-1',
    'https://www.linkedin.com/jobs/view/2-remote',
  ], 1 * DAY);
  list = addUrls(list, [
    'https://jobs.acme.test/careers/ingénieur',
    'https://www.linkedin.com/jobs/view/3',
  ], 10 * DAY).list;
  list = applyStatus(list, 'https://boards.example/postings/remote-1', 'done', 2 * DAY);
  list = applyStatus(list, 'https://www.linkedin.com/jobs/view/3', 'done', 11 * DAY);
  return list;
}
const LINE = 5 * DAY;
const NOW = 12 * DAY;
const urls = (f: Partial<CleanupFilter>) =>
  cleanupMatches(build(), { ...ANY, ...f }, LINE).map((e) => e.url);

describe('parseTerms — the keyword boxes', () => {
  it('splits on commas and new lines, folds case and accents, drops the empty ones', () => {
    expect(parseTerms(' LinkedIn, indeed\n\n Ingénieur ,')).toEqual(['linkedin', 'indeed', 'ingenieur']);
    expect(parseTerms('  ')).toEqual([]);
  });
});

describe('siteOf', () => {
  it('is the host without www.', () => {
    expect(siteOf('https://www.linkedin.com/jobs/view/1')).toBe('linkedin.com');
    expect(siteOf('https://boards.example/x')).toBe('boards.example');
  });

  it('is empty for something that is not a URL', () => {
    expect(siteOf('not a url')).toBe('');
  });
});

describe('cleanupMatches — what Remove would take', () => {
  it('is every visible posting, newest first, with no filter', () => {
    expect(urls({})).toHaveLength(5);
    expect(urls({})[0]).toBe('https://jobs.acme.test/careers/ingénieur');
  });

  it('leaves out a posting already removed', () => {
    const list = deleteUrls(build(), ['https://www.linkedin.com/jobs/view/1'], NOW);
    expect(cleanupMatches(list, ANY, LINE)).toHaveLength(4);
  });

  it('takes a posting whose link has any of the terms', () => {
    expect(urls({ match: 'linkedin' })).toHaveLength(3);
    expect(urls({ match: 'acme, boards' })).toEqual([
      'https://jobs.acme.test/careers/ingénieur', 'https://boards.example/postings/remote-1',
    ]);
  });

  it('ignores case and accents, in the term and in the link', () => {
    expect(urls({ match: 'INGENIEUR' })).toEqual(['https://jobs.acme.test/careers/ingénieur']);
    expect(urls({ match: 'ingénieur' })).toEqual(['https://jobs.acme.test/careers/ingénieur']);
  });

  it('keeps a posting whose link has any Keep term', () => {
    expect(urls({ match: 'linkedin', keep: 'remote' })).toEqual([
      'https://www.linkedin.com/jobs/view/3', 'https://www.linkedin.com/jobs/view/1',
    ]);
  });

  /**
   * Keep if judges the posting, not the site: "remote" must not spare every link
   * on remotework.co.il, only the postings whose own address says remote.
   */
  it('reads Keep terms after the domain only — the path, the query and the #', () => {
    const list = addUrls([], [
      'https://remotework.co.il/jobs/123',
      'https://remotework.co.il/jobs/remote-dev-4',
      'https://boards.example/search?keywords=Remote',
      'https://boards.example/job#remote',
      'https://www.linkedin.com/jobs/view/5',
    ], 1 * DAY).list;
    const kept = (keep: string) =>
      cleanupMatches(list, { ...ANY, keep }, LINE).map((e) => e.url).sort();
    expect(kept('remote')).toEqual(['https://remotework.co.il/jobs/123', 'https://www.linkedin.com/jobs/view/5']);
    // The site's name is no word of the posting's, so it spares nothing.
    expect(kept('linkedin')).toHaveLength(5);
  });

  it('still reads Link has terms in the whole link, domain included', () => {
    expect(urls({ match: 'boards.example' })).toEqual(['https://boards.example/postings/remote-1']);
  });

  it('narrows by status — new, done this batch, or stale', () => {
    expect(urls({ view: 'new' })).toHaveLength(3);
    expect(urls({ view: 'done' })).toEqual(['https://www.linkedin.com/jobs/view/3']);
    expect(urls({ view: 'stale' })).toEqual(['https://boards.example/postings/remote-1']);
  });

  it('narrows to the days it was added between, either end open', () => {
    expect(urls({ addedBefore: 5 * DAY })).toHaveLength(3);
    expect(urls({ addedFrom: 5 * DAY })).toHaveLength(2);
    expect(urls({ addedFrom: 1 * DAY, addedBefore: 10 * DAY })).toHaveLength(3);
    expect(urls({ addedFrom: 2 * DAY, addedBefore: 10 * DAY })).toHaveLength(0);
  });

  it('narrows to one batch: one press of Add to the queue', () => {
    expect(urls({ batch: 1 * DAY })).toHaveLength(3);
    expect(urls({ batch: 10 * DAY, match: 'linkedin' })).toEqual(['https://www.linkedin.com/jobs/view/3']);
  });
});

describe('dayStart / dayValue — the date boxes', () => {
  it('reads a day as its start on this machine, and the day after for the upper end', () => {
    expect(dayStart('2026-12-03')).toBe(new Date(2026, 11, 3).getTime());
    expect(dayStart('2026-12-31', true)).toBe(new Date(2027, 0, 1).getTime());
    expect(dayStart('')).toBeUndefined();
    expect(dayStart('3/12/2026')).toBeUndefined();
  });

  it('writes a time back as its day', () => {
    expect(dayValue(new Date(2026, 0, 5, 23, 59).getTime())).toBe('2026-01-05');
  });
});

describe('presetRange — the one-press chips under the dates', () => {
  const now = new Date(2026, 11, 3, 15, 0).getTime();

  it('fills the boxes for a recent span, up to today', () => {
    expect(presetRange('today', now)).toEqual({ from: '2026-12-03', to: '' });
    expect(presetRange('week', now)).toEqual({ from: '2026-11-27', to: '' });
    expect(presetRange('month', now)).toEqual({ from: '2026-11-04', to: '' });
  });

  it('fills only the upper end for "over" a span ago', () => {
    expect(presetRange('overWeek', now)).toEqual({ from: '', to: '2026-11-25' });
    expect(presetRange('overMonth', now)).toEqual({ from: '', to: '2026-11-02' });
  });

  it('offers every preset it can fill', () => {
    for (const key of CLEANUP_PRESETS) expect(presetRange(key, now)).toBeTruthy();
  });
});

describe('topSites — the chips under the keyword box', () => {
  it('counts the visible postings per site, most first, then by name', () => {
    expect(topSites(build())).toEqual([
      { host: 'linkedin.com', count: 3 },
      { host: 'boards.example', count: 1 },
      { host: 'jobs.acme.test', count: 1 },
    ]);
    expect(topSites(build(), 1)).toHaveLength(1);
  });
});

describe('addBatches — the Batch list', () => {
  it('is one entry per press of Add to the queue, newest first, counting what is still there', () => {
    expect(addBatches(build())).toEqual([{ at: 10 * DAY, count: 2 }, { at: 1 * DAY, count: 3 }]);
    const list = deleteUrls(build(), ['https://jobs.acme.test/careers/ingénieur', 'https://www.linkedin.com/jobs/view/3'], NOW);
    expect(addBatches(list)).toEqual([{ at: 1 * DAY, count: 3 }]);
  });
});
