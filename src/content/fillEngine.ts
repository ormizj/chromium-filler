/**
 * Every input on the page passes through here.
 *
 * The extension used to fill a page once, on a site somebody had set up, from a
 * list of fields the profile could supply. This is the opposite shape: it runs on
 * every site, it keeps watching, and it reports per *input* — what the page asks,
 * and what became of each question.
 *
 *   sweep      collect the inputs, classify the ones not seen before (lessons, then
 *              heuristics and keywords), fill the confident ones that are empty,
 *              add a row for each to the report.
 *   watch      a DOM-only page watch re-sweeps when the page settles, so the form
 *              behind "Apply now" and page two of a wizard are filled as they
 *              appear. It pauses while the tab is hidden and stands down after a
 *              long quiet, so a carousel cannot keep it busy for the life of a tab.
 *   respect    an input that already holds a value is never written, and one the
 *              user has typed in (a trusted `input`/`change`) is never written again.
 *   listen     when the user commits an answer — a trusted `change`, which the
 *              browser fires on blur after an edit — the engine reads it back and
 *              hands it to `onAnswer`, which decides what to learn (`learning.ts`).
 *   bind       the field menu beside the box the user is in (`bindChip.ts`) says what
 *              fills it: `bind` fills it if it is empty or still holds our own fill,
 *              and never writes over the user's answer.
 *   once       each document goes into an upload at most once per page: a site that
 *              re-draws its upload box after taking the file would otherwise be sent
 *              it again, and again, and its Remove would never stick. A page that
 *              already shows the file by name has it, and gets it in no box.
 *
 * The report holds still. Rows are ordered once, at the first sweep (unrecognised,
 * then to check, then filled — what needs the user first), and every later input
 * joins the end marked `later`. A row's status may change in place — an answer
 * typed, a lesson learned — but no row ever moves under the eye reading the list.
 */

import type { FieldId, FieldMatch, Lesson, LessonTarget, MatchConfidence, MatchSource, Profile } from '../shared/types';
import { fieldLabel, fieldValue, isLearnedField } from '../shared/profileFields';
import { matchStatus } from '../shared/fieldStatus';
import { hostOf } from '../shared/url';
import { classify, collectCandidates, type Candidate, type Classified } from './fieldDetect';
import { readAnswer } from './answer';
import { isExtensionUi } from './extensionUi';
import { normalizeAnswer } from '../shared/learning';
import {
  clearHighlights, fillCheckbox, fillCheckboxGroup, fillFileInput, fillRadioGroup, fillTextField, hasValue, highlight,
  unhighlight,
} from './fill';
import { settler, watchPageChange } from './pageChange';
import { deepActiveElement, shadowRoots } from './deepDom';
import { controlsOption, fillDropdown, isOptionElement, type DropdownOutcome } from './dropdown';
import { holdScroll } from './scrollHold';
import { isRendered } from '../shared/visible';
import { pageShowsFile } from './uploads';
import { acceptList, accepts } from '../shared/docType';

/** How long the page must hold still before a sweep — a page reacting to a click is a burst. */
export const SETTLE_MS = 400;
/** …but never longer than this after the first change: a carousel cannot starve the sweep. */
export const SETTLE_MAX_MS = 2_000;
/** With no new input for this long, the page is done arriving and the watch stands down. */
export const IDLE_STOP_MS = 10 * 60_000;
/**
 * The user working the page keeps the watch up — re-armed at most this often. A
 * long step one of a wizard is not a quiet page: the step two behind "Next" is
 * still to come, and a watch that stood down meanwhile would never see it.
 */
export const WAKE_THROTTLE_MS = 30_000;
/**
 * A focus this soon after the user pressed that box (or its label), or pressed Tab,
 * is the user moving into it. A focus is *trusted* whoever caused it — the site's
 * own `focus()` on step two of a wizard, our fill focusing each box it writes — so
 * `isTrusted` alone cannot say the user is in a box.
 */
export const MOVE_IN_MS = 1_500;

/** Keys that move the focus to the next box: Tab, and a phone keyboard's Next/Go. */
const MOVE_KEYS = new Set(['Tab', 'Enter', 'Unidentified']);

/** An answer the user committed — what `onAnswer` learns from. */
export interface UserAnswer {
  rowId: string;
  cand: Candidate;
  /** What the input holds now, as text — empty when the user cleared it. */
  answer: string;
  /** The row as it was before the user's edit. */
  before: {
    field?: FieldId;
    confidence: MatchConfidence;
    source: MatchSource;
    /** We wrote into it. */
    filled: boolean;
    /** What we wrote, when we did. */
    filledValue?: string;
    /** A lesson from an earlier page set this question aside: the answer is the user's. */
    setAside: boolean;
    /** `field` is an answer remembered from a page — it follows the latest one. */
    learnedField: boolean;
  };
  /** The lesson that decided the row, if one did — a new one keeps its signature. */
  lessonId?: string;
  /** Something in this frame was recognised: it is a form, and a new answer may be kept. */
  onForm: boolean;
}

/** A row as it reads, and the lesson that decided it — what Undo puts back. */
export interface RowState {
  row: FieldMatch;
  lessonId?: string;
}

/** The box the user just moved into — what the field chip is drawn beside. */
export interface FocusInfo {
  /** The candidate's element: the first radio of a group. */
  el: HTMLElement;
  /** What its mark is drawn on — a radio group's fieldset, else the element. */
  anchor: HTMLElement;
  cand: Candidate;
  /** Its row in the report, when it has one. */
  row?: FieldMatch;
  /** A lesson says to leave it alone. */
  ignored: boolean;
  /** The lesson that decided it, if one did — a choice from the menu replaces it. */
  lessonId?: string;
  /** Something on this page (this frame) was recognised: it is a form. */
  recognisedOnPage: boolean;
}

/**
 * Where a candidate's mark goes: a radio group is marked on its fieldset, and a
 * control the site hid behind its own drawing on that drawing (`standIn`).
 */
export function markTarget(cand: Candidate): HTMLElement {
  return cand.group?.[0]?.closest('fieldset') as HTMLElement | null ?? cand.standIn ?? cand.el;
}

export interface EngineDeps {
  profile(): Profile;
  lessons(): readonly Lesson[];
  /** The two documents, as Files, or null when none is stored. */
  docs(): { cv: File | null; cover: File | null };
  /** The report changed — re-render whatever shows it. */
  onReport(): void;
  /** These lessons filled something — count them (debounced by the caller). */
  onLessonHits?(ids: string[]): void;
  /** The user committed an answer to one input. */
  onAnswer?(answer: UserAnswer): void;
  /**
   * The user moved into a box — `undefined` when it is not one the extension would
   * fill (a password, a search, the page itself). Never called for our own UI.
   */
  onFocusInput?(info: FocusInfo | undefined): void;
  /** Injectable for jsdom, which has no layout. */
  visible?: (el: HTMLElement) => boolean;
  /** Injectable for tests; the real one is `watchPageChange`. */
  watch?: (cb: () => void) => () => void;
  /** The page's host, for site-pinned lessons. */
  host?: string;
  /** Read a phone number split across boxes as its parts. Absent: on. */
  splitPhones?(): boolean;
  /** Give a plain name box asked in Latin letters the Latin spelling. Absent: on. */
  latinNames?(): boolean;
  /** Leave a document the page already shows by name out of every upload. Absent: on. */
  skipFilesOnForm?(): boolean;
  /**
   * Hold a document back until the page has loaded and been still for a moment
   * (`UPLOAD_QUIET_MS`). Absent: on.
   */
  waitBeforeUploads?(): boolean;
  /** Read the forms inside web components' shadow roots. Absent: on. */
  webComponents?(): boolean;
  /** Take a group of tick boxes as one question (while tick boxes are learned). Absent: on. */
  tickGroups?(): boolean;
  /** Work the dropdowns a site drew — list buttons, typeaheads, datalists. Absent: on. */
  dropdowns?(): boolean;
  /**
   * Put the window's scroll back after each write, when the site scrolled for it and
   * the user did not scroll meanwhile. Absent: on.
   */
  holdScroll?(): boolean;
  /** How long a drawn list may take to open. Injectable for tests. */
  dropdownWaitMs?: number;
  /**
   * Whether an event came from the user. `isTrusted` — our own fills dispatch
   * untrusted events — and injectable only because no test can forge it.
   */
  isUserEvent?: (e: Event) => boolean;
}

interface Entry {
  row: FieldMatch;
  cand: Candidate;
  lessonId?: string;
  /** What we wrote into it, when we did — the "before" of a correction. */
  wrote?: string;
  /** The answer last handed on to learn from — a pick is committed once. */
  committed?: string;
}

/** A dropdown the site drew, worked by `fillDropdown` rather than written. */
function isDropdown(cand: Candidate): boolean {
  return cand.kind === 'listbox' || !!cand.dropdown;
}

/** How long a group of tick boxes rests before its ticks are learned as one answer. */
export const GROUP_SETTLE_MS = 1_200;

/**
 * How long the page must be still, once it has loaded, before a document goes into
 * an upload. An upload widget may not be ready when the page shows it: Greenhouse
 * fetches each box's upload target only after it mounts, and a file handed over
 * before that comes back fails — "Cannot read properties of undefined (reading
 * 'uploadFile')" — and, the attach being on record from the handover, was never
 * tried again.
 */
export const UPLOAD_QUIET_MS = 1_500;
/** …but no longer than this, so a page that never stops changing still gets its documents. */
export const UPLOAD_MAX_WAIT_MS = 8_000;

/** How long after a press on a drawn list's option the widget has taken it. */
const PICK_SETTLE_MS = 300;
/** How long a dropdown the user pressed stays the one an unlabelled option belongs to. */
const PICK_WINDOW_MS = 10_000;

const RANK: Record<MatchConfidence, number> = { none: 0, low: 1, high: 2 };

/**
 * Where an event really happened. An event leaving a web component's shadow root is
 * retargeted to its host on the way out; the box the user typed in is the first
 * thing on its path.
 */
function origin(e: Event): HTMLElement | null {
  return ((e.composedPath?.()[0] ?? e.target) as HTMLElement | null) ?? null;
}

/** A contenteditable root — by its attribute too, which is all jsdom implements. */
function isEditable(el: HTMLElement): boolean {
  if (el.isContentEditable) return true;
  const ce = el.getAttribute?.('contenteditable');
  return ce === '' || ce === 'true' || ce === 'plaintext-only';
}

export class FillEngine {
  private entries: Entry[] = [];
  /** Every element a sweep has decided about, row or not — classified once. */
  private seen = new WeakMap<Element, Entry | 'skip'>();
  /** Inputs the user has typed in. Never written again. */
  private touched = new WeakSet<Element>();
  private candidates = new WeakMap<Element, Candidate>();
  private nextId = 1;
  private swept = false;
  private stopWatch?: () => void;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private pending = false;
  private lastArm = 0;
  /** A contenteditable's text when focus arrived — it has no `change` to say it was edited. */
  private editStart = new WeakMap<Element, string>();
  /**
   * Documents this page has: put into an upload by us — recorded the moment the file
   * was handed over, before the site's handler could empty or replace the box — or
   * shown on the page by name when we first went to attach it. Each goes into no box
   * after that, and stays recorded when the user removes it. See `tryFill`.
   */
  private attached = new Set<FieldId>();
  /** The ones of those we attached ourselves, as against ones the page showed first — for the wording. */
  private attachedHere = new Set<FieldId>();
  /** Inputs an `ignore` lesson set aside — no row, but the menu can still bind them. */
  private ignoredBy = new WeakMap<Element, string>();
  /** The user's last press, and their last Tab — what makes a focus theirs. */
  private lastPress?: { at: number; target: EventTarget | undefined };
  private lastMoveKey = 0;
  /** We are writing into a box — its focus and blur are ours, never the user's. */
  private writing = false;
  /**
   * Inside one of our own synchronous writes. A radio or tick box is set by `click()`,
   * and the `input`/`change` the browser fires for it are *trusted* in Chromium — they
   * are our fill, never the user's answer.
   */
  private ownWrite = false;
  /**
   * A sweep after the page settles, for changes no mutation reports: what a press, a
   * `change`, a finished transition or a resize revealed (`:checked ~ .step` CSS, a
   * popover, an iframe that was `display: none`).
   */
  private settle = settler(() => this.onPageChanged(), SETTLE_MS, SETTLE_MAX_MS);
  /**
   * The web components' shadow roots we listen in: `change` is not composed, and a
   * mutation inside one is not the document's. Each root's detach, while started.
   */
  private roots = new Map<ShadowRoot, () => void>();
  private started = false;
  /** Drawn dropdowns are worked one at a time, in order: each opens a list. */
  private dropdownChain: Promise<void> = Promise.resolve();
  private queuedDropdowns = new Set<Entry>();
  /** Uploads waiting for the page to be ready for them (`waitBeforeUploads`). */
  private pendingUploads = new Set<Entry>();
  private uploadTimer?: ReturnType<typeof settler>;
  /** Listening for `load`, before which no upload's wait starts. */
  private awaitingLoad = false;
  /** Waiting for the user to leave the box they are in. */
  private deferredDropdowns = new Map<Entry, { field: FieldId; over: boolean }>();
  private groupTimers = new Map<Entry, ReturnType<typeof setTimeout>>();
  /** The dropdown the user last pressed or moved into — where an option pressed belongs. */
  private lastDropdown?: { el: HTMLElement; at: number };

  constructor(private deps: EngineDeps) {}

  /** The report, in its settled order. */
  get rows(): FieldMatch[] {
    return this.entries.map((e) => e.row);
  }

  get hasRun(): boolean {
    return this.swept;
  }

  private get host(): string {
    return this.deps.host ?? hostOf(location.href) ?? location.host;
  }

  /** Start listening: the user's own typing, and the page changing under us. */
  start(): void {
    document.addEventListener('input', this.onUserInput, true);
    document.addEventListener('change', this.onUserInput, true);
    document.addEventListener('change', this.onChange, true);
    document.addEventListener('focusin', this.onFocusIn, true);
    document.addEventListener('focusout', this.onFocusOut, true);
    document.addEventListener('pointerdown', this.onActivity, true);
    document.addEventListener('keydown', this.onActivity, true);
    document.addEventListener('click', this.onOptionPress, true);
    document.addEventListener('transitionend', this.onReveal, true);
    document.addEventListener('animationend', this.onReveal, true);
    window.addEventListener('resize', this.onReveal);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.started = true;
    this.watchAgain();
  }

  /** Stand down entirely: no watching, no filling, no listening to the user. */
  stop(): void {
    document.removeEventListener('input', this.onUserInput, true);
    document.removeEventListener('change', this.onUserInput, true);
    document.removeEventListener('change', this.onChange, true);
    document.removeEventListener('focusin', this.onFocusIn, true);
    document.removeEventListener('focusout', this.onFocusOut, true);
    document.removeEventListener('pointerdown', this.onActivity, true);
    document.removeEventListener('keydown', this.onActivity, true);
    document.removeEventListener('click', this.onOptionPress, true);
    document.removeEventListener('transitionend', this.onReveal, true);
    document.removeEventListener('animationend', this.onReveal, true);
    window.removeEventListener('resize', this.onReveal);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.settle.cancel();
    this.dropPendingUploads();
    for (const t of this.groupTimers.values()) clearTimeout(t);
    this.groupTimers.clear();
    this.started = false;
    for (const detach of this.roots.values()) detach();
    this.roots.clear();
    this.stopWatch?.();
    this.stopWatch = undefined;
    if (this.idleTimer) clearTimeout(this.idleTimer);
  }

  private watchAgain(): void {
    if (this.stopWatch) return;
    const watch = this.deps.watch
      ?? ((cb) => watchPageChange(cb, SETTLE_MS, { layout: false, maxWaitMs: SETTLE_MAX_MS }));
    this.stopWatch = watch(() => this.onPageChanged());
    this.armIdle();
  }

  private armIdle(): void {
    this.lastArm = Date.now();
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.stopWatch?.();
      this.stopWatch = undefined;
    }, IDLE_STOP_MS);
  }

  private onPageChanged(): void {
    // The page is still changing: what is waiting for it to be still waits on.
    if (this.pendingUploads.size) this.scheduleUploads();
    if (document.visibilityState === 'hidden') { this.pending = true; return; }
    if (this.sweep() > 0) this.armIdle();
  }

  private onVisibility = (): void => {
    if (document.visibilityState === 'visible' && this.pending) {
      this.pending = false;
      this.onPageChanged();
    }
  };

  private isUser(e: Event): boolean {
    return (this.deps.isUserEvent ?? ((ev: Event) => ev.isTrusted))(e);
  }

  /**
   * Hold the window's scroll through one of our writes (`holdScrollWhileFilling`): a
   * site scrolling its box into view on focus, or its dropdown into view on open,
   * would otherwise leave the page at the last box filled. Returns the release.
   */
  private holdScroll(): () => void {
    if (this.deps.holdScroll?.() === false) return () => {};
    return holdScroll(window, (e) => this.isUser(e));
  }

  /**
   * The user is working the page. If the watch stood down, it comes back — and
   * looks at once, because whatever this press opened is exactly what it missed.
   */
  private onActivity = (e: Event): void => {
    if (!this.isUser(e)) return;
    // Our own UI is not the page: a key typed in the chip's search (Android sends
    // "Unidentified" for most) is no move into a box, and a press there opens nothing.
    const from = origin(e);
    if (from && isExtensionUi(from)) return;
    if (e.type === 'pointerdown') this.lastPress = { at: Date.now(), target: e.composedPath?.()[0] ?? e.target ?? undefined };
    else if (MOVE_KEYS.has((e as KeyboardEvent).key)) this.lastMoveKey = Date.now();
    const pressed = this.dropdownAt(origin(e));
    if (pressed) {
      this.lastDropdown = { el: pressed, at: Date.now() };
      // Enter on a highlighted option picks it without a press.
      if ((e as KeyboardEvent).key === 'Enter') this.afterPick(pressed);
    }
    if (!this.stopWatch) {
      this.watchAgain();
      this.onPageChanged();
    } else {
      if (Date.now() - this.lastArm > WAKE_THROTTLE_MS) this.armIdle();
      // Whatever the press opens may change no markup at all: look once it settles.
      if (!isExtensionUi(e.target as Element)) this.settle.schedule();
    }
  };

  /** The dropdown candidate an element is, or is inside (a list button's own words). */
  private dropdownAt(el: Element | null): HTMLElement | undefined {
    for (let node: Element | null = el; node; node = node.parentElement) {
      const cand = this.candidates.get(node);
      if (cand) return isDropdown(cand) ? cand.el : undefined;
    }
    return undefined;
  }

  /**
   * The user pressed one of a drawn list's options: that is their answer to its
   * dropdown — the one that says it controls the list, else the one they last
   * pressed. Read once the widget has taken it.
   */
  private onOptionPress = (e: Event): void => {
    if (!this.isUser(e)) return;
    const t = origin(e);
    if (!isOptionElement(t) || this.dropdownAt(t)) return;
    const owner = this.entries.find((x) => isDropdown(x.cand) && controlsOption(x.cand.el, t))?.cand.el
      ?? (this.lastDropdown && Date.now() - this.lastDropdown.at < PICK_WINDOW_MS ? this.lastDropdown.el : undefined);
    if (owner) this.afterPick(owner);
  };

  private afterPick(el: HTMLElement): void {
    setTimeout(() => {
      if (!el.isConnected) return;
      this.touched.add(el);
      const entry = this.entryForElement(el);
      if (entry && entry.committed === readAnswer(entry.cand)) return;
      this.commit(el);
    }, PICK_SETTLE_MS);
  }

  /** A transition or animation ended, or the frame was resized: something may be on show now. */
  private onReveal = (e: Event): void => {
    if (!this.stopWatch) return;
    if (e.target instanceof Element && isExtensionUi(e.target)) return;
    this.settle.schedule();
  };

  /**
   * An answer committed. `change` rather than `blur`: the browser fires it on blur
   * only when the value changed, which is exactly "the user edited this" — and our
   * own fills, which focus and blur each box, dispatch an *untrusted* one.
   */
  private onChange = (e: Event): void => {
    if (!this.isUser(e) || this.ownWrite) return;
    const el = origin(e);
    if (!el || isEditable(el)) return;
    const entry = this.entryForElement(el);
    if (entry?.cand.kind === 'checkboxes') this.commitGroupSoon(entry);
    else this.commit(el);
  };

  /**
   * A group of tick boxes is answered box by box: learn once the ticking stops, so
   * three ticks are one answer, not three.
   */
  private commitGroupSoon(entry: Entry): void {
    clearTimeout(this.groupTimers.get(entry));
    this.groupTimers.set(entry, setTimeout(() => {
      this.groupTimers.delete(entry);
      if (entry.cand.el.isConnected) this.commit(entry.cand.el);
    }, GROUP_SETTLE_MS));
  }

  /**
   * A contenteditable has no `change`: remember its text as focus arrives… And say
   * which box the user is in, for the field chip — the user's own focus only, and
   * never our own UI (the chip's own button is focused when it is pressed).
   */
  private onFocusIn = (e: Event): void => {
    const el = origin(e);
    if (el && isEditable(el)) this.editStart.set(el, el.textContent ?? '');
    const dropdown = this.isUser(e) ? this.dropdownAt(el) : undefined;
    if (dropdown) this.lastDropdown = { el: dropdown, at: Date.now() };
    if (!el || !this.deps.onFocusInput || !this.isUser(e) || isExtensionUi(el)) return;
    if (this.writing || !this.movedInto(el)) return;
    this.deps.onFocusInput(this.inputInfo(el));
  };

  /** The user put the focus here: they pressed this box or its label, or tabbed. */
  private movedInto(el: HTMLElement): boolean {
    const now = Date.now();
    if (now - this.lastMoveKey < MOVE_IN_MS) return true;
    const press = this.lastPress;
    if (!press || now - press.at >= MOVE_IN_MS || !(press.target instanceof Node)) return false;
    const pressed = press.target;
    if (el === pressed || el.contains(pressed)) return true;
    const labels = (el as HTMLInputElement).labels;
    return !!labels && Array.from(labels).some((l) => l.contains(pressed));
  }

  /** What the engine knows of one input — for the field chip, at focus and at a pick. */
  inputInfo(el: HTMLElement): FocusInfo | undefined {
    const cand = this.candidates.get(el);
    if (!cand || !cand.el.isConnected) return undefined;
    const known = this.seen.get(cand.el);
    const entry = known && known !== 'skip' ? known : undefined;
    const ignoredLesson = entry ? undefined : this.ignoredBy.get(cand.el);
    return {
      el: cand.el,
      anchor: markTarget(cand),
      cand,
      row: entry?.row,
      ignored: entry ? !!entry.row.ignored : ignoredLesson !== undefined,
      lessonId: entry?.lessonId ?? ignoredLesson,
      recognisedOnPage: this.recognisedHere(),
    };
  }

  /** Something on this page (this frame) was recognised — it is a form, not a chat box. */
  private recognisedHere(): boolean {
    return this.entries.some((x) => x.row.field && !x.row.ignored && x.cand.el.isConnected);
  }

  /** …and commit as it leaves, if the user changed it in between. */
  private onFocusOut = (e: Event): void => {
    if (this.deferredDropdowns.size) setTimeout(() => this.retryDropdowns(), 50);
    const el = origin(e);
    if (!el || !isEditable(el) || !this.touched.has(el)) return;
    const start = this.editStart.get(el);
    this.editStart.delete(el);
    if (start !== undefined && start !== (el.textContent ?? '')) this.commit(el);
  };

  /** Only a *trusted* event is the user — our own fills dispatch untrusted ones. */
  private onUserInput = (e: Event): void => {
    if (!this.isUser(e) || this.ownWrite) return;
    const el = origin(e);
    if (!el) return;
    this.touched.add(el);
    if (el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox')) {
      const entry = this.seen.get(el) ?? this.entryForElement(el);
      if (entry && entry !== 'skip') entry.cand.group?.forEach((r) => this.touched.add(r));
    }
  };

  private isTouched(cand: Candidate): boolean {
    if (this.touched.has(cand.el)) return true;
    return !!cand.group?.some((r) => this.touched.has(r));
  }

  /** One pass over the page. Returns how many inputs it had not seen before. */
  sweep(): number {
    this.listenInRoots();
    const all = collectCandidates(document, { visible: this.deps.visible, known: this.candidates, deep: this.deep, dropdowns: this.dropdowns, tickGroups: this.tickGroups });
    for (const c of all) this.remember(c);
    const fresh = all.filter((c) => !this.seen.has(c.el));
    const first = !this.swept;
    this.swept = true;
    if (!fresh.length) {
      if (first) this.deps.onReport();
      return 0;
    }

    const results = classify(all, fresh, {
      profile: this.deps.profile(),
      lessons: this.deps.lessons(),
      host: this.host,
      claimed: this.liveClaims(),
      splitPhones: this.deps.splitPhones?.() !== false,
      latinNames: this.deps.latinNames?.() !== false,
    });

    const added: Entry[] = [];
    const hits: string[] = [];
    for (const res of results) {
      if (res.ignored) {
        this.seen.set(res.cand.el, 'skip');
        if (res.lessonId) this.ignoredBy.set(res.cand.el, res.lessonId);
        continue;
      }
      if (this.redrawnUpload(res)) continue;
      const prefilled = hasValue(res.cand.el, res.cand.group);
      // An input nothing recognises that already has an answer needs nothing from
      // anyone — reporting it would be a row of noise on every prefilled form.
      if (!res.field && prefilled) { this.seen.set(res.cand.el, 'skip'); continue; }

      const entry = this.makeEntry(res, !first);
      this.seen.set(res.cand.el, entry);
      for (const r of res.cand.group ?? []) this.seen.set(r, entry);
      this.tryFill(entry);
      if (entry.row.filled && entry.lessonId) hits.push(entry.lessonId);
      added.push(entry);
    }

    if (first) {
      added.sort((a, b) =>
        RANK[matchStatus(a.row)] - RANK[matchStatus(b.row)]);
    }
    this.entries.push(...added);
    if (hits.length) this.deps.onLessonHits?.(hits);
    this.deps.onReport();
    return fresh.length;
  }

  /** A candidate, under its element and — for a radio group — every radio in it. */
  private remember(c: Candidate): void {
    this.candidates.set(c.el, c);
    for (const r of c.group ?? []) this.candidates.set(r, c);
  }

  /**
   * An upload box the site drew again after taking the file — or after the user
   * pressed its Remove. It is the row we already have, for the document already
   * attached: the row follows the new element, and nothing is written. Attaching
   * again here is what sent the same CV to the site over and over.
   */
  private redrawnUpload(res: Classified): boolean {
    if (res.cand.kind !== 'file' || !res.field || !this.attached.has(res.field)) return false;
    const old = this.entries.find((e) => e.cand.kind === 'file' && e.row.field === res.field && !e.cand.el.isConnected);
    if (!old) return false;
    old.cand = res.cand;
    this.seen.set(res.cand.el, old);
    this.paint(old);
    return true;
  }

  /**
   * Fields that already hold a live input — a later sweep may not claim them again.
   * Live: still on the page *and on show* (a wizard's hidden step, a collapsed
   * search bar holds nothing against the box that replaced it), and either filled or
   * a confident match — a low guess we did not fill holds nothing against a box that
   * plainly asks for the field.
   */
  private liveClaims(): Set<FieldId> {
    const out = new Set<FieldId>();
    for (const e of this.entries) {
      if (!e.row.field || !e.cand.el.isConnected) continue;
      if (e.row.confidence !== 'high' && !e.row.filled) continue;
      if (e.cand.kind !== 'file' && !this.shown(e.cand)) continue;
      out.add(e.row.field);
    }
    return out;
  }

  private get tickGroups(): boolean {
    return this.deps.tickGroups?.() !== false;
  }

  /** Whether to work the dropdowns a site drew (`fillDropdowns`). */
  private get dropdowns(): boolean {
    return this.deps.dropdowns?.() !== false;
  }

  /** Whether to read inside web components (`readWebComponents`). */
  private get deep(): boolean {
    return this.deps.webComponents?.() !== false;
  }

  /**
   * Listen inside every web component's shadow root found so far: its `change`
   * (not composed — the document never hears it) and its mutations (not the
   * document's). Found as sweeps find them; detached on stop.
   */
  private listenInRoots(): void {
    if (!this.started || !this.deep) return;
    for (const root of shadowRoots(document)) {
      if (this.roots.has(root)) continue;
      root.addEventListener('change', this.onUserInput, true);
      root.addEventListener('change', this.onChange, true);
      const mutations = new MutationObserver(() => this.settle.schedule());
      mutations.observe(root, { childList: true, subtree: true, attributes: true });
      this.roots.set(root, () => {
        root.removeEventListener('change', this.onUserInput, true);
        root.removeEventListener('change', this.onChange, true);
        mutations.disconnect();
      });
    }
  }

  /** Whether the user can see a candidate — itself, or what the site drew for it. */
  private shown(cand: Candidate): boolean {
    const visible = this.deps.visible ?? isRendered;
    return visible(cand.el) || (!!cand.standIn && visible(cand.standIn));
  }

  private makeEntry(res: Classified, later: boolean): Entry {
    const profile = this.deps.profile();
    const el = res.cand.el;
    const row: FieldMatch = {
      id: `r${this.nextId++}`,
      question: res.question ?? res.cand.question,
      kind: res.cand.kind,
      source: res.source,
      confidence: res.confidence,
      filled: false,
      required: el.hasAttribute('required') || el.getAttribute('aria-required') === 'true',
      ...(later ? { later: true } : {}),
    };
    if (res.field) {
      row.field = res.field;
      row.fieldLabel = fieldLabel(profile, res.field);
      row.valueToFill = this.displayValue(res.field);
    }
    return { row, cand: res.cand, lessonId: res.lessonId };
  }

  private displayValue(field: FieldId): string | undefined {
    if (field === 'resume') return this.deps.docs().cv?.name;
    const text = fieldValue(this.deps.profile(), field);
    if (field === 'coverLetter' && !text) return this.deps.docs().cover?.name;
    return text;
  }

  /**
   * Fill one entry if it may be filled: confident, empty, untouched, and with
   * something to fill it with — and, for an upload, a document this page does not
   * have yet. The outline is painted either way.
   */
  private tryFill(entry: Entry, now = false): void {
    const { row, cand } = entry;
    if (row.field && row.confidence === 'high' && !this.isTouched(cand)) {
      if (hasValue(cand.el, cand.group)) row.kept = true;
      else if (cand.kind === 'file' && this.pageHas(row.field)) {
        row.attachedOnce = true;
        if (!this.attachedHere.has(row.field)) row.shownOnForm = true;
      } else if (cand.kind === 'file' && this.refuses(cand, row.field)) {
        row.refused = acceptList((cand.el as HTMLInputElement).accept);
      } else if (cand.kind === 'file' && !now && this.waitsForUploads) this.holdUpload(entry);
      else this.fillWith(entry, row.field);
    }
    this.paint(entry);
  }

  /** The upload wait's timer, made on first use. */
  private get uploadSettle(): ReturnType<typeof settler> {
    return this.uploadTimer ??= settler(() => this.attachPending(), UPLOAD_QUIET_MS, UPLOAD_MAX_WAIT_MS);
  }

  private get waitsForUploads(): boolean {
    return this.deps.waitBeforeUploads?.() !== false;
  }

  /** An upload to fill once the page is ready for it — see `UPLOAD_QUIET_MS`. */
  private holdUpload(entry: Entry): void {
    this.pendingUploads.add(entry);
    this.scheduleUploads();
  }

  /** (Re)start the wait: from `load`, then until the page has been still. */
  private scheduleUploads(): void {
    if (document.readyState === 'complete') { this.uploadSettle.schedule(); return; }
    if (this.awaitingLoad) return;
    this.awaitingLoad = true;
    window.addEventListener('load', this.onLoad);
  }

  private onLoad = (): void => {
    window.removeEventListener('load', this.onLoad);
    this.awaitingLoad = false;
    if (this.pendingUploads.size) this.uploadSettle.schedule();
  };

  private dropPendingUploads(): void {
    this.pendingUploads.clear();
    this.uploadSettle.cancel();
    window.removeEventListener('load', this.onLoad);
    this.awaitingLoad = false;
  }

  /**
   * The page is ready: each upload still waiting is looked at again as it is *now* —
   * the user may have attached a file by hand, the page may show the document, the
   * box may be gone — and filled by the same rules as the sweep.
   */
  private attachPending(): void {
    const due = [...this.pendingUploads];
    this.pendingUploads.clear();
    const hits: string[] = [];
    let changed = false;
    for (const entry of due) {
      if (!this.entries.includes(entry) || !entry.cand.el.isConnected || entry.row.filled) continue;
      this.tryFill(entry, true);
      changed = true;
      if (entry.row.filled && entry.lessonId) hits.push(entry.lessonId);
    }
    if (hits.length) this.deps.onLessonHits?.(hits);
    if (changed) this.deps.onReport();
  }

  /**
   * Whether the page has this document already: we attached it, or the page shows its
   * file name — a draft the site kept, a reload after the upload. What the page shows
   * is recorded too, so the user's Remove does not bring it back.
   */
  private pageHas(field: FieldId): boolean {
    if (this.attached.has(field)) return true;
    if (this.deps.skipFilesOnForm?.() === false) return false;
    const name = this.docName(field);
    if (!name || !pageShowsFile(document, name)) return false;
    this.attached.add(field);
    return true;
  }

  /** The upload's `accept` does not take this document: handing it over would be refused. */
  private refuses(cand: Candidate, field: FieldId): boolean {
    const file = this.docFile(field);
    return !!file && !accepts((cand.el as HTMLInputElement).accept, file.name, file.type);
  }

  private docFile(field: FieldId): File | null | undefined {
    const { cv, cover } = this.deps.docs();
    return field === 'resume' ? cv : field === 'coverLetter' ? cover : undefined;
  }

  private docName(field: FieldId): string | undefined {
    const { cv, cover } = this.deps.docs();
    return field === 'resume' ? cv?.name : field === 'coverLetter' ? cover?.name : undefined;
  }

  /** A document was handed to an upload — on record before the site's handler runs. */
  private noteAttached(field: FieldId): void {
    this.attached.add(field);
    this.attachedHere.add(field);
  }

  /** Write a field's value into an entry, and remember what went in. */
  private fillWith(entry: Entry, field: FieldId, over = false): boolean {
    const { row, cand } = entry;
    if (isDropdown(cand)) {
      // Worked in its turn, and reported when done.
      row.filled = false;
      entry.wrote = undefined;
      this.queueDropdown(entry, field, over);
      return false;
    }
    row.filled = this.write(field, cand);
    entry.wrote = row.filled ? (row.valueToFill ?? fieldValue(this.deps.profile(), field)) : undefined;
    return row.filled;
  }

  /**
   * Mark the input on the page by its outcome, with the field's name beside it — the
   * name is what makes an outline readable without opening the card. A question
   * nothing recognised is left unmarked: on every site in the world that would be a
   * ring round every search box and comment field.
   */
  private paint(entry: Entry): void {
    const { row, cand } = entry;
    const target = markTarget(cand);
    if (!row.field || row.ignored) {
      unhighlight(target);
      return;
    }
    highlight(target, matchStatus(row), row.fieldLabel);
  }

  /**
   * Work a drawn dropdown, after any before it. `over`: in place of our own untouched
   * fill (a field-chip pick) — never over the user's answer.
   */
  private queueDropdown(entry: Entry, field: FieldId, over: boolean): void {
    if (this.queuedDropdowns.has(entry)) return;
    this.queuedDropdowns.add(entry);
    this.deferredDropdowns.delete(entry);
    this.dropdownChain = this.dropdownChain
      .then(() => this.runDropdown(entry, field, over))
      .catch(() => undefined)
      .finally(() => this.queuedDropdowns.delete(entry));
  }

  /** The user left a box: the dropdowns that waited for them get their turn. */
  private retryDropdowns(): void {
    const waiting = [...this.deferredDropdowns];
    this.deferredDropdowns.clear();
    for (const [entry, { field, over }] of waiting) this.queueDropdown(entry, field, over);
  }

  private async runDropdown(entry: Entry, field: FieldId, over: boolean): Promise<void> {
    const { row, cand } = entry;
    const still = () => cand.el.isConnected && row.field === field && !row.ignored && !this.isTouched(cand);
    if (!still() || (!over && hasValue(cand.el))) return;
    // Opening a list takes the focus: never from under the user typing elsewhere.
    const active = deepActiveElement(cand.el.ownerDocument);
    if (active && active !== cand.el && active !== document.body && !isExtensionUi(active)
      && (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement
        || active instanceof HTMLSelectElement || (active as HTMLElement).isContentEditable)) {
      this.deferredDropdowns.set(entry, { field, over });
      return;
    }
    const profile = this.deps.profile();
    const value = fieldValue(profile, field);
    if (!value) return;
    this.writing = true;
    const release = this.holdScroll();
    let outcome: DropdownOutcome;
    try {
      outcome = await fillDropdown(cand.el, value, { field, country: fieldValue(profile, 'country') }, {
        visible: this.deps.visible, waitMs: this.deps.dropdownWaitMs,
      });
    } finally {
      this.writing = false;
      release();
    }
    // The user got there first: theirs stands, and so does the row they made.
    if (!still()) return;
    row.filled = outcome === 'filled';
    if (row.filled) row.kept = false;
    entry.wrote = row.filled ? readAnswer(cand) : undefined;
    this.paint(entry);
    this.deps.onReport();
  }

  /** Put a field's value into a candidate. Returns whether it went in. */
  private write(field: FieldId, cand: Candidate): boolean {
    this.writing = true;
    this.ownWrite = true;
    const release = this.holdScroll();
    try {
      return this.writeValue(field, cand);
    } finally {
      this.writing = false;
      this.ownWrite = false;
      release();
    }
  }

  private writeValue(field: FieldId, cand: Candidate): boolean {
    const { cv, cover } = this.deps.docs();
    const el = cand.el;
    if (cand.kind === 'file') {
      const file = field === 'resume' ? cv : field === 'coverLetter' ? cover : null;
      // Not even from the field chip: the site would refuse it.
      if (!file || this.refuses(cand, field)) return false;
      return fillFileInput(el as HTMLInputElement, file, () => this.noteAttached(field));
    }
    const profile = this.deps.profile();
    const value = fieldValue(profile, field);
    if (value == null) return false;
    if (cand.kind === 'radio') return fillRadioGroup(cand.group ?? [el as HTMLInputElement], value);
    if (cand.kind === 'checkbox') return fillCheckbox(el as HTMLInputElement, value);
    if (cand.kind === 'checkboxes') return fillCheckboxGroup(cand.group ?? [], value);
    return fillTextField(el, value, { field, country: fieldValue(profile, 'country'), lists: this.dropdowns });
  }

  private entry(id: string): Entry | undefined {
    return this.entries.find((e) => e.row.id === id);
  }

  private entryForElement(el: Element): Entry | undefined {
    return this.entries.find((e) => e.cand.el === el || e.cand.group?.includes(el as HTMLInputElement));
  }

  /**
   * The row for an element the user answered, adding one if no sweep listed it —
   * an input that was prefilled and unrecognised, or one a lesson set aside. It
   * joins the end, like every later arrival: the report holds still.
   */
  private ensureEntry(el: HTMLElement): Entry | undefined {
    const existing = this.entryForElement(el);
    if (existing) return existing;
    const all = collectCandidates(document, { visible: () => true, known: this.candidates, deep: this.deep, dropdowns: this.dropdowns, tickGroups: this.tickGroups });
    const cand = all.find((c) => c.el === el || c.group?.includes(el as HTMLInputElement));
    if (!cand) return undefined;
    this.remember(cand);
    const entry = this.makeEntry({ cand, source: 'none', confidence: 'none' }, true);
    this.seen.set(cand.el, entry);
    for (const r of cand.group ?? []) this.seen.set(r, entry);
    this.entries.push(entry);
    return entry;
  }

  /** The user committed an answer: mark the row theirs, and hand it on to learn from. */
  private commit(el: HTMLElement): void {
    const entry = this.ensureEntry(el);
    if (!entry) return;
    const { row, cand } = entry;
    const answer = readAnswer(cand);
    entry.committed = answer;
    const before: UserAnswer['before'] = {
      field: row.field,
      confidence: row.confidence,
      source: row.source,
      filled: entry.wrote !== undefined,
      ...(entry.wrote !== undefined ? { filledValue: entry.wrote } : {}),
      // Set aside before this page: emptied once, or undone. Set aside *on* this page,
      // by what the user did here a moment ago, the latest answer counts instead.
      setAside: this.ignoredBy.has(cand.el) || (!!row.ignored && !row.learned),
      learnedField: !!row.field && isLearnedField(this.deps.profile(), row.field),
    };
    const onForm = this.recognisedHere();
    // Whatever is in the box now is the user's — ours only while it still says
    // what we wrote.
    row.answered = !!answer;
    if (row.filled && normalizeAnswer(answer) !== normalizeAnswer(entry.wrote ?? '')) row.filled = false;
    this.paint(entry);
    this.deps.onReport();
    this.deps.onAnswer?.({ rowId: row.id, cand, answer, before, lessonId: entry.lessonId, onForm });
  }

  /** Every candidate on the page — the set a new lesson's signature must be unique in. */
  allCandidates(): Candidate[] {
    return collectCandidates(document, { visible: () => true, known: this.candidates, deep: this.deep, dropdowns: this.dropdowns, tickGroups: this.tickGroups });
  }

  /**
   * A lesson was learned from what the user typed into this row: show it, without
   * writing anything — the box already holds the user's answer. The row stays
   * where it is; only its status changes.
   */
  learned(id: string, target: LessonTarget, lessonId?: string): void {
    const entry = this.entry(id);
    if (!entry) return;
    const row = entry.row;
    row.learned = true;
    entry.lessonId = lessonId;
    if ('ignore' in target) {
      Object.assign(row, { ignored: true, field: undefined, fieldLabel: undefined, valueToFill: undefined, confidence: 'none' });
    } else {
      Object.assign(row, {
        ignored: false,
        field: target.field,
        fieldLabel: fieldLabel(this.deps.profile(), target.field),
        valueToFill: this.displayValue(target.field),
        source: 'lesson',
        confidence: 'high',
      });
    }
    this.paint(entry);
    this.deps.onReport();
  }

  /** A copy of a row as it reads now, for `restoreRow`. */
  rowState(id: string): RowState | undefined {
    const entry = this.entry(id);
    return entry ? { row: { ...entry.row }, lessonId: entry.lessonId } : undefined;
  }

  /**
   * Undo: the row reads as it did before it learned — its field, its tag — without
   * writing anything. The box keeps the user's answer, and the row stays where it is.
   */
  restoreRow(id: string, state: RowState): void {
    const entry = this.entry(id);
    if (!entry) return;
    const { row } = state;
    Object.assign(entry.row, {
      field: row.field, fieldLabel: row.fieldLabel, valueToFill: row.valueToFill, source: row.source,
      confidence: row.confidence, ignored: row.ignored, learned: row.learned, saved: row.saved,
    });
    entry.lessonId = state.lessonId;
    this.paint(entry);
    this.deps.onReport();
  }

  /**
   * The user chose, from the field menu, what this input is: one of their details (or,
   * from a caller other than the menu, that it is not to be filled). The lesson is stored by the caller; this shows it, in place,
   * and puts the value in — **only** into a box that is empty or still holds exactly
   * what we wrote. The user's own answer is never written over, and an explicit choice
   * of a document attaches it even past the once-per-page rule: it is the user's word.
   * Returns the row's id.
   */
  bind(el: HTMLElement, target: LessonTarget, lessonId?: string): string | undefined {
    const entry = this.ensureEntry(el);
    if (!entry) return undefined;
    const { row, cand } = entry;
    const empty = !hasValue(cand.el, cand.group);
    const ours = row.filled && !this.isTouched(cand);
    entry.lessonId = lessonId;
    this.ignoredBy.delete(cand.el);
    row.learned = true;
    row.attachedOnce = false;
    row.shownOnForm = false;
    row.refused = undefined;

    if ('ignore' in target) {
      if (ours) this.empty(entry);
      Object.assign(row, {
        ignored: true, filled: false, kept: false, field: undefined, fieldLabel: undefined,
        valueToFill: undefined, source: 'lesson', confidence: 'none',
      });
      entry.wrote = undefined;
    } else {
      const field = target.field;
      Object.assign(row, {
        ignored: false, field, fieldLabel: fieldLabel(this.deps.profile(), field),
        valueToFill: this.displayValue(field), source: 'lesson', confidence: 'high',
      });
      if (cand.kind === 'file' && this.refuses(cand, field)) row.refused = acceptList((cand.el as HTMLInputElement).accept);
      if (empty || ours) {
        if (this.fillWith(entry, field, ours)) {
          row.kept = false;
          // The box holds our fill again, by the user's word.
          this.touched.delete(cand.el);
          cand.group?.forEach((r) => this.touched.delete(r));
        } else if (ours && !isDropdown(cand)) {
          this.empty(entry);
        }
      } else {
        // An answer is already there — the user's, or the site's — and stays.
        row.filled = false;
        entry.wrote = undefined;
      }
    }
    this.paint(entry);
    this.deps.onReport();
    return row.id;
  }

  /**
   * "Something else…" from the field chip: this box is not what we took it for, and
   * the user will answer it. Our own untouched fill comes out (never the user's answer);
   * the row stops naming a field; and the box is open to learning again — even one an
   * earlier page set aside — so the answer the user commits next is learned by the one
   * rule. The deciding lesson stays on the row, so a lesson learned now goes under its
   * signature and replaces it. The focus goes back into the box, to type in — quietly:
   * an Enter on the menu would otherwise read as moving in, and bring the chip back.
   * Returns the row as it was, for an Undo.
   */
  reopen(el: HTMLElement): { rowId: string; ours: boolean; before: RowState } | undefined {
    const entry = this.ensureEntry(el);
    if (!entry) return undefined;
    const { row, cand } = entry;
    const before: RowState = { row: { ...row }, lessonId: entry.lessonId };
    const ours = row.filled && !this.isTouched(cand);
    if (ours) this.empty(entry);
    entry.lessonId ??= this.ignoredBy.get(cand.el);
    this.ignoredBy.delete(cand.el);
    entry.wrote = undefined;
    Object.assign(row, {
      field: undefined, fieldLabel: undefined, valueToFill: undefined, confidence: 'none',
      filled: false, kept: false, ignored: false, learned: true, attachedOnce: false, shownOnForm: false,
    });
    this.paint(entry);
    this.deps.onReport();
    this.writing = true;
    try {
      (cand.group?.[0] ?? cand.el).focus({ preventScroll: true });
    } finally {
      this.writing = false;
    }
    return { rowId: row.id, ours, before };
  }

  /**
   * Undo of "Something else…": the fill it took out goes back, if the box is still
   * empty and the row names a field again (`restoreRow` first).
   */
  refill(id: string): void {
    const entry = this.entry(id);
    if (!entry) return;
    const { row, cand } = entry;
    if (!row.field || row.ignored || hasValue(cand.el, cand.group)) return;
    if (this.fillWith(entry, row.field)) row.kept = false;
    this.paint(entry);
    this.deps.onReport();
  }

  /**
   * The profile took the user's first answer for an empty detail: say so, without
   * writing anything — the box already holds it. The row stays where it is.
   */
  saved(id: string, field: FieldId, value: string): void {
    const entry = this.entry(id);
    if (!entry) return;
    Object.assign(entry.row, { saved: true, field, fieldLabel: fieldLabel(this.deps.profile(), field), valueToFill: value });
    this.paint(entry);
    this.deps.onReport();
  }

  /**
   * The profile or the lessons changed (in Options, or a lesson learned on another tab):
   * look again at every row that is still open — unrecognised, or recognised but not
   * filled — without moving any of them, and without touching what the user typed.
   */
  reconsider(): void {
    const open = this.entries.filter((e) => !e.row.filled && !e.row.kept && !e.row.ignored && !e.row.answered && !this.isTouched(e.cand));
    if (!open.length) { this.refreshLabels(); return; }
    const all = this.allCandidates();
    const live = open.filter((e) => all.some((c) => c.el === e.cand.el));
    const results = classify(all, live.map((e) => e.cand), {
      profile: this.deps.profile(),
      lessons: this.deps.lessons(),
      host: this.host,
      claimed: new Set(this.entries.filter((e) => e.row.filled && e.row.field).map((e) => e.row.field!)),
      splitPhones: this.deps.splitPhones?.() !== false,
      latinNames: this.deps.latinNames?.() !== false,
    });
    for (const res of results) {
      const entry = live.find((e) => e.cand.el === res.cand.el)!;
      if (res.ignored) { entry.row.ignored = true; continue; }
      if (!res.field) continue;
      Object.assign(entry.row, {
        field: res.field,
        fieldLabel: fieldLabel(this.deps.profile(), res.field),
        valueToFill: this.displayValue(res.field),
        source: res.source,
        confidence: res.confidence,
      });
      entry.lessonId = res.lessonId;
      if (!hasValue(entry.cand.el, entry.cand.group)) this.tryFill(entry);
      else this.paint(entry);
    }
    this.refreshLabels();
    this.deps.onReport();
  }

  /** Draw every row's mark again — after a pause cleared them all. */
  repaint(): void {
    for (const e of this.entries) if (e.cand.el.isConnected) this.paint(e);
  }

  /** A custom field renamed in Options shows its new name on the rows that use it. */
  private refreshLabels(): void {
    const profile = this.deps.profile();
    for (const e of this.entries) {
      if (e.row.field) e.row.fieldLabel = fieldLabel(profile, e.row.field);
    }
  }

  /** Take what we wrote out of one input. */
  private empty(entry: Entry): void {
    const { cand } = entry;
    const el = cand.el;
    if (cand.kind === 'radio' || cand.kind === 'checkboxes') cand.group?.forEach((r) => { r.checked = false; });
    else if (cand.kind === 'checkbox') (el as HTMLInputElement).checked = false;
    else if (cand.kind === 'file') (el as HTMLInputElement).value = '';
    else if (el instanceof HTMLSelectElement) {
      el.selectedIndex = 0;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (cand.kind !== 'editable') fillTextField(el, '');
  }

  /** Everything we filled goes back to empty, and the report starts over. */
  reset(): void {
    this.dropPendingUploads();
    for (const e of this.entries) if (e.row.filled) this.empty(e);
    clearHighlights();
    this.entries = [];
    this.seen = new WeakMap();
    this.ignoredBy = new WeakMap();
    this.attached.clear();
    this.attachedHere.clear();
    this.swept = false;
  }
}
