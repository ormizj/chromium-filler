import { describe, expect, it } from 'vitest';
import { matchesQuery, pageOf } from './listSearch';

describe('matchesQuery', () => {
  it('matches everything on an empty or blank query', () => {
    expect(matchesQuery(['Notice period'], '')).toBe(true);
    expect(matchesQuery([], '   ')).toBe(true);
  });

  it('finds a word anywhere in any of the texts, ignoring case', () => {
    expect(matchesQuery(['Email', 'Preferred contact'], 'CONTACT')).toBe(true);
    expect(matchesQuery(['Email', 'Preferred contact'], 'salary')).toBe(false);
  });

  it('needs every word of the query, in any order and across texts', () => {
    expect(matchesQuery(['Notice period', '1 month'], 'month notice')).toBe(true);
    expect(matchesQuery(['Notice period', '1 month'], 'month salary')).toBe(false);
  });

  it('ignores diacritics and quotes on both sides', () => {
    expect(matchesQuery(['Résumé'], 'resume')).toBe(true);
    expect(matchesQuery(['CV'], 'Résumé')).toBe(false);
    expect(matchesQuery(['“Are you over 18?”'], 'over 18')).toBe(true);
  });

  it('skips missing texts', () => {
    expect(matchesQuery([undefined, 'City'], 'city')).toBe(true);
  });
});

describe('pageOf', () => {
  const items = Array.from({ length: 25 }, (_, i) => i);

  it('shows the first page and counts what is left', () => {
    expect(pageOf(items, 10)).toEqual({ page: items.slice(0, 10), left: 15 });
  });

  it('shows everything once the count reaches the end', () => {
    expect(pageOf(items, 30)).toEqual({ page: items, left: 0 });
    expect(pageOf([], 10)).toEqual({ page: [], left: 0 });
  });
});
