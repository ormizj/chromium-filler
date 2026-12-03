import { describe, it, expect } from 'vitest';
import { formatDay, formatDayTime, relativeDay, timeAgo } from './timeText';

const NOW = Date.UTC(2026, 10, 16, 12, 0, 0); // 16 Nov 2026, 12:00 UTC
const MIN = 60_000;
const HOUR = 60 * MIN;

describe('timeAgo — how long ago, in the words a badge has room for', () => {
  it('says "just now" for the last minute, and for a clock a little ahead', () => {
    expect(timeAgo(NOW - 20_000, NOW)).toBe('just now');
    expect(timeAgo(NOW + 5_000, NOW)).toBe('just now');
  });

  it('counts minutes, then hours', () => {
    expect(timeAgo(NOW - 2 * MIN, NOW)).toBe('2 min ago');
    expect(timeAgo(NOW - 59 * MIN, NOW)).toBe('59 min ago');
    expect(timeAgo(NOW - 3 * HOUR, NOW)).toBe('3 h ago');
  });

  it('says "yesterday", then gives the day', () => {
    expect(timeAgo(NOW - 30 * HOUR, NOW)).toBe('yesterday');
    expect(timeAgo(NOW - 5 * 24 * HOUR, NOW, 'en-US')).toBe(formatDay(NOW - 5 * 24 * HOUR, NOW, 'en-US'));
  });
});

describe('relativeDay — how many days back, in words', () => {
  const now = new Date(2026, 11, 3, 9, 0).getTime();
  const back = (days: number, hour = 12) => new Date(2026, 11, 3 - days, hour).getTime();

  it('counts calendar days, not 24-hour spans', () => {
    expect(relativeDay(back(0, 1), now)).toBe('today');
    expect(relativeDay(back(1, 23), now)).toBe('yesterday');
    expect(relativeDay(back(5), now)).toBe('5 days ago');
    expect(relativeDay(back(13), now)).toBe('13 days ago');
  });

  it('counts weeks past a fortnight, then gives the day', () => {
    expect(relativeDay(back(14), now)).toBe('2 weeks ago');
    expect(relativeDay(back(40), now)).toBe('5 weeks ago');
    expect(relativeDay(back(70), now, 'en-US')).toBe('Sep 24');
  });

  it('gives the day for a time ahead of this clock', () => {
    expect(relativeDay(back(-2), now, 'en-US')).toBe('Dec 5');
  });
});

describe('formatDay / formatDayTime', () => {
  it('leaves the year out for this year, and puts it in for another', () => {
    expect(formatDay(Date.UTC(2026, 2, 3, 12), NOW, 'en-US')).toBe('Mar 3');
    expect(formatDay(Date.UTC(2025, 2, 3, 12), NOW, 'en-US')).toBe('Mar 3, 2025');
  });

  it('adds the time of day', () => {
    const at = Date.UTC(2026, 10, 16, 12, 0);
    const text = formatDayTime(at, NOW, 'en-US');
    expect(text.startsWith('Nov 16')).toBe(true);
    expect(text).toMatch(/\d{1,2}:\d{2}/);
  });

  it('is empty for no date at all', () => {
    expect(formatDay(undefined, NOW)).toBe('');
    expect(formatDayTime(0, NOW)).toBe('');
  });
});
