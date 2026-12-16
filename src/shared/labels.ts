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
import type { CleanupPreset } from './cleanup';
import type { BatchState, BatchSummary } from './batches';
import { daysBack, formatDay, formatDayTime, relativeDay } from './timeText';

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
  | 'next'
  | 'stopQueue'
  | 'startQueue'
  | 'rerun'
  | 'fillAgain'
  | 'done'
  | 'learned'
  | 'answered'
  | 'undo'
  | 'ignored';

export const ACTION_LABELS: Record<ActionKey, string> = {
  // A queue tab's way on: this posting is done — the same as closing its tab — and
  // the next one opens. The pill's second half, and the card's queue block. Not
  // "Skip": it is pressed just as often after applying.
  next: 'Next →',
  // The queue's own control, in the card's queue block, the popup and Options.
  // Named in full: a bare "Stop" beside a posting does not say what stops.
  stopQueue: 'Stop queue',
  startQueue: 'Start queue',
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
 * A batch's short name: the day of its first add — "Dec 5" — with the time when
 * another of `ids` began the same day ("Dec 5, 14:30"), so two never read alike.
 */
export function batchName(id: number, ids: readonly number[] = [], now: number = Date.now(), locale?: string): string {
  const day = (t: number) => new Date(t).toDateString();
  const twin = ids.some((other) => other !== id && day(other) === day(id));
  return twin ? formatDayTime(id, now, locale) : formatDay(id, now, locale);
}

/**
 * A batch in Start's picker: "Dec 5 — 51 waiting · 9 done". The list's label says
 * "Batch", so the option does not: on a phone the words after it were cut off.
 */
export function batchPickText(b: Pick<BatchSummary, 'waiting' | 'done'>, name: string): string {
  const done = b.done ? ` · ${b.done} done` : '';
  return `${name} — ${b.waiting} waiting${done}`;
}

/**
 * A batch in a list labelled for batches (Add to, Clean up's Batch): "Dec 5 · 12
 * links".
 */
export function batchAddText(b: Pick<BatchSummary, 'total'>, name: string): string {
  return `${name} · ${b.total} link${b.total === 1 ? '' : 's'}`;
}

/** A batch's state, in the words of the Batch lists (`batchState`). */
export const BATCH_STATE_TEXT: Record<BatchState, string> = {
  running: 'Running',
  started: 'In progress',
  fresh: 'Not started',
  finished: 'Finished',
  stale: 'Stale',
};

/** The Batch lists (Postings, Clean up): the group after the open batches. */
export const FINISHED_BATCHES_TEXT = 'Finished batches';

/** A batch in the Batch lists (Postings, Clean up), its state in words: "Dec 1 · 5 links · stale". */
export function batchOptionText(b: Pick<BatchSummary, 'total'>, name: string, state: BatchState): string {
  return `${batchAddText(b, name)} · ${BATCH_STATE_TEXT[state].toLowerCase()}`;
}

/** "Add to"'s first choice. */
export const NEW_BATCH_TEXT = 'New batch';

/** Beside a done posting's dates when it is stale: why it is apart. */
export const STALE_ROW_NOTE = 'earlier batch';

/**
 * A posting's small line in Options: "added Dec 5 · done Dec 6 · earlier batch".
 * It carries the state — there is no tag on the row (the filters above already
 * say it): a done posting has its done day, a stale one says why it is apart, and
 * a status this build does not know is named as it came.
 */
export function postingLine(p: { added: string; done?: string; stale?: boolean; other?: string }): string {
  const bits = [`added ${p.added}`];
  if (p.done) bits.push(`done ${p.done}`);
  if (p.stale) bits.push(STALE_ROW_NOTE);
  if (p.other) bits.push(p.other);
  return bits.join(' · ');
}

/**
 * The queue on a queue tab's pill, beside what was filled: "Queue 9/60". Short on
 * purpose — the pill sits in a corner of somebody else's page, and the batch's name
 * is in the card.
 */
export function pillQueueText(done: number, total: number): string {
  return total > 0 ? `Queue ${done}/${total}` : 'Queue';
}

/**
 * The queue's state in words — the card's queue block and the popup's: "Queue
 * running · Dec 5". Paired with `.cf-queue-dot`; the count stands beside it.
 */
export function queueStateText(state: { active?: boolean }, batch?: string): string {
  const name = state.active ? 'Queue running' : 'Queue';
  return batch ? `${name} · ${batch}` : name;
}

/** The batch's count, beside its state: "9/60 done". Nothing for an empty batch. */
export function queueCountText(done: number, total: number): string {
  return total > 0 ? `${done}/${total} done` : '';
}

/**
 * What is left of the batch: "2 open · 49 waiting". Not "filled" — in this
 * extension "filled" is a field that took a value.
 */
export function queueLeftText(inFlight: number, queued: number): string {
  return `${inFlight} open · ${queued} waiting`;
}

/**
 * What the queue's controls say to a screen reader — the words on the buttons do
 * not say what happens to the tabs.
 */
export const QUEUE_CONTROL_ARIA = {
  stop: 'Stop the queue — its tabs close, and their postings stay waiting',
  next: 'Next posting — this one is marked done, and the next one opens',
} as const;

/**
 * What one press of "Add to queue" did — the dialog's title and line, or (with
 * nothing added) the status line on its own. Built, because it carries counts.
 */
export function addedText(added: number, already: number, into?: string): { title: string; detail: string } {
  const links = (n: number) => `${n} link${n === 1 ? '' : 's'}`;
  if (added === 0) {
    return {
      title: already === 1 ? 'That link is already in the queue' : `All ${links(already)} are already in the queue`,
      detail: '',
    };
  }
  // `into`: the batch's name, or NEW_BATCH_TEXT for one this add started.
  const where = into === undefined ? '' : into === NEW_BATCH_TEXT ? 'In a new batch.' : `In the batch of ${into}.`;
  const dup = already === 0 ? '' : `${already} ${already === 1 ? 'was' : 'were'} already in it.`;
  return {
    title: `Added ${links(added)} to the queue`,
    detail: [where, dup].filter(Boolean).join(' '),
  };
}

/** What one press of Clean up's Remove took out — the line beside it, with its Undo. */
export function removedText(n: number): string {
  return `Removed ${n} posting${n === 1 ? '' : 's'}`;
}

/** The two bulk actions on the Postings view. */
export type PostingsAction = 'open' | 'done';

const postings = (n: number): string => `${n} posting${n === 1 ? '' : 's'}`;

/** "Open all new", worded as Clean up's Remove: the count in the words. */
export function openNewText(n: number): string {
  return n ? `Open ${n} new posting${n === 1 ? '' : 's'}` : 'Open all new';
}

/** "Mark all done", with the count. */
export function markDoneText(n: number): string {
  return n ? `Mark ${n} done` : 'Mark all done';
}

/** The Postings confirm: how many, and — opening — what closing a tab will do. */
export function postingsConfirmText(action: PostingsAction, n: number, finishesOnClose: boolean): string {
  if (action === 'done') return `Mark ${postings(n)} done?`;
  const tail = finishesOnClose ? ' Closing a tab marks its posting done.' : '';
  return `Open ${postings(n)} in new tabs?${tail}`;
}

/** The confirm's own button. */
export function postingsConfirmButton(action: PostingsAction): string {
  return action === 'open' ? 'Open' : 'Mark done';
}

/** What one press did, beside its Undo. */
export function postingsResultText(action: PostingsAction, n: number): string {
  return action === 'open' ? `Opened ${postings(n)}` : `Marked ${postings(n)} done`;
}

/** What the Undo took back. */
export function postingsUndoneText(action: PostingsAction, n: number): string {
  if (action === 'open') return n === 1 ? 'Closed that tab' : `Closed those ${n} tabs`;
  return n === 1 ? 'Set that posting back to New' : `Set those ${n} postings back to New`;
}

/** Clean up's count above the preview: what matches, and what is ticked when not all of it. */
export function cleanupSummary(matched: number, ticked: number): string {
  if (matched === 0) return 'Nothing matches';
  const head = `${matched} posting${matched === 1 ? ' matches' : 's match'}`;
  return ticked === matched ? head : `${head} · ${ticked} ticked`;
}

/** The Postings list's count above it: every posting, or what the filters pick out. */
export function postingsSummary(shown: number, filtered: boolean): string {
  if (!filtered) return `${shown} posting${shown === 1 ? '' : 's'}`;
  return cleanupSummary(shown, shown);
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
  /** The switch is off. Only a queue tab keeps its pill then: the queue is on it. */
  off?: boolean;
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
  // What was filled stays filled while it is paused; only "On" would be untrue.
  if (!p.rows) return p.off ? 'Paused' : 'On · learning';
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
  searchPlaceholder: 'Search your details',
  searchLabel: 'Search what fills this box',
} as const;

/**
 * An upload whose `accept` does not take the document: what it takes, and which file
 * was left out — "takes images only, not cv.pdf". Lower case, to follow a field's name.
 */
export function refusedUploadText(takes: string, file: string | undefined): string {
  return `takes ${takes} only${file ? `, not ${file}` : ''}`;
}

/**
 * The line under the field menu's items, when it is not showing everything: how many
 * more there are and that typing finds them, or that nothing matches. Nothing when
 * every value is on show.
 */
export function bindMenuHint(view: { items: readonly unknown[]; hidden: number; searched: boolean }): string | undefined {
  if (view.searched) {
    if (!view.items.length) return 'Nothing of yours matches.';
    return view.hidden ? `${view.hidden} more match — keep typing.` : undefined;
  }
  if (!view.hidden) return undefined;
  const details = view.hidden === 1 ? 'detail' : 'details';
  return view.items.length
    ? `${view.hidden} more ${details} — type to find one.`
    : `Type to find one of your ${view.hidden} ${details}.`;
}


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

/**
 * The pill's accessible name as it stands: paused or on, and — on a queue tab — the
 * queue it carries ("… Queue running · Dec 5, 9 of 60 done").
 */
export function pillAria(p: {
  off?: boolean;
  queue?: { active?: boolean; done: number; total: number; batchName?: string };
} = {}): string {
  const head = p.off ? 'Chromium Filler is paused on this browser — open the report' : PILL_ARIA;
  if (!p.queue) return head;
  const count = p.queue.total > 0 ? `, ${p.queue.done} of ${p.queue.total} done` : '';
  return `${head}. ${queueStateText(p.queue, p.queue.batchName)}${count}`;
}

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
