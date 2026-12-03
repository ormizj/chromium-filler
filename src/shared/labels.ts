/**
 * The one place the user-facing *wording on controls and statuses* is written —
 * the counterpart to `help.ts`, which owns the longer *explanations*. Before this
 * existed the same three field outcomes were worded four different ways (the row
 * aria-label, the legend key, the summary line and the setup legend all disagreed),
 * and every button label was a string literal wherever it happened to be built.
 *
 * The `Record<…>` types are load-bearing in the same way help.ts's are: a new
 * `MatchConfidence` or a new `ActionKey` fails `npm run typecheck` until it has
 * been given words here, so the vocabulary cannot silently grow a synonym.
 *
 * Note the dot *class* stays the `MatchConfidence` value itself (`cf-dot high` /
 * `low` / `none`, aliased to ok/warn/none in primitives.css) — this file governs
 * the words, not the class names.
 */

import type { JobUrlStatus, LearnNote, LearnVerb, MatchConfidence } from './types';
import { derivePhoneParts } from './phoneParts';
import type { SyncBadgeState } from './syncBadge';
import type { JobView } from './jobUrls';
import type { AddBatch, CleanupPreset } from './cleanup';
import { daysBack, formatDayTime, relativeDay } from './timeText';

export interface StatusText {
  /** Capitalised, for the stat-tile caption: "Filled" / "To check" / "New". */
  tile: string;
  /** Lower-case chip/legend/summary word: "filled" / "to check" / "new". */
  word: string;
  /** The spoken descriptor for a dot's `aria-label` — a touch more explicit. */
  aria: string;
}

/**
 * The three outcomes of an input, worded once. `high` is an answer that is in the
 * box — ours, or the user's; `low` is a guess, or a match with nothing to fill it
 * with; `none` is a question nothing recognised yet — not a failure: the user
 * answers it, and the answer is remembered for the next form that asks.
 */
export const STATUS_TEXT: Record<MatchConfidence, StatusText> = {
  high: { tile: 'Filled', word: 'filled', aria: 'filled' },
  low: { tile: 'To check', word: 'to check', aria: 'needs review' },
  none: { tile: 'New', word: 'new', aria: 'not recognised yet' },
};

/**
 * Where the page is, as the card's banner says it. `shared/flowState.ts` decides
 * which; this is what each is called. There is no sending any more — the user
 * presses the site's own button — so the states are only about the filling, and
 * about whether this posting was already done with.
 */
export type FlowKey = 'alreadyDone' | 'ready' | 'nothing' | 'empty' | 'watching';

export interface FlowText {
  title: string;
  detail: string;
}

export const FLOW_TEXT: Record<FlowKey, FlowText> = {
  // `{when}` is filled by `flowBanner`, or removed on an entry with no date.
  alreadyDone: {
    title: 'Already done',
    detail: 'was marked done{when}. The form was filled again anyway — set it back to New in Options → Queue if you are not finished with it.',
  },
  // The resting state: the extension's part is done and the rest is the user's.
  // It names the site's own button because that is the one thing left, and the one
  // thing the extension will never do.
  ready: { title: 'Filled — submit on the site when you are ready', detail: 'Nothing is ever sent for you.' },
  // A page with inputs, none of them recognised. Not a failure: answering them is
  // how they are learned, and the sentence says so.
  nothing: {
    title: 'Nothing recognised yet',
    detail: 'Answer them yourself — each answer is remembered for the next form that asks.',
  },
  // The card opened from the always-on pill on a page with nothing to fill. Says
  // what the extension is doing here, because that is why the pill is showing.
  watching: {
    title: 'Watching this page',
    detail: 'Anything that appears is filled as it does, and the answers you type are remembered.',
  },
  // Not "no form was found here": this is reached when the profile is empty, and
  // only the profile can cause it.
  empty: {
    title: 'Nothing to fill with yet',
    detail: 'Your profile is empty — add your details and your CV in Options → Profile.',
  },
};

/**
 * The verbs on the extension's buttons. Kept together so the same action reads
 * the same on every surface — the card's footer, its rows, the popup.
 */
export type ActionKey =
  | 'skip'
  | 'skipNext'
  | 'stopQueue'
  | 'resumeQueue'
  | 'rerun'
  | 'fillAgain'
  | 'done'
  | 'learned'
  | 'answered'
  | 'undo'
  | 'ignored';

export const ACTION_LABELS: Record<ActionKey, string> = {
  skip: 'Skip',
  skipNext: 'Skip → next',
  // The queue's own control, on the chip, the card's queue line, the popup and
  // Options. Named in full: a bare "Stop" beside a posting does not say what stops.
  stopQueue: 'Stop queue',
  resumeQueue: 'Resume queue',
  rerun: 'Re-run',
  // The footer's one visible action. "Fill again" rather than "Re-run": it is what
  // the press does to the page, and it never writes over an answer already there.
  fillAgain: 'Fill again',
  done: 'Done',
  // A row's tags once the user has been at it. Rows hold still, so the tag is what
  // says something happened: "Remembered" — next time this question gets what they
  // left in it; "Yours" — they answered it, and it was not kept (long text, a tick box).
  learned: 'Remembered',
  answered: 'Yours',
  // Takes back what was just learned, and leaves that question to the user.
  undo: 'Undo',
  // A question a lesson sets aside: the user emptied what we put there, or undid it.
  ignored: 'Won’t fill',
};

/** The verb before a learned answer's name, on the pill and in the open card. */
export const LEARN_VERBS: Record<LearnVerb, string> = {
  remembered: 'Remembered',
  updated: 'Updated',
  wontFill: 'Won’t fill',
};

/** "Remembered · Notice period" — what was just learned, beside its Undo. */
export function learnText(note: LearnNote): string {
  return `${LEARN_VERBS[note.verb]} · ${note.label}`;
}

/**
 * The queue chip's words. Built, not looked up — it carries the position.
 * Short on purpose: it sits in a corner of somebody else's page.
 */
export function queueChipText(done: number, total: number, stopped = false): string {
  const name = stopped ? 'Queue stopped' : 'Queue';
  return total > 0 ? `${name} · ${done}/${total}` : name;
}

/**
 * The queue's state in words — the card's queue line and the popup's queue block:
 * "Queue running · 9/60", "Queue stopped · 9/60". Paired with `.cf-queue-dot`.
 */
export function queueStateText(state: { active?: boolean; stopped?: boolean }, done: number, total: number): string {
  const name = state.stopped ? 'Queue stopped' : state.active ? 'Queue running' : 'Queue';
  return total > 0 ? `${name} · ${done}/${total}` : name;
}

/**
 * What Stop and Resume say to a screen reader — the one word on the button does not
 * say what happens to the tabs already open.
 */
export const QUEUE_CONTROL_ARIA = {
  stop: 'Stop the queue — no new tabs open; the ones open stay open',
  resume: 'Resume the queue where it stopped',
} as const;

/**
 * What one press of "Add to queue" did — the dialog's title and line, or (with
 * nothing added) the status line on its own. Built, because it carries counts.
 */
export function addedText(added: number, already: number): { title: string; detail: string } {
  const links = (n: number) => `${n} link${n === 1 ? '' : 's'}`;
  if (added === 0) {
    return {
      title: already === 1 ? 'That link is already in the queue' : `All ${links(already)} are already in the queue`,
      detail: '',
    };
  }
  return {
    title: `Added ${links(added)} to the queue`,
    detail: already === 0 ? '' : `${already} ${already === 1 ? 'was' : 'were'} already in it.`,
  };
}

/** What one press of Clean up's Remove took out — the line beside it, with its Undo. */
export function removedText(n: number): string {
  return `Removed ${n} posting${n === 1 ? '' : 's'}`;
}

/** Clean up's count above the preview: what matches, and what is ticked when not all of it. */
export function cleanupSummary(matched: number, ticked: number): string {
  if (matched === 0) return 'Nothing matches';
  const head = `${matched} posting${matched === 1 ? ' matches' : 's match'}`;
  return ticked === matched ? head : `${head} · ${ticked} ticked`;
}

/** The chips under Clean up's Added dates. */
export const CLEANUP_PRESET_LABELS: Record<CleanupPreset, string> = {
  today: 'Today',
  week: 'Last 7 days',
  month: 'Last 30 days',
  overWeek: 'Over a week ago',
  overMonth: 'Over a month ago',
};

/**
 * Clean up's Added range in words, under the date boxes: `from` is the first
 * day's start, `before` the start of the day after the last (either may be open).
 * Empty with neither set — every posting, nothing to say.
 */
export function addedRangeText(from: number | undefined, before: number | undefined, now: number = Date.now()): string {
  const last = before === undefined ? undefined : before - 1;
  if (from === undefined && last === undefined) return '';
  if (from !== undefined && last !== undefined) {
    if (last < from) return 'No day is both after the first date and before the second';
    if (daysBack(from, now) === daysBack(last, now)) return `Added ${relativeDay(from, now)}`;
    return `Added between ${relativeDay(from, now)} and ${relativeDay(last, now)}`;
  }
  if (from !== undefined) {
    const days = daysBack(from, now);
    if (days <= 0) return 'Added today';
    return `Added in the last ${days + 1} days`;
  }
  return `Added ${relativeDay(last!, now)} or earlier`;
}

/** One batch in Clean up's Batch list: one press of "Add to the queue". */
export function batchLabel(batch: AddBatch, now: number = Date.now(), locale?: string): string {
  return `${formatDayTime(batch.at, now, locale)} · ${batch.count} link${batch.count === 1 ? '' : 's'}`;
}

/**
 * The sync badge's words (`shared/syncBadge.ts`). "Synced" is followed by how
 * long ago — "Synced · 2 min ago" — built there, because it carries the time.
 */
export const SYNC_BADGE_TEXT: Record<SyncBadgeState, string> = {
  synced: 'Synced',
  running: 'Syncing…',
  failed: 'Sync failed',
  never: 'Not synced yet',
};

/* ---------------- The pill ---------------- */

export interface PillInput {
  filled: number;
  /** Questions nothing recognised yet. */
  fresh: number;
  rows: number;
  alreadyDone?: boolean;
  /** Just learned from an answer — shown for a moment instead of the counts, beside an Undo. */
  learn?: LearnNote;
  /** Just switched off from the card — said for a moment before the pill goes. */
  paused?: boolean;
}

/**
 * The pill's words. It is the one mark the extension keeps on every page while it
 * is on, so on a page with nothing to fill it says *that it is on* rather than
 * "0 filled" — the user should always be able to tell it is reading the page.
 */
export function pillText(p: PillInput): string {
  if (p.paused) return 'Paused · turn back on from the toolbar button';
  if (p.learn) return learnText(p.learn);
  if (p.alreadyDone) return 'Already done';
  if (!p.rows) return 'On · learning';
  return p.fresh ? `${p.filled} filled · ${p.fresh} new` : `${p.filled} filled`;
}

/* ---------------- The field chip ---------------- */

/**
 * The field chip beside the box the user is in, and its menu (`content/bindChip.ts`).
 * A recognised box's chip carries its field's name instead of `setField`.
 */
export const BIND_TEXT = {
  setField: 'Set field',
  notFilled: 'Not filled here',
  menuTitle: 'Fill this box with',
  /** The menu's last line: none of these — clear a wrong fill and learn the answer typed instead. */
  somethingElse: 'Something else…',
  nothingFits: 'Nothing in your profile fits this box yet.',
  openOptions: 'Add it in Options',
  /** Heard after the chip's own words, never seen: what pressing it does. */
  chipHint: ', choose what fills this box',
} as const;


/* ---------------- A phone number in parts ---------------- */

export interface PhoneSplitLine {
  label: string;
  /** The parts with a dot between them — or, when it cannot split, how to make it. */
  text: string;
  ok: boolean;
}

/**
 * How the two numbers in the profile split, for Options → Profile: what a form that
 * asks for a dial code, or a prefix, in a box of its own will get. A line only for a
 * number that is there.
 */
export function phoneSplitLines(phone: string, local: string): PhoneSplitLine[] {
  const p = derivePhoneParts(phone.trim() || undefined, local.trim() || undefined);
  const out: PhoneSplitLine[] = [];
  if (phone.trim()) {
    out.push(p.phoneCountryCode
      ? { label: 'With a dial code', text: `${p.phoneCountryCode} · ${p.phoneAfterCode}`, ok: true }
      : { label: 'With a dial code', text: 'Can’t split — put a space after the country code', ok: false });
  }
  if (phone.trim() || local.trim()) {
    const rest = p.phoneLocalPrefix ? [p.phoneLocalPrefix, p.phoneLocalSuffix] : [p.phoneAfterPrefix];
    out.push(p.phonePrefix
      ? { label: 'With a prefix', text: [p.phonePrefix, ...rest].join(' · '), ok: true }
      : { label: 'With a prefix', text: 'Can’t split — put a space or dash after the prefix', ok: false });
  }
  return out;
}

/** The pill's accessible name: what it is, and what pressing it does. */
export const PILL_ARIA = 'Chromium Filler is on and learning on this page — open the report';

/** The on/off switch on the card and in the popup, as a screen reader hears it. */
export const SWITCH_ARIA = 'Fill and learn on this browser';

/* ---------------- Posting statuses ---------------- */

/**
 * What each posting status is called where it is offered as a choice — the
 * queue filters and a row's status control. Keyed off `JobUrlStatus`, so a new
 * status must be given words before `ALL_JOB_STATUSES` can offer it.
 */
export const JOB_STATUS_LABELS: Record<JobUrlStatus, string> = {
  new: 'New',
  done: 'Done',
};

/** How a posting is shown in Options (`jobView`): Stale is a view of Done, never stored. */
export const JOB_VIEW_LABELS: Record<JobView, string> = {
  new: 'New',
  done: 'Done',
  stale: 'Stale',
};
