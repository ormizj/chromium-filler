/**
 * Options → Queue → Clean up: which postings a filter takes out, and the choices
 * the filter offers (the sites in the queue, the batches it was added in).
 *
 * Pure. Nothing here is stored: a batch is the time one press of "Add to the
 * queue" stamped on every link it added (`lastAddedAt`), so batches come with the
 * job log and sync with it.
 *
 * Loose on purpose, like the lists' search: this picks what the user sees in a
 * preview before pressing Remove (and can undo), it decides nothing on a form.
 */

import { jobView, lastAddedAt, visibleUrls, type JobView } from './jobUrls';
import { foldText } from './listSearch';
import type { JobUrlEntry } from './types';

export interface CleanupFilter {
  /** `any`, or one view of a posting: waiting, done in the latest batch, stale. */
  view: JobView | 'any';
  /** "Link has": any of these terms takes a posting. Empty = every posting. */
  match: string;
  /** "Keep if": any of these terms, after the domain, keeps a posting the rest would take. */
  keep: string;
  /** Added at or after this time (the start of a day); absent = no lower end. */
  addedFrom?: number;
  /** Added before this time (the start of the day after); absent = no upper end. */
  addedBefore?: number;
  /** One batch (its add time), or every batch. */
  batch?: number;
}

export const EMPTY_CLEANUP: CleanupFilter = { view: 'any', match: '', keep: '' };

/** The terms of a keyword box: comma or line separated, folded, none empty. */
export function parseTerms(text: string): string[] {
  return text.split(/[,\n]/).map(foldText).filter(Boolean);
}

/** The site a posting is on: its host without `www.`; empty for a non-URL. */
export function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** A link's text as terms are matched against it: decoded (`%C3%A9` is é), folded. */
function matchable(text: string): string {
  try {
    return foldText(decodeURI(text));
  } catch {
    return foldText(text); // a malformed escape: match it as written
  }
}

/**
 * What comes after the domain — the path, the query and the `#` — which is what
 * "Keep if" reads. It judges the posting, not the site: "remote" spares
 * `…/remote-dev-4`, never every link on remotework.co.il. A link that does not
 * parse is read whole.
 */
function afterHost(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}${u.hash}`;
  } catch {
    return url;
  }
}

/**
 * The postings a filter takes, newest first (the Postings list's order): every
 * condition must hold — the status, any "Link has" term, no "Keep if" term, the
 * days it was added between, the batch.
 */
export function cleanupMatches(
  list: JobUrlEntry[],
  filter: CleanupFilter,
  staleSince: number,
): JobUrlEntry[] {
  const match = parseTerms(filter.match);
  const keep = parseTerms(filter.keep);
  const from = filter.addedFrom ?? -Infinity;
  const before = filter.addedBefore ?? Infinity;
  return visibleUrls(list)
    .filter((e) => {
      const view = jobView(e, staleSince);
      if (!view) return false;
      if (filter.view !== 'any' && view !== filter.view) return false;
      const added = lastAddedAt(e);
      if (filter.batch !== undefined && added !== filter.batch) return false;
      if (added < from || added >= before) return false;
      if (match.length) {
        const link = matchable(e.url);
        if (!match.some((t) => link.includes(t))) return false;
      }
      if (keep.length) {
        const own = matchable(afterHost(e.url));
        if (keep.some((t) => own.includes(t))) return false;
      }
      return true;
    })
    .sort((a, b) => lastAddedAt(b) - lastAddedAt(a));
}

export interface SiteCount {
  host: string;
  count: number;
}

/** The sites with the most postings in the queue, most first, then by name. */
export function topSites(list: JobUrlEntry[], n = 8): SiteCount[] {
  const counts = new Map<string, number>();
  for (const e of visibleUrls(list)) {
    const host = siteOf(e.url);
    if (host) counts.set(host, (counts.get(host) ?? 0) + 1);
  }
  return [...counts]
    .map(([host, count]) => ({ host, count }))
    .sort((a, b) => b.count - a.count || a.host.localeCompare(b.host))
    .slice(0, n);
}

export interface AddBatch {
  /** When the press of "Add to the queue" was — the batch's identity. */
  at: number;
  /** How many of its links are still in the queue. */
  count: number;
}

/**
 * A day typed into a date box (`YYYY-MM-DD`) as the time its day starts on this
 * machine; `next` gives the start of the day after — the exclusive upper end, so
 * "to Dec 3" takes all of Dec 3. Empty or malformed: undefined (no end).
 */
export function dayStart(value: string, next = false): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return undefined;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + (next ? 1 : 0)).getTime();
}

/** A time as the date box writes its day (`YYYY-MM-DD`, this machine's calendar). */
export function dayValue(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The one-press chips under the Added dates. */
export const CLEANUP_PRESETS = ['today', 'week', 'month', 'overWeek', 'overMonth'] as const;
export type CleanupPreset = (typeof CLEANUP_PRESETS)[number];

/**
 * What a chip writes into the two date boxes. The boxes stay the one source of
 * truth — a chip fills them, the user can move either end after — so "Last 7
 * days" is today and the six before it, and "Over a week ago" ends eight days back.
 */
export function presetRange(preset: CleanupPreset, now: number = Date.now()): { from: string; to: string } {
  const back = (days: number) => {
    const d = new Date(now);
    return dayValue(new Date(d.getFullYear(), d.getMonth(), d.getDate() - days).getTime());
  };
  switch (preset) {
    case 'today': return { from: back(0), to: '' };
    case 'week': return { from: back(6), to: '' };
    case 'month': return { from: back(29), to: '' };
    case 'overWeek': return { from: '', to: back(8) };
    case 'overMonth': return { from: '', to: back(31) };
  }
}

/** The batches the queue was added in, newest first; an emptied one is gone. */
export function addBatches(list: JobUrlEntry[]): AddBatch[] {
  const counts = new Map<number, number>();
  for (const e of visibleUrls(list)) {
    const at = lastAddedAt(e);
    counts.set(at, (counts.get(at) ?? 0) + 1);
  }
  return [...counts].map(([at, count]) => ({ at, count })).sort((a, b) => b.at - a.at);
}
