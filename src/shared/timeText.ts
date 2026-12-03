/**
 * Dates as the surfaces say them: "2 min ago" in a badge, "Nov 16" beside a
 * posting or a CV, "Nov 16, 14:32" where the time of day matters (the last sync).
 *
 * `now` and `locale` are parameters so the words are testable; every caller passes
 * `Date.now()` and leaves the locale to the browser.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;

/** "Mar 3" this year, "Mar 3, 2025" otherwise; '' for no date. */
export function formatDay(ts: number | undefined, now: number = Date.now(), locale?: string): string {
  if (!ts) return '';
  const sameYear = new Date(ts).getFullYear() === new Date(now).getFullYear();
  return new Date(ts).toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

/** "Nov 16, 14:32" — the day as `formatDay`, then the time of day. */
export function formatDayTime(ts: number | undefined, now: number = Date.now(), locale?: string): string {
  if (!ts) return '';
  const time = new Date(ts).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  return `${formatDay(ts, now, locale)}, ${time}`;
}

/**
 * How long ago, short enough for a chip: "just now", "5 min ago", "3 h ago",
 * "yesterday", then the day. A timestamp a little in the future (another
 * machine's clock) reads as "just now" rather than as a negative age.
 */
export function timeAgo(ts: number, now: number = Date.now(), locale?: string): string {
  const age = now - ts;
  if (age < MIN) return 'just now';
  if (age < HOUR) return `${Math.floor(age / MIN)} min ago`;
  if (age < 24 * HOUR) return `${Math.floor(age / HOUR)} h ago`;
  if (age < 48 * HOUR) return 'yesterday';
  return formatDay(ts, now, locale);
}

/** Midnight at the start of `ts`'s day on this machine. */
function startOfDay(ts: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Whole calendar days from `ts`'s day back to `now`'s: 0 today, 1 yesterday. */
export function daysBack(ts: number, now: number = Date.now()): number {
  return Math.round((startOfDay(now) - startOfDay(ts)) / (24 * HOUR));
}

/**
 * A day in words, counted in calendar days: "today", "yesterday", "5 days ago",
 * "3 weeks ago" — then, past eight weeks (or for a day ahead of this clock), the
 * day itself, because "41 weeks ago" is a sum the reader has to do.
 */
export function relativeDay(ts: number, now: number = Date.now(), locale?: string): string {
  const days = daysBack(ts, now);
  if (days < 0 || days >= 56) return formatDay(ts, now, locale);
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return `${Math.floor(days / 7)} weeks ago`;
}
