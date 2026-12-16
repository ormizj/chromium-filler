/**
 * Options page: the job queue (session control + URL database), the profile —
 * your details and the other questions they fill, your answers, the CV and cover
 * letter, and the questions it leaves to you — behavior settings, Sync, and Help.
 *
 * The five areas are tabs rather than one long scroll — the queue is the only
 * part used daily, and on a phone it used to sit behind everything else.
 *
 * Everything explanatory on this page renders from `shared/help.ts`, never from
 * copy written here: the same words have to reach the review card, and two
 * copies of an explanation is how they end up contradicting each other.
 */

import type {
  CustomField, CustomFieldKind, DocKind, FieldId, FieldKey, JobUrlEntry, JobUrlStats, JobUrlStatus, Lesson, ModalLayout,
  Profile, Settings, TextFieldKey,
} from '../shared/types';
import type { SessionState, SyncState } from '../shared/messages';
import {
  activeLimits, ALL_LIMITS, clampLayout, DEFAULT_MODAL_LAYOUT, describeLimits, layoutLimits,
  modelledViewport, nudgeLayout, sampleScreen, snapLayout,
  type DragMode, type ModelledViewport, type ScreenMetrics, type ScreenSample,
} from '../shared/modalLayout';
// The real review modal, rendered over this page for the full-size preview —
// the same trick the dev harness uses. A mock of it would only ever be a lie
// about the thing being configured.
import { FillerModal, type ModalCallbacks, type ModalData } from '../content/modal/modal';
import { FIELD_ORDER, FIELD_LABELS, LONG_TEXT_FIELDS } from '../shared/fieldKeys';
import { fieldChoices, fieldLabel, fieldValue, isDerivedField, newCustomField } from '../shared/profileFields';
import { dropField, forget, lessonsFor, targetField } from '../shared/lessons';
import { extractUrls } from '../shared/urlImport';
import {
  ALL_JOB_STATUSES, addUrls, applyStatus, deleteUrls, finishedAt, jobUrlStats, jobView, lastAddedAt,
  markDone, restoreUrls, staleBefore, unfinish, visibleUrls, type JobView, type RemovedPosting,
} from '../shared/jobUrls';
import {
  cleanupMatches, CLEANUP_PRESETS, dayStart, dayValue, EMPTY_CLEANUP, parseTerms, presetRange, topSites,
  type CleanupFilter,
} from '../shared/cleanup';
import { MSG } from '../shared/messages';
import {
  getProfile, saveProfile, mutateProfile, getSettings, saveSettings,
  getLessons, mutateLessons,
  getJobUrls, mutateJobUrls, getQueueChoices, setAddTarget,
} from '../shared/storage';
import {
  addableBatches, asksFirst, batchForAdd, batchIsOver, batchState, batchSummaries, openAllUrls, resolveAddTarget,
  type AddTarget, type BatchStateContext, type BatchSummary,
} from '../shared/batches';
import {
  ACTION_LABELS, CLEANUP_PRESET_LABELS, FINISHED_BATCHES_TEXT, JOB_STATUS_LABELS, JOB_VIEW_LABELS,
  NEW_BATCH_TEXT, QUEUE_CONTROL_ARIA,
  addedRangeText, addedText, batchAddText, batchName, batchOptionText, batchPickText,
  cleanupSummary, postingLine, postingsSummary,
  markDoneText, openNewText, postingsConfirmButton, postingsConfirmText, postingsResultText, postingsUndoneText,
  type PostingsAction,
  phoneSplitLines,
  removedText,
} from '../shared/labels';
import { formatDay, formatDayTime, relativeDay } from '../shared/timeText';
import { syncBadge } from '../shared/syncBadge';
import {
  buildSnapshot, deviceFingerprint, mergeIntoLocal, parseSnapshot, snapshotFilename,
  summarize as summarizeSnapshot, type SnapshotSummary,
} from '../shared/syncSnapshot';
import { SYNCED_SETTINGS, SYNC_DOMAINS } from '../shared/syncUnits';
import { getCv, getDoc, setDoc, clearDoc } from '../shared/cvStore';
import { previewType } from '../shared/docPreview';
import { foldText, matchesQuery, pageOf } from '../shared/listSearch';
import { readSyncClient } from '../shared/syncConfig';
import {
  CLEANUP_HELP, CONCEPT_HELP, DEVICE_ONLY_TEXT, LOCAL_SCOPE_TEXT, POSTINGS_HELP, SETTINGS_HELP, SYNC_SCOPE_TEXT,
  SYNC_SETUP_STEPS, SYNC_TROUBLESHOOTING, type CleanupFilterKey, type GuideStep, type HelpEntry,
  type ScopeLine,
} from '../shared/help';
import { helpButton, helpPanel, richText, trailHelp } from '../ui/help';
import { setLimitAttrs } from '../ui/limits';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/**
 * How many rows to render, and how many more each "Show more" adds. Ten: the
 * list is newest first, so the first ten are today's links, and a long history of
 * done postings is a press away rather than a scroll past.
 */
const PAGE_SIZE = 10;

function setStatus(el: HTMLElement, text: string, kind: 'ok' | 'err' | '' = ''): void {
  el.textContent = text;
  el.className = `status ${kind}`.trim();
  // Errors stay until the next action — they usually name something to fix.
  if (text && kind !== 'err') {
    setTimeout(() => { el.textContent = ''; el.className = 'status'; }, 3000);
  }
}

/* ---------------- Tabs ---------------- */

const TABS = ['queue', 'profile', 'questions', 'settings', 'sync', 'help'] as const;
type TabName = (typeof TABS)[number];

function selectTab(name: TabName, pushHash = true): void {
  const changed = $(`tab-${name}`).getAttribute('aria-selected') !== 'true';
  for (const tab of TABS) {
    const button = $(`tab-${tab}`);
    const panel = $(`panel-${tab}`);
    const active = tab === name;
    button.setAttribute('aria-selected', String(active));
    panel.hidden = !active;
  }
  // Which of the panel's two top corners a tab is standing on. The strip spans
  // the panel, so only the first and last tabs touch one; every other tab leaves
  // both corners exposed and they have to be rounded. See options.css.
  document.body.dataset.tabPos =
    name === TABS[0] ? 'first' : name === TABS[TABS.length - 1] ? 'last' : 'mid';
  // A tab switch is a navigation: the panel underneath has been replaced whole,
  // so keeping the old scroll offset opens the new one halfway down itself with
  // its first section — the one the tab is named after — above the viewport.
  //
  // Instant, not smooth: there is nothing left on screen to follow, and the
  // smooth scroll belongs to `revealSection`, which is a journey *to* a place.
  // Only on a real change, so the deep links that call `selectTab` and then
  // `revealSection` (boot, and the checklist's "Go →") are left alone when the
  // tab they name is already the open one.
  if (changed) window.scrollTo({ top: 0 });
  if (pushHash) location.hash = name;
}

const flashing = new WeakMap<Element, number>();

/**
 * Mark where a jump landed. Pressing the same Go twice has to re-play the ring,
 * and re-adding a class the element already carries restarts nothing — hence the
 * remove / reflow / add.
 */
function flashSection(el: HTMLElement): void {
  clearTimeout(flashing.get(el));
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
  flashing.set(el, window.setTimeout(() => el.classList.remove('flash'), 1200));
}

/**
 * Take the user to a section, not just to its tab. A bare `scrollIntoView` parks
 * the heading behind the sticky topbar, and focusing the control would scroll it
 * back under there — hence the measured offset and `preventScroll`. The bar is
 * measured per call because the tab strip is taller once it wraps.
 */
function revealSection(id: string, focus?: string): void {
  const el = $(id);
  // A section in a view the tab's switch is not showing is shown first, like the
  // disclosure below — and the switch says so.
  showViewOf(el);
  // A section inside a folded disclosure is not there to be seen until it is
  // opened — and it has no height to scroll to either, so open it first.
  const fold = el.closest('details');
  if (fold) fold.open = true;
  const bar = document.querySelector<HTMLElement>('.topbar');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const top = el.getBoundingClientRect().top + window.scrollY - (bar?.offsetHeight ?? 0) - 12;
  window.scrollTo({ top: Math.max(0, top), behavior: reduce ? 'auto' : 'smooth' });
  if (focus) document.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
  flashSection(el);
}

/**
 * `#sites&create=<url>`, `#queue&at=import-section&focus=%23urls-paste` — and the
 * legacy bare `#create=<url>` the popup still sends.
 *
 * `at` is a section id and `focus` a selector inside it; together they are what
 * lets a caller name a *place* rather than a tab. See `revealSection`.
 */
function parseHash(): { tab?: TabName; at?: string; focus?: string } {
  const raw = location.hash.replace(/^#/, '');
  if (!raw) return {};
  const parts = raw.split('&');
  const tab = TABS.find((t) => t === parts[0]);
  const param = (name: string) => {
    const hit = parts.find((p) => p.startsWith(`${name}=`));
    return hit ? decodeURIComponent(hit.slice(name.length + 1)) : undefined;
  };
  return { tab, at: param('at'), focus: param('focus') };
}

function initTabs(): void {
  for (const tab of TABS) {
    $(`tab-${tab}`).addEventListener('click', () => {
      // The open tab, pressed again, is the way back to its top — the strip is
      // sticky, so from anywhere down a long list the way out is one press.
      if ($(`tab-${tab}`).getAttribute('aria-selected') === 'true') {
        const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
        window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
        return;
      }
      selectTab(tab);
    });
  }
  initSectionSwitches();
  // "Open Questions ›" and its way back: to another tab and the section it names,
  // the way the Sync tab's "Open the setup guide ›" and the checklist's Go do.
  for (const button of document.querySelectorAll<HTMLButtonElement>('button[data-tab]')) {
    button.addEventListener('click', () => {
      const tab = TABS.find((t) => t === button.dataset.tab);
      if (!tab) return;
      selectTab(tab);
      if (button.dataset.at) revealSection(button.dataset.at);
    });
  }
  // Arrow-key movement between tabs, as a tablist is expected to support.
  $('tab-queue').parentElement!.addEventListener('keydown', (e) => {
    const key = (e as KeyboardEvent).key;
    if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;
    const current = TABS.findIndex((t) => $(`tab-${t}`).getAttribute('aria-selected') === 'true');
    const next = (current + (key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length;
    selectTab(TABS[next]);
    $(`tab-${TABS[next]}`).focus();
  });
}

/* ---------------- Section switch ---------------- */

/**
 * The switch at the top of Profile and Questions: one section at a time, so moving
 * between Your answers and the documents, or Also asked as and Won't fill, is one
 * press each way and never a long scroll down and back. Each button's
 * `data-sections` lists what its view shows; every other section of the tab is
 * hidden. The switch moves into the first section of the view it shows — inside a
 * section, the folder tab still joins the sheet below it.
 */
function initSectionSwitches(): void {
  for (const seg of document.querySelectorAll<HTMLElement>('.seg')) {
    const buttons = [...seg.querySelectorAll<HTMLButtonElement>('.seg-btn')];
    for (const button of buttons) {
      button.setAttribute('aria-controls', viewSections(button)[0]);
      button.addEventListener('click', () => showView(button));
    }
    seg.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.stopPropagation();
      const at = buttons.findIndex((b) => b.getAttribute('aria-selected') === 'true');
      const next = buttons[(at + (e.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length];
      showView(next);
      next.focus();
    });
    // Roving focus from the start: Tab lands on the shown view's button only.
    showView(buttons.find((b) => b.getAttribute('aria-selected') === 'true') ?? buttons[0]);
  }
}

function viewSections(button: HTMLElement): string[] {
  return (button.dataset.sections ?? '').split(' ').filter(Boolean);
}

function showView(chosen: HTMLButtonElement): void {
  const seg = chosen.closest<HTMLElement>('.seg')!;
  for (const button of seg.querySelectorAll<HTMLButtonElement>('.seg-btn')) {
    const on = button === chosen;
    button.setAttribute('aria-selected', String(on));
    button.tabIndex = on ? 0 : -1;
    for (const id of viewSections(button)) $(id).hidden = !on;
  }
  const first = $(viewSections(chosen)[0]);
  if (seg.parentElement !== first) first.prepend(seg);
}

/** Show the view holding `el`, if a section switch has it hidden. */
function showViewOf(el: HTMLElement): void {
  const section = el.closest('section');
  if (!section?.hidden || !section.id) return;
  const button = [...document.querySelectorAll<HTMLButtonElement>('.seg-btn')]
    .find((b) => viewSections(b).includes(section.id));
  if (button) showView(button);
}

/**
 * Say, in a gradient at each end of the page, that there is more of it.
 *
 * This page scrolls in the window and the platform scrollbar is an overlay that
 * is invisible at rest, so a section clipped by the bottom of the viewport looks
 * exactly like a section that ends there — which is the whole reason the queue's
 * lower rows and the simulator's buttons kept going unnoticed.
 *
 * A `ResizeObserver` on `<main>` and not just a scroll listener: switching tab,
 * opening a `?`, and rendering the queue all change how far the page scrolls
 * without scrolling it, and a fade left showing at the very bottom is worse than
 * no fade at all. The 4px slack absorbs fractional device-pixel scroll heights,
 * where `scrollY` never quite reaches its own maximum.
 */
function initScrollFade(): void {
  const update = () => {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const tokens = [];
    if (window.scrollY > 4) tokens.push('up');
    if (window.scrollY < max - 4) tokens.push('down');
    document.body.dataset.scroll = tokens.join(' ');
  };
  window.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', update, { passive: true });
  new ResizeObserver(update).observe(document.querySelector('main')!);
  update();
}

/* ---------------- Profile ---------------- */

/**
 * Write back only the fields a given form owns, leaving the rest of the profile
 * alone. Two forms now edit `profile.values` — the grid here and the cover
 * letter's own section — and the old "collect everything, replace `values`"
 * would have had each of them delete the other's field on save.
 */
async function saveValues(inputs: Iterable<HTMLInputElement | HTMLTextAreaElement>): Promise<void> {
  const current = await getProfile();
  const values: Profile['values'] = { ...current.values };
  for (const el of inputs) {
    const key = el.dataset.field as TextFieldKey;
    const v = el.value.trim();
    if (v) values[key] = v;
    else delete values[key];
  }
  await saveProfile({ ...current, values });
}

/** A form whose edits need an explicit Save, with the dirty bar that says so. */
function bindSavebar(form: HTMLElement, savebar: HTMLElement, save: () => Promise<void>): void {
  // The behavior settings save silently on change while these forms need an
  // explicit Save; the difference has to be visible, or edits get lost on a
  // tab switch. The bar appears the moment anything is dirty.
  form.addEventListener('input', () => { savebar.hidden = false; });
  window.addEventListener('beforeunload', (e) => {
    if (!savebar.hidden) e.preventDefault();
  });
  savebar.querySelector('button')!.addEventListener('click', async () => {
    await save();
    savebar.hidden = true;
  });
}

/** The two numbers a form asks for, under their own heading in Your details. */
const PHONE_FIELDS: ReadonlySet<FieldKey> = new Set(['phone', 'phoneLocal']);

/**
 * The names, under their own heading, in the order they are typed: the name as
 * written, then its Latin spelling — two rows of three on a wide screen.
 */
const NAME_FIELDS: readonly FieldKey[] = [
  'firstName', 'lastName', 'fullName', 'firstNameLatin', 'lastNameLatin', 'fullNameLatin',
];

async function initProfile(): Promise<void> {
  const form = $('profile-form');
  const container = $('profile-fields');
  const phoneGrid = $('phone-fields');
  const nameGrid = $('name-fields');
  const savebar = $('profile-savebar');
  const profile = await getProfile();
  const nameHint = $('name-hint');
  nameHint.textContent = CONCEPT_HELP.latinNames.short ?? '';
  attachHelp(nameHint, CONCEPT_HELP.latinNames);

  // `FIELD_ORDER`, so the form you type into is in the same order as the report
  // you read afterwards. The two documents are excluded — each has its own
  // section below, because each is a file as well as (or instead of) a value.
  // The parts of a phone number are not kept — they are read off the two numbers,
  // and shown under them as they split (`phoneSplitBlock`). The two numbers have a
  // heading of their own, but share the form's one Save.
  // The names first, under their own heading; then everything else in report order.
  const fields = [...NAME_FIELDS, ...FIELD_ORDER.filter((f) => !NAME_FIELDS.includes(f))];
  for (const field of fields) {
    if (field === 'resume' || field === 'coverLetter' || isDerivedField(field)) continue;
    const key = field as TextFieldKey;
    const label = document.createElement('label');
    label.className = LONG_TEXT_FIELDS.has(field) ? 'field wide' : 'field';
    const words = document.createElement('span');
    words.className = 'field-label';
    words.textContent = FIELD_LABELS[field];
    label.appendChild(words);
    // Prose gets a text area across the whole grid — "Additional information" is a
    // paragraph, and a one-line box would hide all of it but the first words.
    const input = LONG_TEXT_FIELDS.has(field) ? document.createElement('textarea') : document.createElement('input');
    if (input instanceof HTMLTextAreaElement) input.rows = 4;
    input.dataset.field = key;
    input.value = profile.values[key] ?? '';
    label.appendChild(input);
    (NAME_FIELDS.includes(field) ? nameGrid : PHONE_FIELDS.has(field) ? phoneGrid : container).appendChild(label);
    if (field === 'phoneLocal') phoneGrid.appendChild(phoneSplitBlock(phoneGrid));
  }

  bindSavebar(form, savebar, async () => {
    await saveValues(form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-field]'));
    setStatus($('profile-status'), 'Saved', 'ok');
  });
}

/**
 * How the two numbers above split, for a form that asks for a dial code or a prefix
 * in a box of its own — redrawn as either number is typed, so moving a space shows
 * its effect before anything is saved. A caption over a row of text, so not a label.
 */
function phoneSplitBlock(form: HTMLElement): HTMLElement {
  const block = document.createElement('div');
  block.className = 'field wide phone-split';
  block.id = 'phone-split';
  const title = document.createElement('span');
  title.className = 'field-label phone-split-title';
  title.textContent = CONCEPT_HELP.phoneParts.title;
  const lines = document.createElement('ul');
  lines.className = 'phone-split-lines';
  block.append(title, lines);
  attachHelp(title, CONCEPT_HELP.phoneParts);

  const value = (key: string) => form.querySelector<HTMLInputElement>(`[data-field="${key}"]`)?.value ?? '';
  const draw = () => {
    const split = phoneSplitLines(value('phone'), value('phoneLocal'));
    block.hidden = split.length === 0;
    lines.replaceChildren(...split.map((line) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'phone-split-label';
      name.textContent = line.label;
      const text = document.createElement('span');
      text.className = line.ok ? 'phone-split-parts' : 'phone-split-parts phone-split-none';
      text.textContent = line.text;
      li.append(name, text);
      return li;
    }));
  };
  form.addEventListener('input', (e) => {
    const key = (e.target as HTMLElement).dataset?.field;
    if (key === 'phone' || key === 'phoneLocal') draw();
  });
  // Drawn once the two boxes exist: this block is appended after the local one.
  queueMicrotask(draw);
  return block;
}

/* ---------------- Wordings ---------------- */

/** A chip the editor shows but does not own: a question learned from an answer. */
interface FixedChip {
  text: string;
  /** What ties it to more than its wording — "in “reference 1”", "on site.com only". */
  note?: string;
  aria: string;
  onRemove(): void;
}

/**
 * A list of wordings as chips, with a box to add one. Enter or a comma adds what
 * is typed; × on a chip removes it. `onChange` gets the whole new list — the
 * caller decides where it is stored. `fixed` chips come first — the questions a
 * field fills because an answer taught it, quoted, each with its own ×.
 */
function chipEditor(
  values: string[], placeholder: string, label: string, onChange: (next: string[]) => void, fixed: FixedChip[] = [],
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'chipedit';
  let list = [...values];

  const fixedChip = (f: FixedChip): HTMLElement => {
    const chip = document.createElement('span');
    chip.className = 'chip chipedit-chip chip-learned';
    const text = document.createElement('span');
    text.textContent = `“${f.text}”`;
    chip.append(text);
    if (f.note) {
      const note = document.createElement('small');
      note.className = 'chip-note';
      note.textContent = f.note;
      chip.append(note);
    }
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'chipedit-x';
    x.textContent = '×';
    x.setAttribute('aria-label', f.aria);
    x.addEventListener('click', () => f.onRemove());
    chip.append(x);
    return chip;
  };

  const draw = () => {
    wrap.replaceChildren(...fixed.map(fixedChip), ...list.map((v, i) => {
      const chip = document.createElement('span');
      chip.className = 'chip chipedit-chip';
      const text = document.createElement('span');
      text.textContent = v;
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'chipedit-x';
      x.textContent = '×';
      x.setAttribute('aria-label', `Remove “${v}”`);
      x.addEventListener('click', () => {
        list = list.filter((_, j) => j !== i);
        onChange(list);
        draw();
        input.focus();
      });
      chip.append(text, x);
      return chip;
    }), input);
  };

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'chipedit-input';
  input.placeholder = placeholder;
  input.setAttribute('aria-label', label);
  const commit = () => {
    const words = input.value.split(',').map((w) => w.trim()).filter(Boolean)
      .filter((w) => !list.some((x) => x.toLowerCase() === w.toLowerCase()));
    input.value = '';
    if (!words.length) return;
    list = [...list, ...words];
    onChange(list);
    draw();
    input.focus();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit(); }
    if (e.key === 'Backspace' && !input.value && list.length) {
      list = list.slice(0, -1);
      onChange(list);
      draw();
      input.focus();
    }
  });
  input.addEventListener('blur', commit);
  draw();
  return wrap;
}

/* ---------------- Long lists ---------------- */

/**
 * Your answers, Also asked as and Won't fill grow by themselves with every form
 * answered, so each is shown like the Postings: ten at a time, Show more for the
 * rest, and a search box once there is more than a page. The query and the count
 * live here, outside the DOM, so a redraw (an answer remembered in another tab)
 * keeps the user's place.
 */
type ListKey = 'custom' | 'also' | 'wontfill';
const listViews: Record<ListKey, { query: string; shown: number }> = {
  custom: { query: '', shown: PAGE_SIZE },
  also: { query: '', shown: PAGE_SIZE },
  wontfill: { query: '', shown: PAGE_SIZE },
};

function initListView(key: ListKey, render: () => Promise<void>): void {
  const view = listViews[key];
  $<HTMLInputElement>(`${key}-search`).addEventListener('input', (e) => {
    view.query = (e.target as HTMLInputElement).value;
    view.shown = PAGE_SIZE;
    void render();
  });
  $(`${key}-more`).addEventListener('click', () => {
    view.shown += PAGE_SIZE;
    void render();
  });
}

/** Forget a list's search — so the entry just added is on the page to be seen. */
function clearListQuery(key: ListKey): void {
  listViews[key].query = '';
  $<HTMLInputElement>(`${key}-search`).value = '';
}

/**
 * The page of `all` to draw: filtered by the list's search, cut to its count, with
 * the search box, Show more and "No … matches" set to match. The search box stays
 * hidden on a list that fits one page, unless a query is still in it.
 */
function pageView<T>(key: ListKey, all: T[], texts: (item: T) => Array<string | undefined>): T[] {
  const view = listViews[key];
  $(`${key}-search`).hidden = all.length <= PAGE_SIZE && !view.query;
  const hits = view.query.trim() ? all.filter((item) => matchesQuery(texts(item), view.query)) : all;
  const { page, left } = pageOf(hits, view.shown);
  const more = $<HTMLButtonElement>(`${key}-more`);
  more.hidden = left === 0;
  more.textContent = `Show more (${left} left)`;
  $(`${key}-nomatch`).hidden = !(all.length > 0 && hits.length === 0);
  return page;
}

/** The count on a section switch's button — nothing at all for an empty list. */
function setSegCount(id: string, n: number): void {
  $(id).textContent = n ? String(n) : '';
}

/* ---------------- The questions a field fills ---------------- */

/** What ties a learned question to more than its wording, said beside it — never as a tooltip. */
function lessonNote(lesson: Lesson): string | undefined {
  const sig = lesson.signature;
  if (sig.host) return `on ${sig.host} only`;
  if (sig.index !== undefined) return 'by position';
  if (sig.section) return `in “${sig.section}”`;
  return undefined;
}

/** The questions an answer taught this field, as chips with a × that forgets each one. */
function learnedChips(lessons: Lesson[], field: FieldId): FixedChip[] {
  return lessonsFor(lessons, field).map((lesson) => ({
    text: lesson.label,
    note: lessonNote(lesson),
    aria: `Stop filling “${lesson.label}” with this`,
    onRemove: () => void forgetLesson(lesson.id),
  }));
}

async function forgetLesson(id: string): Promise<void> {
  await mutateLessons((l) => forget(l, id));
  await renderAnswers();
}

/** Everything on the tab that lists what fills which question, drawn again. */
async function renderAnswers(): Promise<void> {
  await Promise.all([renderAlsoAsked(), renderCustomFields(), renderWontFill()]);
}

/* ---------------- Also asked as ---------------- */

/**
 * The other questions the built-in details fill: the wordings the user gave them,
 * and the questions remembered from their answers ("Preferred contact" → Email).
 * Only the details that have any — two dozen empty editors would bury the form —
 * and one row to add a wording to any detail, for the board that asks for
 * "Christian name".
 */
async function renderAlsoAsked(): Promise<void> {
  const [profile, lessons] = await Promise.all([getProfile(), getLessons()]);
  const all = fieldChoices(profile)
    .filter((c) => c.group === 'builtIn')
    .map((c) => c.id as FieldKey)
    .filter((f) => (profile.keywords?.[f]?.length ?? 0) > 0 || lessonsFor(lessons, f).length > 0);
  const page = pageView('also', all, (f) => [
    fieldLabel(profile, f), fieldValue(profile, f),
    ...(profile.keywords?.[f] ?? []), ...lessonsFor(lessons, f).map((l) => l.label),
  ]);
  // A search opens every card it found: the match is usually one question inside.
  const searching = !!listViews.also.query.trim();
  $('also-list').replaceChildren(...page.map((f) => alsoCard(profile, lessons, f, searching || openAlso.has(f))));
  $('also-empty').hidden = all.length > 0;
  // Counted in questions, like Won't fill beside it — not in cards.
  setSegCount('seg-n-also', all.reduce((n, f) =>
    n + (profile.keywords?.[f]?.length ?? 0) + lessonsFor(lessons, f).length, 0));
}

/**
 * The Also asked as cards that are open. Folded is the resting state — one detail
 * can gather dozens of remembered questions, and ten open cards were a wall — and a
 * redraw must not fold the one the user is working in.
 */
const openAlso = new Set<FieldKey>();

function alsoCard(profile: Profile, lessons: Lesson[], field: FieldKey, open: boolean): HTMLElement {
  const card = document.createElement('div');
  card.className = 'custom-card also-card';
  card.dataset.field = field;
  const label = fieldLabel(profile, field);
  const editor = chipEditor(profile.keywords?.[field] ?? [], 'Add a wording…', `Other wordings for ${label}`, (next) => {
    void mutateProfile((p) => ({ ...p, keywords: { ...p.keywords, [field]: next } }))
      .then(() => setStatus($('wordings-status'), 'Saved', 'ok'));
  }, learnedChips(lessons, field));
  editor.id = `also-body-${field}`;
  editor.hidden = !open;

  // The whole head is the one control: a press anywhere on the line opens it.
  const head = document.createElement('button');
  head.type = 'button';
  head.className = 'also-head';
  head.setAttribute('aria-expanded', String(open));
  head.setAttribute('aria-controls', editor.id);
  const name = document.createElement('b');
  name.textContent = label;
  const value = document.createElement('span');
  value.className = 'also-value';
  value.textContent = fieldValue(profile, field) ?? '';
  const n = (profile.keywords?.[field]?.length ?? 0) + lessonsFor(lessons, field).length;
  const count = document.createElement('span');
  count.className = 'also-count';
  count.textContent = `${n} ${n === 1 ? 'question' : 'questions'}`;
  const caret = document.createElement('span');
  caret.className = 'also-caret';
  caret.setAttribute('aria-hidden', 'true');
  head.append(name, value, count, caret);
  head.addEventListener('click', () => {
    const now = editor.hidden;
    editor.hidden = !now;
    head.setAttribute('aria-expanded', String(now));
    if (now) openAlso.add(field); else openAlso.delete(field);
  });

  card.append(head, editor);
  return card;
}

function initAlsoAsked(): Promise<void> {
  const select = $<HTMLSelectElement>('wording-field');
  const text = $<HTMLInputElement>('wording-text');
  const choose = new Option('Which detail?', '');
  choose.disabled = true;
  choose.selected = true;
  select.replaceChildren(choose, ...FIELD_ORDER.filter((f) => !isDerivedField(f)).map((f) => new Option(FIELD_LABELS[f], f)));
  const add = async () => {
    const field = select.value as FieldKey;
    const words = text.value.split(',').map((w) => w.trim()).filter(Boolean);
    if (!field || !words.length) return;
    await mutateProfile((p) => {
      const have = p.keywords?.[field] ?? [];
      const fresh = words.filter((w) => !have.some((x) => x.toLowerCase() === w.toLowerCase()));
      return fresh.length ? { ...p, keywords: { ...p.keywords, [field]: [...have, ...fresh] } } : p;
    });
    text.value = '';
    select.value = '';
    setStatus($('wordings-status'), `Saved — “${words.join('”, “')}” fills ${FIELD_LABELS[field]}`, 'ok');
    // Show where it went: that detail's card, open.
    openAlso.add(field);
    await renderAlsoAsked();
  };
  initListView('also', renderAlsoAsked);
  $('wording-add').addEventListener('click', () => void add());
  text.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); void add(); }
  });
  return renderAlsoAsked();
}

/* ---------------- Your answers ---------------- */

const KIND_LABELS: Record<CustomFieldKind, string> = {
  text: 'Short answer',
  longText: 'Long answer',
  yesNo: 'Yes / No',
  choices: 'Several choices',
};

/** Save one custom field's edit, without rewriting the others. */
async function patchCustomField(id: string, patch: Partial<CustomField>): Promise<void> {
  await mutateProfile((p) => ({
    ...p,
    customFields: (p.customFields ?? []).map((f) => (f.id === id ? { ...f, ...patch } : f)),
  }));
  setStatus($('custom-status'), 'Saved', 'ok');
}

/** The answer box, shaped by the kind: a line, a paragraph, or Yes/No. */
function answerControl(field: CustomField): HTMLElement {
  if (field.kind === 'yesNo') {
    const select = document.createElement('select');
    select.className = 'custom-value';
    select.setAttribute('aria-label', `Answer for ${field.label}`);
    for (const v of ['', 'Yes', 'No']) select.append(new Option(v || 'Choose…', v));
    select.value = field.value;
    select.addEventListener('change', () => void patchCustomField(field.id, { value: select.value }));
    return select;
  }
  const lines = field.kind === 'longText' || field.kind === 'choices';
  const box = lines ? document.createElement('textarea') : document.createElement('input');
  box.className = 'custom-value';
  if (box instanceof HTMLTextAreaElement) box.rows = 3;
  box.value = field.value;
  // The boxes of a "select all that apply", ticked by their words.
  box.placeholder = field.kind === 'choices' ? 'One choice per line' : 'Your answer';
  box.setAttribute('aria-label', `Answer for ${field.label}`);
  box.addEventListener('change', () => void patchCustomField(field.id, { value: box.value.trim() }));
  return box;
}

function customCard(field: CustomField, lessons: Lesson[]): HTMLElement {
  const card = document.createElement('div');
  card.className = `custom-card${field.learned ? ' is-learned' : ''}`;
  card.dataset.field = field.id;

  const head = document.createElement('div');
  head.className = 'custom-head';
  const name = document.createElement('input');
  name.className = 'custom-name';
  name.value = field.label;
  name.placeholder = 'Name, e.g. Years of experience';
  name.setAttribute('aria-label', 'Name');
  name.addEventListener('change', () => {
    const label = name.value.trim();
    if (label) void patchCustomField(field.id, { label });
    else name.value = field.label;
  });

  const kind = document.createElement('select');
  kind.className = 'custom-kind';
  kind.setAttribute('aria-label', 'Kind of answer');
  for (const [k, label] of Object.entries(KIND_LABELS)) kind.append(new Option(label, k));
  kind.value = field.kind;
  kind.addEventListener('change', async () => {
    await patchCustomField(field.id, { kind: kind.value as CustomFieldKind });
    await renderCustomFields();
  });

  // Remove asks first when questions point at the answer: they would be forgotten
  // with it, and each is something an answer taught, not something to lose by a
  // stray press. The confirm is the button itself, worded with the count.
  const used = lessonsFor(lessons, field.id).length;
  const remove = document.createElement('button');
  // Quiet: one answer's Remove, on every card — the outlined red is for removing many.
  remove.className = 'btn-ghost btn-danger custom-remove';
  remove.textContent = 'Remove';
  let armed = false;
  remove.addEventListener('click', async () => {
    if (used && !armed) {
      armed = true;
      remove.textContent = `Remove, and the ${used === 1 ? 'question' : `${used} questions`} it fills?`;
      return;
    }
    await mutateProfile((p) => ({ ...p, customFields: (p.customFields ?? []).filter((f) => f.id !== field.id) }));
    await mutateLessons((l) => dropField(l, field.id));
    await renderAnswers();
  });
  remove.addEventListener('blur', () => {
    if (!armed) return;
    armed = false;
    remove.textContent = 'Remove';
  });
  head.append(name, kind, remove);

  // Two fields, laid out like every other field on the page: the words over the
  // control, and a remembered answer's note under its value.
  const answer = document.createElement('label');
  answer.className = 'field';
  const answerCap = document.createElement('span');
  answerCap.className = 'field-label';
  answerCap.textContent = 'Answer';
  answer.append(answerCap, answerControl(field));
  if (field.learned) {
    const meta = document.createElement('small');
    meta.className = 'field-hint custom-meta';
    meta.textContent = 'Remembered from your answers — it changes when you give a different one.';
    answer.append(meta);
  }

  // Not a <label>: it holds a row of chips, each with its own ×.
  const words = document.createElement('div');
  words.className = 'field';
  const wordsCap = document.createElement('span');
  wordsCap.className = 'field-label';
  wordsCap.textContent = 'Fills questions like';
  words.append(wordsCap, chipEditor(field.keywords, 'Add a wording…', `Questions ${field.label} fills`, (next) => {
    void patchCustomField(field.id, { keywords: next });
  }, learnedChips(lessons, field.id)));

  card.append(head, answer, words);
  return card;
}

/** Newest first: what it just remembered is what someone comes here to check. */
function newestFirst(fields: CustomField[]): CustomField[] {
  return fields
    .map((f, i) => ({ f, i }))
    .sort((a, b) => (b.f.createdAt ?? 0) - (a.f.createdAt ?? 0) || a.i - b.i)
    .map(({ f }) => f);
}

async function renderCustomFields(): Promise<void> {
  const [profile, lessons] = await Promise.all([getProfile(), getLessons()]);
  const fields = newestFirst(profile.customFields ?? []);
  const page = pageView('custom', fields, (f) => [
    f.label, f.value, ...f.keywords, ...lessonsFor(lessons, f.id).map((l) => l.label),
  ]);
  $('custom-fields').replaceChildren(...page.map((f) => customCard(f, lessons)));
  $('custom-empty').hidden = fields.length > 0;
  setSegCount('seg-n-answers', fields.length);
}

function initCustomFields(): Promise<void> {
  attachHelp($('custom-heading'), CONCEPT_HELP.customFields);
  initListView('custom', renderCustomFields);
  $('custom-add').addEventListener('click', async () => {
    const field = newCustomField('', 'text');
    field.label = 'New answer';
    await mutateProfile((p) => ({ ...p, customFields: [...(p.customFields ?? []), field] }));
    // Newest first, so it is the top card — unless a search would hide it.
    clearListQuery('custom');
    await renderCustomFields();
    const name = document.querySelector<HTMLInputElement>(`.custom-card[data-field="${field.id}"] .custom-name`);
    name?.focus();
    name?.select();
  });
  return renderCustomFields();
}

/* ---------------- Won't fill ---------------- */

/**
 * The questions set aside — a box the user emptied after it was filled, or a
 * learning they undid — newest first, each with the one way back: Fill again.
 */
async function renderWontFill(): Promise<void> {
  const all = (await getLessons())
    .filter((l) => !targetField(l))
    .sort((a, b) => b.createdAt - a.createdAt);
  $('wontfill-empty').hidden = all.length > 0;
  setSegCount('seg-n-wontfill', all.length);
  const lessons = pageView('wontfill', all, (l) => [l.label, l.taughtOn, l.signature.host, l.signature.section]);
  const box = $('wontfill-list');
  if (!lessons.length) { box.replaceChildren(); return; }
  const group = document.createElement('div');
  group.className = 'learned-group';
  group.append(...lessons.map((lesson) => {
    const row = document.createElement('div');
    row.className = 'learned-row';
    const text = document.createElement('div');
    text.className = 'learned-text';
    const q = document.createElement('span');
    q.className = 'learned-q';
    q.textContent = `“${lesson.label}”`;
    const meta = document.createElement('small');
    // A question pinned to its site already names it — "on site.com only".
    meta.textContent = [
      lesson.taughtOn && !lesson.signature.host ? `set aside on ${lesson.taughtOn}` : undefined,
      lessonNote(lesson),
    ].filter(Boolean).join(' · ');
    text.append(q, meta);
    const again = document.createElement('button');
    again.className = 'btn-ghost learned-remove';
    again.textContent = 'Fill again';
    again.setAttribute('aria-label', `Fill “${lesson.label}” again`);
    again.addEventListener('click', () => void forgetLesson(lesson.id));
    row.append(text, again);
    return row;
  }));
  box.replaceChildren(group);
}

function initWontFill(): Promise<void> {
  attachHelp($('wontfill-heading'), CONCEPT_HELP.learning);
  initListView('wontfill', renderWontFill);
  return renderWontFill();
}

/* ---------------- The two documents ---------------- */

/** One live preview URL per document; see `previewDoc`. */
const previewUrls = new Map<DocKind, string>();
addEventListener('pagehide', () => {
  for (const url of previewUrls.values()) URL.revokeObjectURL(url);
  previewUrls.clear();
});

/**
 * Open the stored document in a tab, as the type `previewType` allows — never the
 * stored type (see `docPreview.ts`). The URL lives until the next preview of the
 * same document or until this page goes: revoked at once, a reload of the preview
 * tab would find nothing.
 */
async function previewDoc(kind: DocKind): Promise<void> {
  const doc = await getDoc(kind);
  const type = doc && previewType(doc);
  if (!doc || !type) return;
  const old = previewUrls.get(kind);
  if (old) URL.revokeObjectURL(old);
  const url = URL.createObjectURL(new Blob([doc.data], { type }));
  previewUrls.set(kind, url);
  window.open(url, '_blank', 'noopener');
}

/** Save the stored document under its own name — the same anchor download as the backup export. */
async function downloadDoc(kind: DocKind): Promise<void> {
  const doc = await getDoc(kind);
  if (!doc) return;
  const href = URL.createObjectURL(new Blob([doc.data], { type: doc.type || 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = href;
  a.download = doc.name;
  a.click();
  URL.revokeObjectURL(href);
}

/**
 * A stored document's row: the picker, what is held, Preview · Download, and
 * Remove. One function for both, so the CV and the cover-letter upload cannot
 * drift apart. Preview and Download read the file when pressed, so a document that
 * arrived by sync since the page loaded is the one opened.
 */
function initDoc(kind: DocKind, ids: {
  input: string; pick: string; current: string; clear: string; preview: string; download: string;
}): Promise<void> {
  const input = $<HTMLInputElement>(ids.input);
  const pick = $(ids.pick);
  const current = $(ids.current);
  const preview = $<HTMLButtonElement>(ids.preview);
  const download = $<HTMLButtonElement>(ids.download);
  const clear = $<HTMLButtonElement>(ids.clear);
  const show = async () => {
    const doc = await getDoc(kind);
    // The date says which version this is — the one point of a CV that gets
    // re-uploaded every few weeks. Older files with no date simply have none.
    const uploaded = doc?.uploadedAt ? ` · uploaded ${formatDay(doc.uploadedAt)}` : '';
    current.textContent = doc
      ? `Current: ${doc.name} (${Math.round(doc.data.byteLength / 1024)} KB)${uploaded}`
      : 'None stored.';
    current.classList.toggle('none', !doc);
    // What the picker does now: put a file there, or put another in its place.
    pick.textContent = doc ? 'Replace file' : 'Choose file';
    // Nothing held, nothing to open, save or take away.
    download.hidden = !doc;
    clear.hidden = !doc;
    // A Word file cannot be shown in a tab; it can still be downloaded.
    preview.hidden = !doc || !previewType(doc);
  };
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    await setDoc(kind, file);
    await show();
  });
  clear.addEventListener('click', async () => {
    await clearDoc(kind);
    input.value = '';
    await show();
  });
  preview.addEventListener('click', () => void previewDoc(kind));
  download.addEventListener('click', () => void downloadDoc(kind));
  return show();
}

async function initCv(): Promise<void> {
  await initDoc('resume', {
    input: 'cv-input', pick: 'cv-pick', current: 'cv-current', clear: 'clear-cv',
    preview: 'preview-cv', download: 'download-cv',
  });
}

/** Text *and* file — see `CONCEPT_HELP.coverLetter` for why both are offered. */
async function initCoverLetter(): Promise<void> {
  const text = $<HTMLTextAreaElement>('cover-text');
  text.dataset.field = 'coverLetter';
  text.value = (await getProfile()).values.coverLetter ?? '';

  const section = $('cover-section');
  attachHelp(section.querySelector('h2')!, CONCEPT_HELP.coverLetter);
  section.querySelector('.hint')!.textContent = CONCEPT_HELP.coverLetter.short ?? '';

  bindSavebar(text, $('cover-savebar'), () => saveValues([text]));
  await initDoc('coverLetter', {
    input: 'cover-input', pick: 'cover-pick', current: 'cover-current', clear: 'clear-cover',
    preview: 'preview-cover', download: 'download-cover',
  });
}

/* ---------------- Inline help ---------------- */

/**
 * Attaches a `?` to a control's label, disclosing that setting's explanation
 * directly beneath it. The catalog is the copy; this only decides where it goes.
 */
function attachHelp(
  anchor: HTMLElement,
  entry: HelpEntry,
  /**
   * Where the panel goes. A sibling of the anchor by default — but a `.setrow`
   * lives in a `repeat(auto-fit, …)` grid, and a panel inserted *after* one is a
   * new grid item: pressing a `?` on the first setting shunted every following
   * row into a different column. Those callers place it inside the row instead,
   * so the row grows and nothing else moves.
   */
  place: (panel: HTMLElement) => void = (panel) => anchor.after(panel),
): void {
  let panel: HTMLElement | undefined;
  trailHelp(anchor, helpButton(entry.title, false, (open) => {
    panel?.remove();
    panel = undefined;
    if (open) {
      panel = helpPanel(entry);
      place(panel);
    }
  }));
}

/**
 * Each settings row gets the catalog's one-line `short` as its caption and the full
 * entry behind a `?`. The reference captions every settings row, and writing those
 * lines into the HTML meant the row and the `?` beside it could disagree — which
 * they had already started to. The `?` is anchored in the title so it sits inline
 * with it; the panel opens below the whole row, past the caption.
 *
 * Module scope rather than inside `initSettings`, because the Sync section renders
 * its row the same way and a second copy is how the two would drift.
 */
function attachRowHelp(control: HTMLElement, entry: HelpEntry): void {
  const row = control.closest('.setrow') as HTMLElement;
  const text = row.querySelector('.setrow-text') as HTMLElement;
  // The title is the catalog's, so the row, its `?` panel and the Sync tab's
  // "What syncs" list all name the setting the same way. It was written out in
  // options.html as well, and the two copies had started to differ.
  const title = text.querySelector('h5');
  if (title) title.textContent = entry.title;
  // The `?` lands on the title's last word (`trailHelp` reaches into the `h5`),
  // so a title that wraps on a phone carries it to its last line. Beside the `h5`,
  // as a flex sibling, it sat at the block's far edge, centred between two lines.
  attachHelp(text, entry, (panel) => {
    panel.classList.add('setrow-help');
    row.append(panel);
  });
  if (entry.short) {
    // A span, not a <p>: this used to live inside the text block, half of which
    // are the control's own <label> and take phrasing content only.
    const caption = document.createElement('span');
    caption.className = 'setrow-caption';
    caption.textContent = entry.short;
    // A *sibling* of the text block, and the last thing in the row. Inside the
    // block it made that block two lines tall, and `align-items: center` then
    // centred the toggle against both — so every switch on this page sat half a
    // line below the title it belongs to. Last, not straight after the text: its
    // `flex: 1 0 100%` starts a new line, which between the title and the control
    // would have taken the control down with it. The lazily-built `?` panel is
    // appended to the row too, so it still opens beneath this.
    row.append(caption);
  }
}

/** The Help tab. Static content, all of it from the catalog. */
function initHelp(): void {
  const flow = [
    'You save your details and your CV once, on the Profile tab.',
    'You open a job posting — by hand, or from the queue.',
    'Every input on the page goes past the extension. What it recognises is filled and '
      + 'outlined green; what it only suspects is outlined yellow; what it does not know you '
      + 'answer yourself. The pill in the corner says it is on.',
    'More fields appearing — a form opening, the next page of one — are filled as they appear.',
    'When you answer a question yourself, the answer is remembered — the pill says so, with '
      + 'an Undo — and the next form that asks the same question, on any site, gets it.',
    'You check the page and press the site’s own Submit button. Then close the tab: on a '
      + 'queue tab that finishes the posting and opens the next.',
  ];
  $('help-flow').replaceChildren(...flow.map((text) => {
    const li = document.createElement('li');
    li.append(...richText(text));
    return li;
  }));

  const concepts: Array<keyof typeof CONCEPT_HELP> = [
    'howItWorks', 'neverSubmits', 'learning', 'fieldMenu', 'customFields', 'phoneParts', 'latinNames', 'dots',
    'leftAlone', 'sessions', 'batches', 'queuePill', 'done', 'cleanup', 'syncClient',
  ];
  $('help-concepts').replaceChildren(...concepts.map((key) => helpPanel(CONCEPT_HELP[key])));

  // Written here rather than in the catalog: these are symptoms, not settings,
  // and each one is a pointer at the entry that explains the cause.
  const trouble: HelpEntry[] = [
    {
      title: 'Nothing was filled at all',
      body: 'Check the switch in the popup is on, and that your details are on the Profile '
        + 'tab. A page with a password box on its form is left alone on purpose — that is a '
        + 'login or a sign-up. Otherwise press Fill in the popup: it fills the page whatever '
        + 'the switch says.',
    },
    {
      title: 'A question stayed grey',
      body: 'Nothing recognised it. Answer it yourself and leave the box: the answer is '
        + 'remembered, and every site asking it the same way is filled from then on. Long text '
        + 'and tick boxes are the exception — those are never kept.',
    },
    {
      title: 'It filled a box with the wrong thing',
      body: 'Type the right answer over it. If it is another of your details, the question is '
        + 'linked to that one; if it is something else, that question gets your answer from '
        + 'then on — your saved detail is not changed. To stop it filling the box at all, empty '
        + 'it. Every question and the answer it gets is listed under Profile, where any of it '
        + 'can be removed.',
    },
    {
      title: 'A field is not filled at all',
      body: 'Some fields are drawn in ways the extension cannot read as a question — a custom '
        + 'drop-down, a box hidden behind a button. Fill those yourself; nothing about them is '
        + 'learned.',
    },
    {
      title: 'The queue opened far too many tabs',
      body: 'Lower “Tabs at once” on the Queue tab. A session keeps that many postings '
        + 'open and opens the next as you close each one; on a phone use 1–2.',
    },
  ];
  $('help-trouble').replaceChildren(...trouble.map(helpPanel));

  renderSyncGuide();
}

/**
 * Copy a read-only field's value, saying so in `statusEl` either way. The
 * clipboard refuses when the document is not focused — trivially the case with
 * devtools open — and an unhandled rejection left the user with no message at
 * all beside a field that had not been copied. The redirect URI is the one value
 * sync setup cannot proceed without, so a failure has to say so and select the
 * field for copying by hand.
 */
async function copyField(field: HTMLInputElement, statusEl: HTMLElement): Promise<void> {
  try {
    await navigator.clipboard.writeText(field.value);
    setStatus(statusEl, 'Copied — paste it into the OAuth client in Google Cloud', 'ok');
  } catch {
    field.select();
    setStatus(statusEl, 'Could not reach the clipboard — the address is selected, copy it with ⌘/Ctrl+C', 'err');
  }
}

/**
 * Help → Setting up sync: the numbered guide and the errors Google shows when a
 * step went wrong. The step that creates the client carries this browser's own
 * redirect URI, because that one value is derived from the extension ID and is
 * the one most often pasted into the wrong box.
 */
function renderSyncGuide(): void {
  $('sync-guide-steps').replaceChildren(...SYNC_SETUP_STEPS.map(guideStep));
  $('sync-guide-trouble').replaceChildren(...SYNC_TROUBLESHOOTING.map(helpPanel));
}

function guideStep(step: GuideStep, i: number): HTMLLIElement {
  const li = document.createElement('li');
  li.className = 'guide-step';

  const num = document.createElement('span');
  num.className = 'guide-num';
  num.setAttribute('aria-hidden', 'true');
  num.textContent = String(i + 1);

  const content = document.createElement('div');
  content.className = 'guide-content';
  const title = document.createElement('b');
  title.className = 'guide-title';
  title.textContent = step.title;
  const body = document.createElement('p');
  body.className = 'guide-body';
  body.append(...richText(step.body));
  content.append(title, body);

  if (step.showsRedirectUri) {
    const box = document.createElement('div');
    box.className = 'guide-uri';
    const field = document.createElement('input');
    field.type = 'text';
    field.readOnly = true;
    field.id = 'sync-guide-uri';
    field.value = chrome.identity.getRedirectURL();
    field.setAttribute('aria-label', 'This browser\u2019s redirect URI');
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'btn';
    copy.textContent = 'Copy';
    const status = document.createElement('p');
    status.className = 'status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    copy.onclick = () => copyField(field, status);
    box.append(field, copy);
    content.append(box, status);
  }

  if (step.link) {
    const a = document.createElement('a');
    a.className = 'btn guide-link';
    a.href = step.link.href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = `${step.link.label} ↗`;
    content.append(a);
  }

  li.append(num, content);
  return li;
}

/* ---------------- Settings ---------------- */

async function initSettings(): Promise<void> {
  const fillAuto = $<HTMLInputElement>('fill-auto');
  const learnTyping = $<HTMLInputElement>('learn-typing');
  const learnTicks = $<HTMLInputElement>('learn-tick-boxes');
  const learnLong = $<HTMLInputElement>('learn-long-answers');
  const fieldMenu = $<HTMLInputElement>('offer-field-menu');
  const splitPhones = $<HTMLInputElement>('split-phones');
  const latinNames = $<HTMLInputElement>('prefer-latin-names');
  const skipFiles = $<HTMLInputElement>('skip-files-on-form');
  const waitUploads = $<HTMLInputElement>('wait-before-uploads');
  const holdScroll = $<HTMLInputElement>('hold-scroll');
  const webComponents = $<HTMLInputElement>('read-web-components');
  const dropdowns = $<HTMLInputElement>('fill-dropdowns');
  const showPill = $<HTMLInputElement>('show-pill');
  const openCard = $<HTMLInputElement>('open-card-filled');
  const movablePill = $<HTMLInputElement>('movable-pill');
  const keepInBrowser = $<HTMLInputElement>('keep-in-browser');
  const queueTurnsOn = $<HTMLInputElement>('queue-turns-on');
  const keepsGroup = $<HTMLInputElement>('queue-keeps-group');
  const openedFinish = $<HTMLInputElement>('opened-tabs-finish');
  const markStale = $<HTMLInputElement>('mark-stale');
  const carriesOn = $<HTMLInputElement>('queue-carries-on');

  const settings = await getSettings();
  fillAuto.checked = settings.fillAutomatically;
  learnTyping.checked = settings.learnFromTyping;
  learnTicks.checked = settings.learnTickBoxes;
  learnLong.checked = settings.learnLongAnswers;
  fieldMenu.checked = settings.offerFieldMenu;
  splitPhones.checked = settings.splitPhoneNumbers;
  latinNames.checked = settings.preferLatinNames;
  skipFiles.checked = settings.skipFilesOnForm;
  waitUploads.checked = settings.waitBeforeUploads;
  holdScroll.checked = settings.holdScrollWhileFilling;
  webComponents.checked = settings.readWebComponents;
  dropdowns.checked = settings.fillDropdowns;
  showPill.checked = settings.showActivePill;
  openCard.checked = settings.openCardWhenFilled;
  movablePill.checked = settings.movablePill;
  keepInBrowser.checked = settings.keepInBrowser;
  queueTurnsOn.checked = settings.queueTurnsOn;
  keepsGroup.checked = settings.queueKeepsGroup;
  openedFinish.checked = settings.openedTabsFinish;
  markStale.checked = settings.markStalePostings;
  carriesOn.checked = settings.queueCarriesOn;

  const persist = async () => {
    const s = await getSettings();
    await saveSettings({
      ...s,
      fillAutomatically: fillAuto.checked,
      learnFromTyping: learnTyping.checked,
      learnTickBoxes: learnTicks.checked,
      learnLongAnswers: learnLong.checked,
      offerFieldMenu: fieldMenu.checked,
      splitPhoneNumbers: splitPhones.checked,
      preferLatinNames: latinNames.checked,
      skipFilesOnForm: skipFiles.checked,
      waitBeforeUploads: waitUploads.checked,
      holdScrollWhileFilling: holdScroll.checked,
      readWebComponents: webComponents.checked,
      fillDropdowns: dropdowns.checked,
      showActivePill: showPill.checked,
      openCardWhenFilled: openCard.checked,
      movablePill: movablePill.checked,
      keepInBrowser: keepInBrowser.checked,
      queueTurnsOn: queueTurnsOn.checked,
      queueKeepsGroup: keepsGroup.checked,
      openedTabsFinish: openedFinish.checked,
      markStalePostings: markStale.checked,
      queueCarriesOn: carriesOn.checked,
    });
    void renderQueue();
    setStatus($('settings-status'), 'Saved', 'ok');
  };

  for (const control of [
    fillAuto, learnTyping, fieldMenu, splitPhones, latinNames, skipFiles, showPill, openCard, movablePill, keepInBrowser, queueTurnsOn, markStale,
    keepsGroup, openedFinish, carriesOn, webComponents, dropdowns, learnTicks, learnLong, waitUploads, holdScroll,
  ]) {
    control.addEventListener('change', persist);
  }
  // The popup's and the card's switch write the same setting; this row follows them.
  chrome.storage.onChanged.addListener((changes, area) => {
    const next = changes.settings?.newValue as Partial<Settings> | undefined;
    if (area === 'local' && next && typeof next.fillAutomatically === 'boolean') fillAuto.checked = next.fillAutomatically;
  });

  attachRowHelp(fillAuto, SETTINGS_HELP.fillAutomatically);
  attachRowHelp(learnTyping, SETTINGS_HELP.learnFromTyping);
  attachRowHelp(learnTicks, SETTINGS_HELP.learnTickBoxes);
  attachRowHelp(learnLong, SETTINGS_HELP.learnLongAnswers);
  attachRowHelp(fieldMenu, SETTINGS_HELP.offerFieldMenu);
  attachRowHelp(splitPhones, SETTINGS_HELP.splitPhoneNumbers);
  attachRowHelp(latinNames, SETTINGS_HELP.preferLatinNames);
  attachRowHelp(skipFiles, SETTINGS_HELP.skipFilesOnForm);
  attachRowHelp(waitUploads, SETTINGS_HELP.waitBeforeUploads);
  attachRowHelp(holdScroll, SETTINGS_HELP.holdScrollWhileFilling);
  attachRowHelp(webComponents, SETTINGS_HELP.readWebComponents);
  attachRowHelp(dropdowns, SETTINGS_HELP.fillDropdowns);
  attachRowHelp(showPill, SETTINGS_HELP.showActivePill);
  attachRowHelp(openCard, SETTINGS_HELP.openCardWhenFilled);
  attachRowHelp(movablePill, SETTINGS_HELP.movablePill);
  attachRowHelp(keepInBrowser, SETTINGS_HELP.keepInBrowser);
  attachRowHelp(queueTurnsOn, SETTINGS_HELP.queueTurnsOn);
  attachRowHelp(keepsGroup, SETTINGS_HELP.queueKeepsGroup);
  attachRowHelp(openedFinish, SETTINGS_HELP.openedTabsFinish);
  attachRowHelp(markStale, SETTINGS_HELP.markStalePostings);
  attachRowHelp(carriesOn, SETTINGS_HELP.queueCarriesOn);
  attachHelp($('queue-settings-heading'), CONCEPT_HELP.sessions);

  // One line under the heading; how the drag, the snapping and the keys work, what
  // the frame stands for and that it is desktop-only, behind its `?`. Two
  // paragraphs of operating instructions above the frame pushed it off the screen.
  $('panels-hint').textContent = SETTINGS_HELP.modalLayout.short ?? '';
  attachHelp($('panels-heading'), SETTINGS_HELP.modalLayout);

  await initModalLayout(settings.modalLayout);
}

/* ---------------- Review-modal size & position ---------------- */

/**
 * A scale model of the user's own viewport, dragged and resized directly.
 *
 * The modal is a floating card over someone else's page, and where it sits is a
 * matter of taste and of screen — there is no correct default. Picking it by
 * trial and error on a live posting means re-running the fill for every nudge, so
 * the choice is made here instead, against a stand-in page.
 *
 * The frame is the user's own screen to scale — not this window: `modelledViewport`
 * takes the display minus the OS bars and minus the browser chrome measured from
 * this very tab, so someone running with a bookmarks bar gets the shorter, wider
 * frame they actually have. Every drag then maps 1:1 onto real CSS pixels and the
 * readout can state them plainly. "Preview at full size" renders the *actual*
 * `FillerModal` over this page — the model is for placing, the preview is for
 * believing.
 */
async function initModalLayout(initial: ModalLayout): Promise<void> {
  const frame = $('sim');
  const card = $('sim-card');
  const grip = $('sim-grip');
  const readout = $('sim-readout-text');
  const limitsSr = $('sim-readout-sr');
  const sizeChip = $('sim-size');
  const guides = {
    top: frame.querySelector<HTMLElement>('.sim-guide.top')!,
    right: frame.querySelector<HTMLElement>('.sim-guide.right')!,
    bottom: frame.querySelector<HTMLElement>('.sim-guide.bottom')!,
    left: frame.querySelector<HTMLElement>('.sim-guide.left')!,
  };

  /**
   * The layout the user chose. Deliberately NOT the layout being displayed: the
   * frame clamps for painting only, and a viewport-driven repaint must never write
   * back — `modal.ts` follows the same rule for the same reason. This panel used to
   * assign the clamped value here, so opening the options window short enough for
   * one repaint permanently shrank a card configured on a big screen.
   */
  let layout = initial;
  let scale = 1;
  let preview: FillerModal | undefined;
  let saveTimer: number | undefined;
  let screenSample: ScreenSample | undefined;

  /**
   * The screen being modelled. Read fresh every time — toggling the bookmarks bar
   * changes the chrome and only fires `resize` — but through `sampleScreen`, which
   * holds the reading still while the window itself is being resized. Otherwise the
   * frame changes shape as the user drags the window edge, which is precisely the
   * one thing this frame is supposed to be telling the truth about.
   */
  const viewport = () => {
    const metrics: ScreenMetrics = {
      availWidth: window.screen?.availWidth ?? window.innerWidth,
      availHeight: window.screen?.availHeight ?? window.innerHeight,
      outerWidth: window.outerWidth,
      outerHeight: window.outerHeight,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      framed: window.top !== window.self,
    };
    screenSample = sampleScreen(screenSample, metrics);
    return modelledViewport(screenSample);
  };

  /**
   * Every limit chip, built once and only ever shown or hidden — they are
   * rewritten on every `pointermove`, and rebuilding the block each time would
   * throw away and re-create six elements per frame. They flow now rather than
   * holding six reserved cells; `.sim-limits` reserves the one row's height that
   * keeps the buttons below from moving. See options.css.
   */
  const chips = new Map(ALL_LIMITS.map(({ key, label, tone }) => {
    const el = document.createElement('span');
    el.className = `chip ${tone} is-off`;
    el.textContent = label;
    return [key, el] as const;
  }));
  $('sim-limits').replaceChildren(...chips.values());

  /** The frame stands in for that screen, so it has to have its shape. */
  const measure = () => {
    const width = frame.clientWidth;
    if (!width) return false; // hidden tab panel: nothing to scale against yet
    const vp = viewport();
    const height = `${Math.round(width * (vp.height / vp.width))}px`;
    if (frame.style.height !== height) frame.style.height = height;
    scale = width / vp.width;
    return true;
  };

  /**
   * `from` says which of the two views the change came from. The preview is not
   * re-placed from its own drag: it is already where the pointer put it, and
   * writing back mid-gesture only fights it.
   */
  const paint = (from: 'frame' | 'preview' = 'frame') => {
    if (!scale) return;
    const vp = viewport();
    // Clamped for display only — see `layout` above.
    const shown = clampLayout(layout, vp.width, vp.height);
    card.style.width = `${shown.width * scale}px`;
    card.style.height = `${shown.height * scale}px`;
    card.style.right = `${shown.right * scale}px`;
    card.style.bottom = `${shown.bottom * scale}px`;

    // Which edges have run out of room, on the card and on the screen it is stuck
    // against. Without this a drag that hit a wall looks like one that stopped.
    const limits = layoutLimits(shown, vp.width, vp.height);
    setLimitAttrs(card, limits);
    for (const [side, state] of Object.entries(limits)) {
      guides[side as keyof typeof limits].classList.toggle('on', state === 'screen');
    }
    sizeChip.textContent = `${shown.width} × ${shown.height}`;

    const on = activeLimits(limits);
    for (const [key, el] of chips) el.classList.toggle('is-off', !on.has(key));
    readout.textContent =
      `${shown.width} × ${shown.height} px · ${shown.right} from the right`
      + ` · ${shown.bottom} from the bottom · ${describeScreen(vp)}`;
    // A hidden chip is not announced, and toggling one is not a text change, so the
    // live region carries the words itself. Status is never colour alone.
    limitsSr.textContent = describeLimits(limits).map((l) => l.label).join(', ');
    if (from === 'frame') preview?.place(shown);
  };

  // Debounced: a drag is a stream of pointermoves, and each one would otherwise
  // be a storage write that every open tab hears about.
  const save = () => {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(async () => {
      const s = await getSettings();
      await saveSettings({ ...s, modalLayout: layout });
      setStatus($('settings-status'), 'Saved', 'ok');
    }, 250);
  };

  /**
   * Commit a layout the user actually asked for. This is the only place a clamp is
   * allowed to stick: a drag is a decision, a repaint is not.
   */
  const commit = (next: ModalLayout, from: 'frame' | 'preview' = 'frame') => {
    const vp = viewport();
    layout = clampLayout(next, vp.width, vp.height);
    paint(from);
  };

  /** One pointer gesture, snapped on the way so "flush" is aimable rather than lucky. */
  const drag = (el: HTMLElement, mode: DragMode) => {
    el.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const vp0 = viewport();
      // From what is on screen, not from what is stored: if the stored card is
      // bigger than this screen it is being *shown* clamped, and a drag that
      // started from the stored numbers would jump on the first pixel of movement.
      const start = { x: e.clientX, y: e.clientY, ...clampLayout(layout, vp0.width, vp0.height) };
      el.setPointerCapture(e.pointerId);
      frame.classList.add('is-dragging');

      const onMove = (ev: PointerEvent) => {
        const vp = viewport();
        const dx = (ev.clientX - start.x) / scale;
        const dy = (ev.clientY - start.y) / scale;
        commit(snapLayout(nudgeLayout(start, mode, dx, dy), vp.width, vp.height, mode));
      };
      const onUp = (ev: PointerEvent) => {
        el.releasePointerCapture(ev.pointerId);
        el.removeEventListener('pointermove', onMove);
        frame.classList.remove('is-dragging');
        save();
      };

      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp, { once: true });
      el.addEventListener('pointercancel', onUp, { once: true });
    });
  };

  /**
   * The same gestures from the keyboard. The card was `role="application"` with no
   * keyboard path at all; now each handle *is* the mode, so arrows need no modifier
   * to mean different things — Shift only changes the step. No snapping here: the
   * reason to reach for the keys is to place a pixel exactly.
   */
  const keys = (el: HTMLElement, mode: DragMode) => {
    const deltas: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
    };
    el.addEventListener('keydown', (e: KeyboardEvent) => {
      const d = deltas[e.key];
      if (!d) return;
      e.preventDefault();   // the panel would otherwise scroll under the card
      e.stopPropagation();  // a handle's arrows must not also move the card
      const step = e.shiftKey ? 10 : 1;
      commit(nudgeLayout(layout, mode, d[0] * step, d[1] * step));
      save();
    });
  };

  const handles: [HTMLElement, DragMode][] = [
    [card, 'move'],
    [grip, 'resize'],
    [$('sim-edge-x'), 'resize-x'],
    [$('sim-edge-y'), 'resize-y'],
  ];
  for (const [el, mode] of handles) {
    drag(el, mode);
    keys(el, mode);
  }

  /**
   * The preview is the same control, at 1:1 — so it binds both ways. The frame
   * already drives it (`paint` re-renders it on every nudge); these two callbacks
   * are the return leg: dragging the real card moves the model and saves, and its
   * close button closes it here rather than doing nothing, which is what a dead
   * `onClose` amounted to. Without the return leg the two disagree the moment the
   * preview is touched, and the preview is the one the user believes.
   */
  const previewButton = $<HTMLButtonElement>('sim-preview');
  const closePreview = () => {
    preview?.destroy();
    preview = undefined;
    previewButton.textContent = 'Preview at full size';
    previewButton.setAttribute('aria-pressed', 'false');
  };

  previewButton.addEventListener('click', () => {
    if (preview) return closePreview();
    preview = new FillerModal({
      ...PREVIEW_CALLBACKS,
      onClose: closePreview,
      // Live while it moves, saved when it lands — the same split the modal makes
      // between reporting and persisting.
      onLayoutPreview: (l) => commit(l, 'preview'),
      onLayoutChange: (l) => { commit(l, 'preview'); save(); },
    });
    const vp = viewport();
    preview.render(previewData(clampLayout(layout, vp.width, vp.height)));
    previewButton.textContent = 'Close preview';
    previewButton.setAttribute('aria-pressed', 'true');
  });

  $('sim-reset').addEventListener('click', () => {
    layout = DEFAULT_MODAL_LAYOUT;
    paint();
    save();
  });

  // The Settings panel is `hidden` until its tab is selected, and a hidden
  // element has no width to scale against — measuring at boot yields a frame one
  // pixel tall. A ResizeObserver covers every way it can gain a size (tab click,
  // a `#settings` deep link, the window changing) without having to enumerate
  // them; the window listener is still needed because `scale` also depends on
  // the viewport, which can change while the frame's own width does not.
  new ResizeObserver(() => { if (measure()) paint(); }).observe(frame);
  window.addEventListener('resize', () => { if (measure()) paint(); });
  measure();
  paint();
}

/**
 * Name the screen being modelled, with the arithmetic showing. A user who has just
 * turned their bookmarks bar on should be able to see where the missing pixels
 * went rather than wonder why the frame changed shape.
 */
function describeScreen(vp: ModelledViewport): string {
  if (vp.source === 'reference') {
    return `on a modelled ${vp.width} × ${vp.height} desktop screen`;
  }
  const chrome = vp.chromeMeasured
    ? `${vp.chromeHeight}px of browser chrome`
    : `about ${vp.chromeHeight}px of browser chrome, estimated`;
  return `on your ${vp.width + vp.chromeWidth} × ${vp.height + vp.chromeHeight} screen,`
    + ` ${vp.width} × ${vp.height} visible (${chrome})`;
}

/** The preview modal is a mannequin: its buttons must not do anything real. */
const PREVIEW_CALLBACKS: ModalCallbacks = {
  onRerun: () => {}, onNext: () => {}, onToggle: () => {}, onClose: () => {},
};

function previewData(layout: ModalLayout): ModalData {
  return {
    siteName: 'Example Careers',
    // A sample report, so the header shows its status dot and the rows have
    // something to say: the preview is meant to answer "does this size work", and
    // an empty report would hide the chrome most likely to be clipped by a bad one.
    matches: [
      {
        id: 'p1', question: 'Full name', kind: 'text', field: 'fullName', fieldLabel: 'Full name',
        source: 'heuristic', confidence: 'high', filled: true, required: false, valueToFill: 'Ada Lovelace',
      },
      {
        id: 'p2', question: 'Where are you based?', kind: 'text',
        source: 'none', confidence: 'none', filled: false, required: false,
      },
    ],
    on: true,
    layout,
  };
}

/* ---------------- URL import ---------------- */

/** The links the last "Add to queue" added — what the line's Undo takes out. */
let lastAdded: string[] = [];
/**
 * What the last add did to Add to: the target it replaced, when that add began a
 * new batch and Add to moved onto it. Undo puts it back. `false`: it moved nothing.
 */
let lastAddedTarget: { prev: number | undefined } | false = false;
/** Add to's latest write from its own `change`; an add waits for it to land. */
let addTargetWrite: Promise<void> = Promise.resolve();

/**
 * How long the "Added N links" line and its Undo stay. Longer than the status
 * line's 3s — there is a decision to make — and the clock stops while the pointer
 * is on the line or focus is in it, so the Undo never goes from under the hand
 * reaching for it.
 */
const ADD_RESULT_MS = 10_000;

/**
 * A result line with an Undo — "Added 10 links", "Removed 42 postings": shown for
 * `ADD_RESULT_MS`, with the clock stopped while the pointer is on the line or focus
 * is in it, and started again in full once both have left. `onExpire` runs when
 * the clock runs out: the action then stands.
 */
function holdableResult(el: HTMLElement, onExpire: () => void): { arm(): void; stop(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const arm = () => {
    stop();
    timer = setTimeout(onExpire, ADD_RESULT_MS);
  };
  const release = () => {
    if (el.hidden || el.matches(':hover') || el.contains(document.activeElement)) return;
    arm();
  };
  el.addEventListener('pointerenter', stop);
  el.addEventListener('focusin', stop);
  el.addEventListener('pointerleave', release);
  el.addEventListener('focusout', () => setTimeout(release));
  return { arm, stop };
}

let addResultClock: { arm(): void; stop(): void } | undefined;

/**
 * One press: pick the links out of the paste and queue the new ones, then say
 * how many on the line beside the button, with an Undo, for `ADD_RESULT_MS`.
 * Nothing found, or nothing new, is said on the status line instead — there is
 * nothing to undo.
 */
async function addFromPaste(): Promise<void> {
  const textarea = $<HTMLTextAreaElement>('urls-paste');
  const found = extractUrls(textarea.value);
  if (found.length === 0) {
    setStatus($('extract-status'), 'No links found in that text', 'err');
    return;
  }
  // Into the batch Add to shows: a new one (its id is now), or the one picked there.
  // The screen, not storage — what the user sees is what they are pressing Add on —
  // after the select's own write has landed, so the two cannot interleave.
  await addTargetWrite;
  const shownTarget = $<HTMLSelectElement>('add-target').value;
  const picked = shownTarget === 'new' ? undefined : Number(shownTarget);
  const [current, { addTarget: stored }] = await Promise.all([getJobUrls(), getQueueChoices()]);
  // Resolved as storage is: a batch that finished meanwhile is a new batch.
  const target: AddTarget = resolveAddTarget(picked, current);
  // Storage follows the screen, so the next press and the other browser agree.
  if (typeof target === 'number' && target !== stored) await setAddTarget(target);
  const now = Date.now();
  const batch = batchForAdd(target, now);
  let added: string[] = [];
  let ids: number[] = [];
  await mutateJobUrls((list) => {
    const res = addUrls(list, found, now, batch);
    added = res.addedUrls;
    ids = batchSummaries(res.list).map((b) => b.id);
    return res.list;
  });
  // A new batch began: the next adds join it, until a queue starts (`startSession`).
  lastAddedTarget = false;
  if (target === 'new' && added.length > 0) {
    lastAddedTarget = { prev: picked };
    await setAddTarget(batch);
  }
  const into = target === 'new' ? NEW_BATCH_TEXT : batchName(batch, ids);
  const text = addedText(added.length, found.length - added.length, into);
  textarea.value = '';
  hideAddResult();
  shownCount = PAGE_SIZE;
  await renderQueue();
  if (added.length === 0) {
    setStatus($('extract-status'), text.title, 'ok');
    return;
  }
  lastAdded = added;
  $('add-result-text').textContent = text.detail ? `${text.title}. ${text.detail}` : text.title;
  $('add-result').hidden = false;
  addResultClock?.arm();
}

/**
 * Take the last add back out: a tombstone per link, as any removal is, so the
 * other browser removes them too if a sync ran in between — and pasting the same
 * links again adds them again (`addUrls` revives a tombstone).
 */
async function undoAdd(): Promise<void> {
  const urls = lastAdded;
  const moved = lastAddedTarget;
  lastAdded = [];
  lastAddedTarget = false;
  hideAddResult();
  if (urls.length === 0) return;
  await mutateJobUrls((list) => deleteUrls(list, urls));
  // The batch that add began is empty again: Add to goes back where it was.
  if (moved) await setAddTarget(moved.prev);
  await renderQueue();
  setStatus($('extract-status'), `Took ${urls.length === 1 ? 'that link' : `those ${urls.length} links`} back out`, 'ok');
}

/** Take down the result line; its Undo and its clock go with it. */
function hideAddResult(): void {
  addResultClock?.stop();
  $('add-result').hidden = true;
  $('add-result-text').textContent = '';
}

/* ---------------- Queue ---------------- */

/**
 * The Postings view's filter — Clean up's five, the same shape and the same matching
 * (`cleanupMatches`), drawn by the same code (`FilterPanel`).
 */
let postingsFilter: CleanupFilter = { ...EMPTY_CLEANUP };
/** Where the stale line falls (`staleBefore`), read once per `renderQueue`. 0: no line. */
let staleLine = 0;
/** The batches as the last `renderQueue` saw them, newest first. */
let batchList: BatchSummary[] = [];
let shownCount = PAGE_SIZE;

const fmtDate = (ts?: number): string => formatDay(ts);

/** Host + a trimmed path — a full wrapped URL made every row a different height. */
function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    const tail = `${u.pathname}${u.search}`.replace(/\/$/, '');
    return tail && tail !== '/' ? `${u.host}${tail}` : u.host;
  } catch {
    return url;
  }
}

/** A batch's short name, told apart from the others in the list. */
function nameOfBatch(id: number): string {
  return batchName(id, batchList.map((b) => b.id));
}

/**
 * A posting's small line: its days, and why a stale one is apart. The row carries
 * no tag — the filters above say which view it is in.
 */
function postingInfo(entry: JobUrlEntry, day: (ts: number) => string = fmtDate): string {
  const view = jobView(entry, staleLine);
  const doneAt = entry.status === 'done' ? finishedAt(entry) : undefined;
  return postingLine({
    added: day(lastAddedAt(entry)),
    done: doneAt ? day(doneAt) : undefined,
    stale: view === 'stale',
    // A status from a newer peer, arriving by sync, is named as it came.
    other: view ? undefined : entry.status,
  });
}

/** The batch a queue is running now; undefined while idle. */
function runningBatch(): number | undefined {
  return session?.active ? session.batch : undefined;
}

/**
 * What "Open all new" opens: the waiting postings the list shows now — every
 * filter above it, the Batch picked among them (none: every batch) —
 * so a filter for one site opens that site's postings only. Never the batch a
 * queue is running: the queue opens those itself (`openAllUrls`).
 */
function openNewUrls(list: JobUrlEntry[]): string[] {
  return openAllUrls(visibleEntries(list), postingsFilter.batch, runningBatch());
}

/**
 * What "Mark all done" marks: every waiting posting the list shows — the running
 * batch's too: the queue skips a posting that is done.
 */
function markDoneUrls(list: JobUrlEntry[]): string[] {
  return visibleEntries(list).filter((e) => e.status === 'new').map((e) => e.url);
}

function postingsTargets(action: PostingsAction, list: JobUrlEntry[]): string[] {
  return action === 'open' ? openNewUrls(list) : markDoneUrls(list);
}

const POSTINGS_BUTTON: Record<PostingsAction, string> = { open: 'open-new', done: 'mark-done' };

/**
 * Open all new and Mark all done, worded as Clean up's Remove: the count in the
 * words, disabled at none. An open confirm follows the count, and goes at none.
 */
function renderPostingsActions(list: JobUrlEntry[]): void {
  const open = $<HTMLButtonElement>('open-new');
  const done = $<HTMLButtonElement>('mark-done');
  const counts: Record<PostingsAction, number> = {
    open: openNewUrls(list).length,
    done: markDoneUrls(list).length,
  };
  open.textContent = openNewText(counts.open);
  open.disabled = counts.open === 0;
  done.textContent = markDoneText(counts.done);
  done.disabled = counts.done === 0;

  if (postingsPending) {
    const n = counts[postingsPending];
    if (n === 0) closePostingsConfirm();
    else $('postings-confirm-label').textContent = postingsConfirmText(postingsPending, n, openedFinishOn);
  }
}

/** The action the open confirm asks about; undefined while it is closed. */
let postingsPending: PostingsAction | undefined;
/** `openedTabsFinish`, as last read: the Open confirm says what closing a tab does. */
let openedFinishOn = true;
/** What the last Open all new or Mark all done did — what its Undo takes back. */
let lastPostings: { action: PostingsAction; urls: string[]; since: number } | undefined;
let postingsClock: { arm(): void; stop(): void } | undefined;

/**
 * A press of Open all new or Mark all done: more than `CONFIRM_ABOVE` postings and
 * it asks first, with the count; fewer, and it acts — its Undo is the way back.
 */
async function askPostings(action: PostingsAction): Promise<void> {
  const n = postingsTargets(action, await getJobUrls()).length;
  if (n === 0) {
    setStatus($('queue-status'), 'Nothing waiting among these postings', 'err');
    return;
  }
  if (!asksFirst(n)) {
    await runPostings(action);
    return;
  }
  openedFinishOn = (await getSettings()).openedTabsFinish;
  postingsPending = action;
  $('postings-confirm-label').textContent = postingsConfirmText(action, n, openedFinishOn);
  $('postings-really').textContent = postingsConfirmButton(action);
  $('postings-confirm').hidden = false;
  $('postings-cancel').focus();
}

/** Close the confirm; `refocus` puts the focus back on the button that opened it. */
function closePostingsConfirm(refocus = false): void {
  const was = postingsPending;
  postingsPending = undefined;
  $('postings-confirm').hidden = true;
  if (refocus && was) $(POSTINGS_BUTTON[was]).focus();
}

/**
 * Do it, and say so beside the buttons with an Undo. Read again on the press: the
 * list may have moved since the draw. Opening hands the tabs to the background, with
 * no queue and no slots; closing one finishes its posting (`openedTabsFinish`).
 */
async function runPostings(action: PostingsAction): Promise<void> {
  closePostingsConfirm();
  hidePostingsResult();
  const urls = postingsTargets(action, await getJobUrls());
  if (urls.length === 0) {
    setStatus($('queue-status'), 'Nothing waiting among these postings', 'err');
    return;
  }
  let since = Date.now();
  if (action === 'open') {
    const resp = await sendBg<{ since?: number }>(MSG.OPEN_URLS, { urls });
    since = resp?.since ?? since;
  } else {
    await mutateJobUrls((list) => markDone(list, urls, since));
  }
  lastPostings = { action, urls, since };
  $('postings-result-text').textContent = postingsResultText(action, urls.length);
  $('postings-result').hidden = false;
  postingsClock?.arm();
  if (action === 'open') setTimeout(renderQueue, 600);
  else await renderQueue();
}

/**
 * The Undo: opening — the tabs it opened close without finishing anything, and a
 * posting one of them finished is New again; marking — each posting it marked is
 * New again, in its place and its batch.
 */
async function undoPostings(): Promise<void> {
  const last = lastPostings;
  hidePostingsResult();
  if (!last) return;
  let said = postingsUndoneText('done', last.urls.length);
  if (last.action === 'open') {
    const resp = await sendBg<{ closed?: number }>(MSG.UNDO_OPEN, { urls: last.urls, since: last.since });
    if (resp?.closed) said = postingsUndoneText('open', resp.closed);
  } else {
    await mutateJobUrls((list) => unfinish(list, last.urls, last.since));
  }
  setStatus($('queue-status'), said, 'ok');
  await renderQueue();
}

function hidePostingsResult(): void {
  postingsClock?.stop();
  lastPostings = undefined;
  $('postings-result').hidden = true;
  $('postings-result-text').textContent = '';
}

/** A count, drawn as the page's soft badge (`.cf-count`). */
function countBadge(n: number): HTMLElement {
  const badge = document.createElement('span');
  badge.className = 'cf-count';
  badge.textContent = String(n);
  return badge;
}

function renderStats(s: JobUrlStats): void {
  const cards: Array<[string, number, string]> = [
    ['Total', s.total, 'total'],
    [JOB_VIEW_LABELS.new, s.new, 'new'],
    [JOB_VIEW_LABELS.done, s.done, 'done'],
  ];
  if (staleLine > 0) cards.push([JOB_VIEW_LABELS.stale, s.stale, 'stale none']);
  $('url-stats').replaceChildren(...cards.map(([k, n, cls]) => {
    const card = document.createElement('div');
    card.className = `cf-stat ${cls}`.trim();
    const num = document.createElement('div');
    num.className = 'cf-stat-n';
    num.textContent = String(n);
    const key = document.createElement('div');
    key.className = 'cf-stat-k';
    key.textContent = k;
    card.append(num, key);
    return card;
  }));
}

/** What the Batch lists are drawn against: the running batch and the stale line. */
function batchContext(): BatchStateContext {
  return { running: session?.active ? session.batch : undefined, staleLine };
}

/** A select's option, or a labelled group of them. */
type SelectItem = [string, string] | { group: string; options: Array<[string, string]> };

/** Replace a select's options only when they changed (an open list stays open). */
function fillSelectOnce(select: HTMLSelectElement, items: SelectItem[]): void {
  const shape = JSON.stringify(items);
  if (select.dataset.shape === shape) return;
  select.dataset.shape = shape;
  const option = ([value, label]: [string, string]) => {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = label;
    return opt;
  };
  select.replaceChildren(...items.map((item) => {
    if (Array.isArray(item)) return option(item);
    const group = document.createElement('optgroup');
    group.label = item.group;
    group.append(...item.options.map(option));
    return group;
  }));
}

/**
 * Add to: New batch, then every batch with a posting waiting, newest first — what
 * the next press of Add joins (`resolveAddTarget`: a batch that has finished or
 * emptied reads as New batch). Names are told apart against every batch.
 *
 * The value is put back after every rebuild: a label carries its link count, so the
 * options are rebuilt on any add, and a rebuilt select shows its first option. In
 * the select, the user's choice stands; elsewhere, the stored one.
 */
function renderAddTarget(list: JobUrlEntry[], stored: number | undefined): void {
  const select = $<HTMLSelectElement>('add-target');
  const shown = select.value;
  fillSelectOnce(select, [
    ['new', NEW_BATCH_TEXT],
    ...addableBatches(list).map((b): [string, string] => [String(b.id), batchAddText(b, nameOfBatch(b.id))]),
  ]);
  const want = document.activeElement === select ? shown : String(resolveAddTarget(stored, list));
  select.value = want;
  if (select.value !== want) select.value = 'new';
}

function visibleEntries(list: JobUrlEntry[]): JobUrlEntry[] {
  // Removed postings stay in the database as tombstones so a sync cannot
  // resurrect them (see jobUrls.deleteUrl); they are never shown. Newest first:
  // the links just added are the ones being looked for. Sorted here, not in
  // storage — sync re-sorts the stored list by URL.
  return cleanupMatches(list, postingsFilter, staleLine);
}

/** The Queue view's draw in flight, and whether a call came in during it. */
let queueDraw: Promise<void> | undefined;
let queueAgain = false;

/**
 * Redraw the Queue view — one draw at a time. Every storage change calls this, and
 * a draw reads storage, then waits on the background, then paints: run side by side,
 * one that read before a write could paint after one that read after it, putting a
 * stale Add to back on screen. A call during a draw runs one more draw after it, so
 * what is painted last was read after the last change, and every caller's promise
 * settles after a draw that began after its call.
 */
function renderQueue(): Promise<void> {
  queueAgain = true;
  queueDraw ??= (async () => {
    try {
      while (queueAgain) {
        queueAgain = false;
        try {
          await drawQueue();
        } catch (err) {
          console.error('Queue view: draw failed', err);
        }
      }
    } finally {
      queueDraw = undefined;
    }
  })();
  return queueDraw;
}

async function drawQueue(): Promise<void> {
  const [list, settings, choices] = await Promise.all([getJobUrls(), getSettings(), getQueueChoices()]);
  staleLine = staleBefore(settings, choices.runBatch ?? 0);
  cleanupSyncOn = settings.syncEnabled;
  batchList = batchSummaries(list);
  renderStats(jobUrlStats(list, staleLine));
  // The session first: the Batch lists put the batch it is running first.
  await renderSession(list);
  renderFilterPanel(POSTINGS_PANEL, list);
  $<HTMLButtonElement>('url-reset').disabled = !filterIsSet(postingsFilter);
  renderPostingsActions(list);
  renderAddTarget(list, choices.addTarget);

  renderCleanup(list);
  const shown = visibleEntries(list);
  const page = shown.slice(0, shownCount);
  const ul = $('urls-list');
  $('url-summary').textContent = postingsSummary(shown.length, filterIsSet(postingsFilter));

  if (page.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    // Which of the two it is turns on whether anything is *there*, not on how
    // long the stored list is: removed postings stay as tombstones, so after
    // removing them all the raw list is still full and this read "Nothing matches this
    // filter." to someone who had not set one.
    empty.textContent = visibleUrls(list).length === 0
      ? 'No postings yet — paste some links under “Add to the queue”.'
      : 'Nothing matches these filters.';
    ul.replaceChildren(empty);
  } else {
    ul.replaceChildren(...page.map(urlRow));
  }

  const more = $<HTMLButtonElement>('show-more');
  more.hidden = shown.length <= shownCount;
  more.textContent = `Show more (${shown.length - page.length} left)`;
}

function urlRow(entry: JobUrlEntry): HTMLElement {
  const li = document.createElement('li');

  const meta = document.createElement('div');
  meta.className = 'meta';
  const a = document.createElement('a');
  a.href = entry.url;
  a.target = '_blank';
  a.rel = 'noreferrer';
  a.textContent = shortUrl(entry.url);
  a.title = entry.url;

  const sub = document.createElement('div');
  sub.className = 'sub';
  const info = document.createElement('small');
  info.textContent = postingInfo(entry, (ts) => relativeDay(ts));
  info.title = entry.history.map((h) => `${h.status} @ ${new Date(h.at).toLocaleString()}`).join('\n');

  sub.append(info);
  meta.append(a, sub);

  const actions = document.createElement('div');
  actions.className = 'row-actions';
  actions.append(inlineActions(entry), rowMenu(entry));

  li.append(meta, actions);
  return li;
}

async function setEntryStatus(url: string, status: JobUrlStatus): Promise<void> {
  await mutateJobUrls((all) => applyStatus(all, url, status));
  await renderQueue();
}

/** Desktop: status select + Remove, side by side. CSS hides this under 640px. */
function inlineActions(entry: JobUrlEntry): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'inline-actions row-actions';

  const status = document.createElement('select');
  status.setAttribute('aria-label', `Status for ${shortUrl(entry.url)}`);
  for (const s of ALL_JOB_STATUSES) {
    const opt = document.createElement('option');
    opt.value = s;
    opt.textContent = JOB_STATUS_LABELS[s];
    if (s === entry.status) opt.selected = true;
    status.appendChild(opt);
  }
  status.addEventListener('change', () => setEntryStatus(entry.url, status.value as JobUrlStatus));

  // Quiet, like every one-item Remove: it has an Undo, and a column of red boxes
  // down the list shouted over the postings.
  const remove = document.createElement('button');
  remove.className = 'btn-ghost btn-danger';
  remove.textContent = 'Remove';
  remove.addEventListener('click', () => removeWithUndo(entry));

  wrap.append(status, remove);
  return wrap;
}

/** Narrow: one 44px ⋮ button holding the same actions. CSS hides it above 640px. */
function rowMenu(entry: JobUrlEntry): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'rowmenu';

  const toggle = document.createElement('button');
  toggle.textContent = '⋮';
  toggle.setAttribute('aria-label', `Actions for ${shortUrl(entry.url)}`);
  toggle.setAttribute('aria-expanded', 'false');

  const menu = document.createElement('div');
  menu.className = 'rowmenu-list';
  menu.hidden = true;

  for (const s of ALL_JOB_STATUSES) {
    const b = document.createElement('button');
    b.textContent = s === entry.status ? `✓ ${JOB_STATUS_LABELS[s]}` : `Mark ${JOB_STATUS_LABELS[s].toLowerCase()}`;
    b.addEventListener('click', () => setEntryStatus(entry.url, s));
    menu.append(b);
  }
  const remove = document.createElement('button');
  remove.className = 'btn-ghost btn-danger';
  remove.textContent = 'Remove';
  remove.addEventListener('click', () => removeWithUndo(entry));
  menu.append(remove);

  toggle.addEventListener('click', (e) => {
    e.stopPropagation();
    closeAllMenus(menu);
    menu.hidden = !menu.hidden;
    toggle.setAttribute('aria-expanded', String(!menu.hidden));
  });

  wrap.append(toggle, menu);
  return wrap;
}

function closeAllMenus(except?: HTMLElement): void {
  document.querySelectorAll<HTMLElement>('.rowmenu-list').forEach((m) => {
    if (m !== except) m.hidden = true;
  });
  document.querySelectorAll('.rowmenu > button').forEach((b) => b.setAttribute('aria-expanded', 'false'));
}

/* ---------------- Undo ---------------- */

let undoTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Remove is a single tap on a row that is easy to mis-hit on a phone, and the
 * entry carries a status history that cannot be reconstructed — so it gets a
 * grace period rather than a confirmation dialog in the way of every delete.
 *
 * The removal is a tombstone, not a splice, so that a sync from the other device
 * cannot resurrect it. Undo is then simply the previous status logged again as a
 * later event, which is also how the other device will read it.
 */
async function removeWithUndo(entry: JobUrlEntry): Promise<void> {
  await mutateJobUrls((all) => deleteUrls(all, [entry.url]));
  await renderQueue();

  showToast(`Removed ${shortUrl(entry.url)}`, 'Undo', async () => {
    await mutateJobUrls((all) => restoreUrls(all, [{ url: entry.url, status: entry.status }]));
    await renderQueue();
  });
}

function showToast(label: string, action: string, onAction: () => void): void {
  const toast = $('toast');
  const button = $<HTMLButtonElement>('toast-action');
  $('toast-label').textContent = label;
  button.textContent = action;
  toast.hidden = false;

  const clone = button.cloneNode(true) as HTMLButtonElement;
  button.replaceWith(clone);
  clone.addEventListener('click', () => {
    toast.hidden = true;
    clearTimeout(undoTimer);
    onAction();
  });

  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => { toast.hidden = true; }, 6000);
}

/* ---------------- Clean up ---------------- */

/**
 * The rows the preview draws at first, and how many more each Show more adds.
 * Remove takes every ticked match, drawn or not — the summary and the button
 * count them all.
 */
const CLEANUP_PAGE = 100;
/** How many rows are drawn now. */
let cleanupShown = CLEANUP_PAGE;
/**
 * The filter `cleanupShown` belongs to: a filter change starts again at the first
 * page, while a redraw from a storage write keeps the user's place.
 */
let cleanupShownFor = '';

/** The filter, in module state: the list redraws on every storage change. */
let cleanupFilter: CleanupFilter = { ...EMPTY_CLEANUP };

/** Postings' filters: a change starts the list again at its first page. */
const POSTINGS_PANEL: FilterPanel = {
  prefix: 'url',
  get: () => postingsFilter,
  put: (filter) => { postingsFilter = filter; },
  redraw: () => {
    shownCount = PAGE_SIZE;
    void renderQueue();
  },
};

/** Clean up's filters: redrawn from the latest list, no read. */
const CLEANUP_PANEL: FilterPanel = {
  prefix: 'cleanup',
  get: () => cleanupFilter,
  put: (filter) => { cleanupFilter = filter; },
  redraw: () => renderCleanup(),
};
/** Rows the user unticked, by URL — kept through filter changes and redraws. */
const cleanupKept = new Set<string>();
/** What the last Remove took, as it was — what its Undo puts back. */
let lastRemoved: RemovedPosting[] = [];
let cleanupClock: { arm(): void; stop(): void } | undefined;
/** The latest list seen, so a tick or a filter change redraws without a read. */
let cleanupList: JobUrlEntry[] = [];
/** Sync on: the confirm says the other browser loses them too. Read by `renderQueue`. */
let cleanupSyncOn = false;

/** The postings the filter takes — everything that matches, ticked or not. */
function cleanupHits(list: JobUrlEntry[]): JobUrlEntry[] {
  return cleanupMatches(list, cleanupFilter, staleLine);
}

/** What Remove takes now: every match the user has not unticked. */
function cleanupTargets(list: JobUrlEntry[]): JobUrlEntry[] {
  return cleanupHits(list).filter((e) => !cleanupKept.has(e.url));
}

/**
 * One of the two filter panels over the job list — Postings' and Clean up's. Both
 * are the same markup under their own id prefix (`url-status`, `cleanup-status`…)
 * and are drawn and wired by the same functions, so they cannot drift apart.
 */
interface FilterPanel {
  /** The prefix of the panel's ids. */
  prefix: 'url' | 'cleanup';
  get(): CleanupFilter;
  /** Store a filter without drawing — for a render that corrects what it found. */
  put(filter: CleanupFilter): void;
  /** Draw the view after a filter change. */
  redraw(): void;
}

/** Store a filter change and draw it. */
function setFilter(panel: FilterPanel, patch: Partial<CleanupFilter>): void {
  panel.put({ ...panel.get(), ...patch });
  panel.redraw();
}

/** One of a panel's controls, by its key: `panelEl(p, 'match')` is `#url-match`. */
function panelEl<T extends HTMLElement = HTMLElement>(panel: FilterPanel, key: string): T {
  return $<T>(`${panel.prefix}-${key}`);
}

/** Anything narrowing the list — what Clear filters clears. */
function filterIsSet(filter: CleanupFilter): boolean {
  return Object.entries(filter)
    .some(([k, v]) => v !== undefined && v !== EMPTY_CLEANUP[k as keyof CleanupFilter]);
}

/** Every filter back to none, its boxes emptied. */
function clearFilterPanel(panel: FilterPanel): void {
  panel.put({ ...EMPTY_CLEANUP });
  for (const key of ['match', 'keep', 'from', 'to']) panelEl<HTMLInputElement>(panel, key).value = '';
}

/** Draw a panel's filters from the latest list. */
function renderFilterPanel(panel: FilterPanel, list: JobUrlEntry[]): void {
  renderStatusChips(panel, list);
  renderSiteChips(panelEl(panel, 'sites'), panelEl<HTMLInputElement>(panel, 'match'), list,
    (match) => setFilter(panel, { match }));
  renderBatchSelect(panel, list);
  renderAddedRange(panel, list);
}

/**
 * Status chips counted against the other filters — "New 12" is how many of the
 * postings the words, age and batch pick out are waiting — so a chip that would
 * leave the list empty says so before it is pressed. Stale only while there is a
 * stale line to draw it with.
 */
function renderStatusChips(panel: FilterPanel, list: JobUrlEntry[]): void {
  const pool = cleanupMatches(list, { ...panel.get(), view: 'any' }, staleLine);
  const counts: Record<JobView | 'any', number> = { any: pool.length, new: 0, done: 0, stale: 0 };
  for (const e of pool) {
    const view = jobView(e, staleLine);
    if (view) counts[view]++;
  }
  const views: Array<JobView | 'any'> = ['any', 'new', 'done'];
  if (staleLine > 0) views.push('stale');
  // A Stale filter with no stale line left (the setting turned off) falls back to
  // Any rather than showing an empty list with no chip pressed.
  if (!views.includes(panel.get().view)) panel.put({ ...panel.get(), view: 'any' });
  const current = panel.get().view;
  panelEl(panel, 'status').replaceChildren(...views.map((key) => {
    const b = document.createElement('button');
    b.className = 'filter';
    b.type = 'button';
    b.dataset.view = key;
    b.setAttribute('aria-pressed', String(current === key));
    b.append(`${key === 'any' ? 'Any' : JOB_VIEW_LABELS[key]} `, countBadge(counts[key]));
    b.addEventListener('click', () => setFilter(panel, { view: key }));
    return b;
  }));
}

/**
 * The sites with the most postings, one press each to put the site into (or take
 * it out of) a "Link has" box — the box stays the one source of truth, so what a
 * chip did is written there for the user to read and edit. Clean up's and the
 * Postings view's alike; `onPick` gets the box's new value.
 */
function renderSiteChips(
  box: HTMLElement,
  input: HTMLInputElement,
  list: JobUrlEntry[],
  onPick: (value: string) => void,
): void {
  const terms = parseTerms(input.value);
  const sites = topSites(list);
  box.hidden = sites.length < 2;
  box.replaceChildren(...sites.map(({ host, count }) => {
    const on = terms.includes(foldText(host));
    const b = document.createElement('button');
    b.className = 'filter';
    b.type = 'button';
    b.dataset.site = host;
    b.setAttribute('aria-pressed', String(on));
    b.append(`${host} `, countBadge(count));
    b.addEventListener('click', () => {
      const parts = input.value.split(/[,\n]/).map((t) => t.trim()).filter(Boolean);
      const next = on ? parts.filter((t) => foldText(t) !== foldText(host)) : [...parts, host];
      input.value = next.join(', ');
      onPick(input.value);
    });
    return b;
  }));
}

/**
 * The batches — the queue's own, the ones Start and Add to name — newest first,
 * each with its state in words. Rebuilt only when the batches themselves change: a
 * storage write from a queue tab must not shut a list the user has open. A batch
 * picked that has gone falls back to every batch.
 */
function renderBatchSelect(panel: FilterPanel, list: JobUrlEntry[]): void {
  const batches = batchSummaries(list);
  const picked = panel.get().batch;
  if (picked !== undefined && !batches.some((b) => b.id === picked)) {
    panel.put({ ...panel.get(), batch: undefined });
  }
  const select = panelEl<HTMLSelectElement>(panel, 'batch');
  const ids = batches.map((b) => b.id);
  // The ones with postings waiting, the running one first, then the finished.
  const ctx = batchContext();
  const item = (b: BatchSummary): [string, string] =>
    [String(b.id), batchOptionText(b, batchName(b.id, ids), batchState(b, ctx))];
  const open = batches.filter((b) => !batchIsOver(batchState(b, ctx)))
    .sort((a, b) => Number(b.id === ctx.running) - Number(a.id === ctx.running));
  const over = batches.filter((b) => batchIsOver(batchState(b, ctx)));
  const groups: SelectItem[] = [];
  if (open.length > 0) groups.push({ group: 'Waiting', options: open.map(item) });
  if (over.length > 0) groups.push({ group: FINISHED_BATCHES_TEXT, options: over.map(item) });
  fillSelectOnce(select, [['', 'Any batch'], ...groups]);
  const batch = panel.get().batch;
  select.value = batch === undefined ? '' : String(batch);
}

function cleanupRow(entry: JobUrlEntry): HTMLElement {
  const li = document.createElement('li');
  li.dataset.url = entry.url;
  const tick = document.createElement('input');
  tick.type = 'checkbox';
  tick.className = 'cleanup-tick';
  tick.checked = !cleanupKept.has(entry.url);
  tick.setAttribute('aria-label', `Remove ${shortUrl(entry.url)}`);
  tick.addEventListener('change', () => {
    if (tick.checked) cleanupKept.delete(entry.url);
    else cleanupKept.add(entry.url);
    li.classList.toggle('kept', !tick.checked);
    renderCleanupBar(cleanupHits(cleanupList));
  });
  li.classList.toggle('kept', !tick.checked);
  // A whole tap's worth of target round a 20px box.
  const tickBox = document.createElement('label');
  tickBox.className = 'cleanup-tickbox';
  tickBox.append(tick);

  const meta = document.createElement('div');
  meta.className = 'meta';
  const a = document.createElement('a');
  a.href = entry.url;
  a.target = '_blank';
  a.rel = 'noreferrer';
  a.textContent = shortUrl(entry.url);
  a.title = entry.url;
  const sub = document.createElement('div');
  sub.className = 'sub';
  const info = document.createElement('small');
  info.textContent = postingInfo(entry, (ts) => relativeDay(ts));
  info.title = formatDayTime(lastAddedAt(entry));
  sub.append(info);
  meta.append(a, sub);

  li.append(tickBox, meta);
  return li;
}

/**
 * The date boxes reach from the first day anything was added to the last — the
 * picker opens on days that hold postings, not on an empty month.
 */
function renderAddedRange(panel: FilterPanel, list: JobUrlEntry[]): void {
  const days = visibleUrls(list).map(lastAddedAt);
  const min = days.length ? dayValue(Math.min(...days)) : '';
  const max = days.length ? dayValue(Math.max(...days)) : '';
  const from = panelEl<HTMLInputElement>(panel, 'from');
  const to = panelEl<HTMLInputElement>(panel, 'to');
  for (const input of [from, to]) {
    input.min = min;
    input.max = max;
  }

  // One press each; pressed while the boxes hold exactly its range, and a press
  // on a pressed one empties them.
  const now = Date.now();
  panelEl(panel, 'ages').replaceChildren(...CLEANUP_PRESETS.map((key) => {
    const range = presetRange(key, now);
    const on = from.value === range.from && to.value === range.to;
    const b = document.createElement('button');
    b.className = 'filter';
    b.type = 'button';
    b.dataset.preset = key;
    b.setAttribute('aria-pressed', String(on));
    b.textContent = CLEANUP_PRESET_LABELS[key];
    b.addEventListener('click', () => {
      from.value = on ? '' : range.from;
      to.value = on ? '' : range.to;
      readAddedRange(panel);
    });
    return b;
  }));

  const { addedFrom, addedBefore } = panel.get();
  const words = addedRangeText(addedFrom, addedBefore, now);
  const line = panelEl(panel, 'range-text');
  line.textContent = words;
  line.hidden = !words;
}

/** The two date boxes into the filter: "from" is its day's start, "to" takes all of its day. */
function readAddedRange(panel: FilterPanel): void {
  setFilter(panel, {
    addedFrom: dayStart(panelEl<HTMLInputElement>(panel, 'from').value),
    addedBefore: dayStart(panelEl<HTMLInputElement>(panel, 'to').value, true),
  });
}

/**
 * Wire a panel's controls: a `?` on each filter's name, its panel opening under
 * that filter's control — the last thing in its field, so the next filter moves
 * down rather than apart — then the boxes and the list.
 */
function initFilterPanel(panel: FilterPanel, help: Record<CleanupFilterKey, HelpEntry>): void {
  for (const key of Object.keys(help) as CleanupFilterKey[]) {
    const name = panelEl(panel, `${key}-label`);
    attachHelp(name, help[key], (p) => name.closest('.field')!.append(p));
  }
  for (const key of ['match', 'keep'] as const) {
    const input = panelEl<HTMLInputElement>(panel, key);
    input.addEventListener('input', () => setFilter(panel, { [key]: input.value }));
  }
  panelEl(panel, 'from').addEventListener('input', () => readAddedRange(panel));
  panelEl(panel, 'to').addEventListener('input', () => readAddedRange(panel));
  const batch = panelEl<HTMLSelectElement>(panel, 'batch');
  batch.addEventListener('change', () => setFilter(panel, { batch: batch.value ? Number(batch.value) : undefined }));
}

/** The count, the tick controls and the button: what one press would do. */
function renderCleanupBar(hits: JobUrlEntry[]): void {
  const ticked = hits.filter((e) => !cleanupKept.has(e.url)).length;
  $('cleanup-summary').textContent = cleanupSummary(hits.length, ticked);
  const remove = $<HTMLButtonElement>('cleanup-remove');
  remove.textContent = ticked ? `Remove ${ticked} posting${ticked === 1 ? '' : 's'}` : 'Remove';
  remove.disabled = ticked === 0;
  $<HTMLButtonElement>('cleanup-tick-all').disabled = ticked === hits.length;
  $<HTMLButtonElement>('cleanup-untick-all').disabled = ticked === 0;
  $<HTMLButtonElement>('cleanup-reset').disabled = !filterIsSet(cleanupFilter) && cleanupKept.size === 0;

  // An open confirm always names what Remove would take now.
  const confirmBox = $('cleanup-confirm');
  if (!confirmBox.hidden) {
    if (ticked === 0) confirmBox.hidden = true;
    else $('cleanup-confirm-label').textContent = cleanupConfirmText(ticked);
  }
}

function cleanupConfirmText(n: number): string {
  const shared = cleanupSyncOn ? ' Sync is on, so the other browser removes them too at the next sync.' : '';
  return `Remove ${n} posting${n === 1 ? '' : 's'} from the queue?${shared}`;
}

/** Remove asks first, with the count; Cancel, Escape or the Remove below answer it. */
function askCleanupRemove(): void {
  const ticked = cleanupTargets(cleanupList).length;
  if (ticked === 0) return;
  $('cleanup-confirm-label').textContent = cleanupConfirmText(ticked);
  $('cleanup-confirm').hidden = false;
  $('cleanup-cancel').focus();
}

function closeCleanupConfirm(): void {
  $('cleanup-confirm').hidden = true;
}

/**
 * Draw the view from the latest list (`renderQueue` hands it over on every storage
 * change, so the preview stays true while a queue runs). A row that held the focus
 * gets it back: a redraw from another tab's write must not drop the user's place.
 */
function renderCleanup(list: JobUrlEntry[] = cleanupList): void {
  cleanupList = list;
  renderFilterPanel(CLEANUP_PANEL, list);

  const hits = cleanupHits(list);
  renderCleanupBar(hits);

  const filterKey = JSON.stringify(cleanupFilter);
  if (filterKey !== cleanupShownFor) {
    cleanupShownFor = filterKey;
    cleanupShown = CLEANUP_PAGE;
  }
  const { page, left } = pageOf(hits, cleanupShown);

  const ul = $('cleanup-list');
  const focusUrl = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('#cleanup-list li')?.dataset.url;
  if (hits.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent = visibleUrls(list).length === 0
      ? 'The queue is empty — there is nothing to clean up.'
      : 'Nothing matches these filters.';
    ul.replaceChildren(empty);
  } else {
    ul.replaceChildren(...page.map(cleanupRow));
  }
  if (focusUrl) {
    ul.querySelector<HTMLInputElement>(`li[data-url="${CSS.escape(focusUrl)}"] input`)?.focus();
  }
  const more = $<HTMLButtonElement>('cleanup-more');
  more.hidden = left === 0;
  more.textContent = `Show more (${left} left)`;
}

/**
 * One press: tombstone every ticked match, in one write, and say so beside the
 * button with an Undo. Recomputed from the list as it is now, not the one drawn —
 * it is the same filter, and a posting finished a moment ago is judged as it is.
 */
async function removeCleanup(): Promise<void> {
  closeCleanupConfirm();
  let removed: RemovedPosting[] = [];
  await mutateJobUrls((list) => {
    removed = cleanupTargets(list).map((e) => ({ url: e.url, status: e.status }));
    return deleteUrls(list, removed.map((r) => r.url));
  });
  if (removed.length === 0) return;
  // The rows the user unticked stay unticked: they were kept on purpose, and the
  // same filter still picks them out.
  lastRemoved = removed;
  $('cleanup-result-text').textContent = removedText(removed.length);
  $('cleanup-result').hidden = false;
  cleanupClock?.arm();
  shownCount = PAGE_SIZE;
  await renderQueue();
}

/** Put the last removal back — each posting as it was, in its place and its batch. */
async function undoCleanup(): Promise<void> {
  const removed = lastRemoved;
  hideCleanupResult();
  if (removed.length === 0) return;
  await mutateJobUrls((list) => restoreUrls(list, removed));
  await renderQueue();
}

function hideCleanupResult(): void {
  cleanupClock?.stop();
  lastRemoved = [];
  $('cleanup-result').hidden = true;
  $('cleanup-result-text').textContent = '';
}

function initCleanup(): void {
  attachHelp($('cleanup-heading'), CONCEPT_HELP.cleanup);
  $('cleanup-section').querySelector('.hint')!.textContent = CONCEPT_HELP.cleanup.short ?? '';

  initFilterPanel(CLEANUP_PANEL, CLEANUP_HELP);

  $('cleanup-tick-all').addEventListener('click', () => {
    cleanupKept.clear();
    renderCleanup();
  });
  $('cleanup-untick-all').addEventListener('click', () => {
    for (const e of cleanupHits(cleanupList)) cleanupKept.add(e.url);
    renderCleanup();
  });
  $('cleanup-reset').addEventListener('click', () => {
    clearFilterPanel(CLEANUP_PANEL);
    cleanupKept.clear();
    renderCleanup();
  });

  $('cleanup-remove').addEventListener('click', askCleanupRemove);
  $('cleanup-cancel').addEventListener('click', () => {
    closeCleanupConfirm();
    $('cleanup-remove').focus();
  });
  $('cleanup-really').addEventListener('click', () => void removeCleanup());
  $('cleanup-more').addEventListener('click', () => {
    cleanupShown += CLEANUP_PAGE;
    renderCleanup();
  });
  $('cleanup-confirm').addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    closeCleanupConfirm();
    $('cleanup-remove').focus();
  });
  $('cleanup-undo').addEventListener('click', () => void undoCleanup());
  cleanupClock = holdableResult($('cleanup-result'), hideCleanupResult);
}

/* ---------------- Session ---------------- */

function sendBg<T>(type: string, extra: Record<string, unknown> = {}): Promise<T | undefined> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type, ...extra }, (resp) => {
      if (chrome.runtime.lastError) return resolve(undefined);
      resolve(resp as T);
    });
  });
}

let session: SessionState | undefined;
/** The batch picked in Start's list, while it is still offered; else Start's own. */
let pickedBatch: number | undefined;

/**
 * The queue's panel. Running: its batch, the tabs open and Stop queue. Idle: the
 * batches with postings waiting, the one Start offers (`nextRunBatch`, reported as
 * `session.batch`) picked unless the user picked another, and Start queue.
 */
async function renderSession(list: JobUrlEntry[]): Promise<void> {
  session = await sendBg<SessionState>(MSG.SESSION_STATE);
  const lead = $('session-lead');
  const sub = $('session-sub');
  const toggle = $<HTMLButtonElement>('session-toggle');
  const batch = $<HTMLInputElement>('batch-size');
  const pickRow = $('session-batch-row');
  const pick = $<HTMLSelectElement>('session-batch');
  const p = session?.progress;

  if (session?.active) {
    pickRow.hidden = true;
    const running = session.batchName ? `Running · ${session.batchName}` : 'Running';
    const open = p?.inFlight ?? 0;
    lead.textContent = `${running} — ${open} ${open === 1 ? 'tab' : 'tabs'} open`;
    sub.textContent = p && p.total > 0 ? `${p.done}/${p.total} done · ${p.queued} waiting` : '';
    toggle.textContent = ACTION_LABELS.stopQueue;
    toggle.setAttribute('aria-label', QUEUE_CONTROL_ARIA.stop);
    // Stop is not what the panel is for, so it is the plain button.
    toggle.className = '';
    toggle.disabled = false;
  } else {
    const waiting = batchSummaries(list).filter((b) => b.waiting > 0);
    if (pickedBatch !== undefined && !waiting.some((b) => b.id === pickedBatch)) pickedBatch = undefined;
    const chosen = pickedBatch ?? session?.batch;
    fillSelectOnce(pick, waiting.map((b): [string, string] => [String(b.id), batchPickText(b, nameOfBatch(b.id))]));
    if (chosen !== undefined && document.activeElement !== pick) pick.value = String(chosen);
    pickRow.hidden = waiting.length === 0;
    const b = waiting.find((w) => String(w.id) === pick.value);
    lead.textContent = b ? `${b.waiting} ${b.waiting === 1 ? 'posting' : 'postings'} waiting` : 'Queue is empty';
    // The batch's own tally: a batch stopped at 9/60 reads 9/60 here, and goes on from it.
    sub.textContent = b && b.done > 0 ? `${b.done}/${b.total} done` : '';
    toggle.textContent = ACTION_LABELS.startQueue;
    toggle.removeAttribute('aria-label');
    toggle.className = 'btn-primary';
    toggle.disabled = !b;
  }

  if (document.activeElement !== batch) {
    batch.value = String(session?.batchSize ?? (await getSettings()).sessionBatchSize);
  }
}

async function initSession(): Promise<void> {
  const batch = $<HTMLInputElement>('batch-size');
  const pick = $<HTMLSelectElement>('session-batch');

  // A phone cannot hold five job pages in memory, let alone on screen.
  if (matchMedia('(pointer: coarse)').matches) {
    const settings = await getSettings();
    if (settings.sessionBatchSize > 2) batch.placeholder = '2 suggested on mobile';
  }

  // Not `attachRowHelp`: these controls are not in a `.setrow`, they are fields in
  // the session card. The panels open under the two fields, inside the card —
  // not inside a `.field`, between a label and the control it names.
  const placeUnderFields = (panel: HTMLElement) => $('session-fields').after(panel);
  attachHelp($('batch-label'), SETTINGS_HELP.sessionBatchSize, placeUnderFields);
  attachHelp($('session-batch-label'), CONCEPT_HELP.batches, placeUnderFields);

  batch.addEventListener('change', async () => {
    const size = Math.min(20, Math.max(1, Number(batch.value) || 1));
    batch.value = String(size);
    const s = await getSettings();
    await saveSettings({ ...s, sessionBatchSize: size });
    // Resizing while running takes effect immediately: a bigger window tops up,
    // a smaller one simply stops refilling until it drains to the new size.
    if (session?.active) await sendBg(MSG.SESSION_START, { batchSize: size });
    await renderQueue();
  });

  pick.addEventListener('change', () => {
    pickedBatch = Number(pick.value);
    void renderQueue();
  });

  $('session-toggle').addEventListener('click', async () => {
    if (session?.active) {
      await sendBg(MSG.SESSION_STOP);
    } else {
      const chosen = Number(pick.value);
      await sendBg(MSG.SESSION_START, {
        batchSize: Number(batch.value) || undefined,
        batch: Number.isFinite(chosen) && pick.value !== '' ? chosen : undefined,
      });
      pickedBatch = undefined;
    }
    await renderQueue();
  });
}

/* ---------------- Queue actions ---------------- */

async function initUrls(): Promise<void> {
  // The section's own intro, from the catalog rather than written into the
  // markup — the hand-written version had drifted into calling our action
  // "submit", which is the site's control, not ours.
  attachHelp($('urls-heading'), CONCEPT_HELP.sessions);
  $('urls-section').querySelector('.hint')!.textContent = CONCEPT_HELP.sessions.short ?? '';

  $('add-urls').addEventListener('click', () => void addFromPaste());
  // Add to: a batch picked here sticks — every add joins it — until a queue starts.
  // The write is kept, for Add to wait on.
  $('add-target').addEventListener('change', (e) => {
    const value = (e.target as HTMLSelectElement).value;
    lastAddedTarget = false;
    addTargetWrite = setAddTarget(value === 'new' ? undefined : Number(value))
      .catch((err) => console.error('Add to: save failed', err));
  });
  // After the whole field, as Start's are: inside it the panel sat between the word
  // and the list.
  attachHelp($('add-target-label'), CONCEPT_HELP.batches,
    (panel) => $('add-target').closest('.field')!.after(panel));
  $('add-undo-inline').addEventListener('click', () => void undoAdd());
  // The clock stops while the user is on the line — hovering it, or tabbed to
  // its Undo — and starts again in full once they leave.
  addResultClock = holdableResult($('add-result'), () => {
    hideAddResult();
    lastAdded = [];
  });
  // Typing the next paste retires the last add's Undo: the line describes a press
  // that is no longer the latest thing on this box.
  $('urls-paste').addEventListener('input', () => {
    if ($('add-result').hidden) return;
    hideAddResult();
    lastAdded = [];
  });

  attachHelp($('postings-heading'), CONCEPT_HELP.postings);
  $('postings-section').querySelector('.hint')!.textContent = CONCEPT_HELP.postings.short ?? '';
  initFilterPanel(POSTINGS_PANEL, POSTINGS_HELP);
  $('url-reset').addEventListener('click', () => {
    clearFilterPanel(POSTINGS_PANEL);
    POSTINGS_PANEL.redraw();
  });

  $('show-more').addEventListener('click', () => {
    shownCount += PAGE_SIZE;
    void renderQueue();
  });

  // The waiting postings shown, each in a tab of its own without a queue; or every
  // one of them marked done. Past ten, each asks first; either has an Undo.
  $('open-new').addEventListener('click', () => void askPostings('open'));
  $('mark-done').addEventListener('click', () => void askPostings('done'));
  $('postings-really').addEventListener('click', () => {
    if (postingsPending) void runPostings(postingsPending);
  });
  $('postings-cancel').addEventListener('click', () => closePostingsConfirm(true));
  $('postings-confirm').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closePostingsConfirm(true);
  });
  $('postings-undo').addEventListener('click', () => void undoPostings());
  postingsClock = holdableResult($('postings-result'), hidePostingsResult);

  document.addEventListener('click', () => closeAllMenus());

  initCleanup();
  await renderQueue();
}

/* ---------------- Sync ---------------- */

function scopeItem(line: ScopeLine, sub?: string[]): HTMLLIElement {
  const li = document.createElement('li');
  const title = document.createElement('b');
  title.textContent = line.title;
  const detail = document.createElement('small');
  detail.textContent = line.detail;
  li.append(title, detail);
  if (sub?.length) {
    const ul = document.createElement('ul');
    ul.className = 'scope-sub';
    ul.replaceChildren(...sub.map((text) => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }));
    li.append(ul);
  }
  return li;
}

/**
 * "What syncs": the user's one view of what leaves this browser in the
 * background. Rendered from the model sync runs on — `SYNC_DOMAINS`, the synced
 * settings and the local ones — so it cannot fall behind it.
 */
function renderSyncScope(): void {
  $('sync-scope-synced').replaceChildren(...SYNC_DOMAINS.map((d) => scopeItem(
    SYNC_SCOPE_TEXT[d],
    d === 'settings' ? SYNCED_SETTINGS.map((k) => SETTINGS_HELP[k].title) : undefined,
  )));
  $('sync-scope-local').replaceChildren(
    ...Object.values(LOCAL_SCOPE_TEXT).map((line) => scopeItem(line)),
    ...DEVICE_ONLY_TEXT.map((line) => scopeItem(line)),
  );
}

/** "40 posting(s), 9 profile field(s) and 12 lesson(s)" — what one side holds. */
function describeHoldings(s: SnapshotSummary): string {
  return `${s.postings} posting(s), ${s.fields} profile field(s) and ${s.lessons} lesson(s)`;
}

/** Where a status line to show after a reload is parked for the next page load. */
const AFTER_RELOAD_KEY = 'cf-sync-note';

/**
 * Show what a sync or an import brought in. A job list change is re-rendered in
 * place; anything else — the profile, the lessons, the settings — is drawn by a
 * dozen sections that read storage once at load, so the page reloads to show it,
 * carrying its status line across. Not while an edit is unsaved: the reload would
 * throw it away (and `beforeunload` would ask first), so it says to reload
 * instead.
 */
async function showArrived(beforeState: string, statusEl: HTMLElement, note: string): Promise<void> {
  await reflectArrival((await deviceFingerprint()) !== beforeState, statusEl, note);
}

/** `showArrived`'s second half, for when the background already said what changed. */
async function reflectArrival(changed: boolean, statusEl: HTMLElement, note: string): Promise<void> {
  const unsaved = [...document.querySelectorAll<HTMLElement>('.savebar')].some((b) => !b.hidden);
  if (!changed || unsaved) {
    setStatus(statusEl, !changed
      ? note
      : `${note}. Save your edits, then reload this page to see what arrived.`, 'ok');
    await renderQueue();
    return;
  }
  try {
    sessionStorage.setItem(AFTER_RELOAD_KEY, JSON.stringify({ id: statusEl.id, note }));
  } catch {
    /* No session storage: the reload still shows the new state, just without the note. */
  }
  location.reload();
}

/** The status line a reload in `showArrived` carried across, shown once. */
function showNoteFromBeforeReload(): void {
  try {
    const raw = sessionStorage.getItem(AFTER_RELOAD_KEY);
    if (!raw) return;
    sessionStorage.removeItem(AFTER_RELOAD_KEY);
    const { id, note } = JSON.parse(raw) as { id: string; note: string };
    const el = document.getElementById(id);
    if (el) setStatus(el, note, 'ok');
  } catch {
    /* Nothing to show. */
  }
}

/**
 * Options → Sync. Two ways to move the same state: through a Google account, or
 * as a file you carry yourself. Both end in the same `mergeSnapshots`, so
 * importing a backup and syncing cannot disagree about what combining means.
 */
async function initSync(): Promise<void> {
  const toggle = $<HTMLInputElement>('sync-enabled');
  const account = $('sync-account');
  const status = $('sync-status');
  const fileStatus = $('sync-file-status');
  const importInput = $<HTMLInputElement>('sync-import-input');

  const auto = $<HTMLInputElement>('sync-auto');
  attachHelp($('sync-heading'), SETTINGS_HELP.syncEnabled);
  attachRowHelp(toggle, SETTINGS_HELP.syncEnabled);
  attachRowHelp(auto, SETTINGS_HELP.syncAutomatically);
  attachHelp($('sync-client-heading'), CONCEPT_HELP.syncClient);
  renderSyncScope();
  showNoteFromBeforeReload();

  // With the switch off nothing below can run, so the account line, its buttons
  // and the OAuth client form are not shown. What syncs and the backup file stay:
  // one says what turning it on would do, the other works without it.
  const showControls = () => {
    for (const el of document.querySelectorAll<HTMLElement>('.sync-when-on')) el.hidden = !toggle.checked;
  };
  const initial = await getSettings();
  toggle.checked = initial.syncEnabled;
  auto.checked = initial.syncAutomatically;
  showControls();
  auto.addEventListener('change', async () => {
    await saveSettings({ ...(await getSettings()), syncAutomatically: auto.checked });
    setStatus(status, auto.checked ? 'Syncs by itself' : 'Syncs only when you press Sync now', 'ok');
  });
  toggle.addEventListener('change', async () => {
    showControls();
    await saveSettings({ ...(await getSettings()), syncEnabled: toggle.checked });
    setStatus(status, `Sync ${toggle.checked ? 'on' : 'off'}`, 'ok');
    await renderSync();
  });

  /**
   * Which account, and when it last ran. Written directly rather than through
   * `setStatus`, which clears anything non-error after three seconds: this is a
   * standing label, not a transient message, and it is the one thing most likely
   * to be wrong (the second machine authorized as a different account).
   */
  function showAccount(text: string, bad = false): void {
    account.textContent = text;
    account.className = `status ${bad ? 'err' : ''}`.trim();
  }

  async function renderSync(state?: SyncState): Promise<void> {
    const s = state ?? (await sendBg<SyncState>(MSG.SYNC_STATE));
    // The refresh token decides this, not the account label. An account line can
    // be blank — the email comes from the id_token and a consent screen without
    // the `email` claim returns none — and inferring "not connected" from that
    // disabled Disconnect on the one state that most needs clearing.
    const connected = s?.connected === true;
    $<HTMLButtonElement>('sync-connect').textContent = connected ? 'Switch account' : 'Connect';
    // Disabled rather than hidden: `.btn` sets a `display`, which beats the UA
    // stylesheet's `[hidden]`, so a hidden button here is simply a visible one.
    // It also keeps the row from reflowing under the pointer on connect.
    $<HTMLButtonElement>('sync-now').disabled = !connected || !toggle.checked;
    $<HTMLButtonElement>('sync-disconnect').disabled = !connected;

    // Connect is what a missing client actually blocks, so it is disabled with
    // the account line pointing at the form below rather than failing there.
    $<HTMLButtonElement>('sync-connect').disabled = s?.configured === false;

    if (s?.configured === false) {
      showAccount('Sync needs a Google OAuth client — see “Google OAuth client” below, and its setup guide', true);
    } else if (connected) {
      const when = s.lastSyncAt ? `last synced ${formatDayTime(s.lastSyncAt)}` : 'not synced yet';
      // Google did not say which account, so the honest thing is to say so
      // rather than print "undefined" where the email goes.
      showAccount(`Syncing through ${s.account ?? 'a Google account'} — ${when}`);
    } else {
      showAccount('Not connected to a Google account');
    }
    // A refused email mismatch has its own block, with the button that answers it;
    // the status line would only say the same thing a second time.
    const mismatch = s?.emailMismatch;
    $('sync-mismatch').hidden = !mismatch;
    if (mismatch) {
      $('sync-mismatch-text').textContent =
        `Nothing was combined: this Google account holds the details of ${mismatch.remote}, `
        + `and this browser’s are ${mismatch.local}. If both are you, combine anyway — `
        + 'where the two differ, the newer change is kept. If not, switch account.';
      if (status.classList.contains('err')) setStatus(status, '');
    } else if (s?.lastError) {
      setStatus(status, s.lastError, 'err');
    }
  }

  /* --- The OAuth client, entered here rather than built in --- */

  const clientId = $<HTMLInputElement>('sync-client-id');
  const clientSecret = $<HTMLInputElement>('sync-client-secret');
  const clientStatus = $('sync-client-status');
  const redirect = $<HTMLInputElement>('sync-redirect-uri');

  // Derived from this browser's extension ID, so it differs between machines and
  // cannot be printed in the help text — each browser's has to go on the client.
  redirect.value = chrome.identity.getRedirectURL();

  // The id is prefilled from what is stored; the secret deliberately is not. It
  // is write-only here, so a screen-share does not carry it, and leaving the
  // field blank on save keeps whatever is already stored.
  const stored = await readSyncClient();
  clientId.value = stored.clientId;
  clientSecret.placeholder = stored.clientSecret ? 'Stored — type to replace' : 'GOCSPX-…';

  $('sync-client-save').addEventListener('click', async () => {
    // Emptying the id is how a credential is taken back off this machine, so the
    // secret goes with it rather than being left behind on its own.
    const wanted = clientId.value.trim();
    const secret = wanted
      ? clientSecret.value.trim() || (await readSyncClient()).clientSecret
      : '';
    const s = await sendBg<SyncState>(MSG.SYNC_SET_CLIENT, {
      clientId: wanted,
      clientSecret: secret,
    });
    if (!s || 'error' in s) {
      return setStatus(clientStatus, String((s as { error?: string })?.error), 'err');
    }
    clientSecret.value = '';
    clientId.value = s.clientId ?? '';
    clientSecret.placeholder = s.clientId ? 'Stored — type to replace' : 'GOCSPX-…';
    setStatus(
      clientStatus,
      s.clientId ? 'Saved. Press Connect to authorize a Google account.' : 'Client removed.',
      'ok',
    );
    await renderSync(s);
  });

  $('sync-redirect-copy').addEventListener('click', () => copyField(redirect, clientStatus));

  // The guide is the Help tab's last section, not a second copy here.
  $('sync-guide-open').addEventListener('click', () => {
    selectTab('help');
    revealSection('sync-guide-section');
  });

  $('sync-connect').addEventListener('click', async () => {
    setStatus(status, 'Waiting for Google…');
    const s = await sendBg<SyncState>(MSG.SYNC_CONNECT);
    if (!s || 'error' in s) return setStatus(status, String((s as { error?: string })?.error), 'err');
    // The toggle, not the account, is what makes Sync now pressable. It is on by
    // default, but a user may have switched it off — and then naming the disabled
    // button would be the last step of a walkthrough that does nothing.
    setStatus(status, toggle.checked
      ? 'Connected. Press Sync now to combine the two browsers.'
      : 'Connected. Switch “Sync this browser” on above to start syncing.', 'ok');
    await renderSync(s);
  });

  $('sync-disconnect').addEventListener('click', async () => {
    // The database stays; only the tokens go. Saying so matters — "disconnect"
    // reads like "delete" next to a list of sixty postings.
    await renderSync(await sendBg<SyncState>(MSG.SYNC_DISCONNECT));
    setStatus(status, 'Disconnected. Everything on this browser is untouched.', 'ok');
  });

  $('sync-now').addEventListener('click', () => void runSync(false));
  $('sync-combine-anyway').addEventListener('click', () => void runSync(true));

  async function runSync(combineAnyway: boolean): Promise<void> {
    setStatus(status, 'Syncing…');
    const before = await deviceFingerprint();
    syncingHere = true;
    const s = await sendBg<SyncState>(MSG.SYNC_NOW, { combineAnyway });
    // The run's own `arrivedAt` lands in storage around now; this press answers
    // for it below, so the page does not reload twice.
    setTimeout(() => { syncingHere = false; }, 1500);
    if (!s) return setStatus(status, 'No answer from the extension', 'err');
    // Same check as Connect and Save client beside it. Without it a throw from
    // outside `syncNow`'s own catch arrives as `{error}`, which carries no
    // `lastError` — so the run below reported "Synced", in green, for a sync
    // that did not happen, next to an account line that read "Not connected".
    if ('error' in s) {
      return setStatus(status, String((s as { error?: string }).error), 'err');
    }
    await renderSync(s);
    if (s.lastError) return;
    await showArrived(before, status, 'Synced');
  }

  /* --- The same state as a file --- */

  $('sync-export').addEventListener('click', async () => {
    // An anchor download from this page: it needs no `downloads` permission, and a
    // service worker has no `URL.createObjectURL` to do it with.
    const snapshot = await buildSnapshot();
    const blob = new Blob([JSON.stringify(snapshot)], { type: 'application/json' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = snapshotFilename(new Date());
    a.click();
    URL.revokeObjectURL(href);
    setStatus(fileStatus, `Exported ${describeHoldings(summarizeSnapshot(snapshot))}`, 'ok');
  });

  $('sync-import').addEventListener('click', () => importInput.click());
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    if (!file) return;
    importInput.value = '';
    try {
      const local = await buildSnapshot();
      const before = await deviceFingerprint();
      const merged = await mergeIntoLocal(parseSnapshot(await file.text()));
      const added = summarizeSnapshot(merged).postings - summarizeSnapshot(local).postings;
      await showArrived(before, fileStatus, added > 0 ? `Combined — ${added} posting(s) added` : 'Combined');
    } catch (e) {
      setStatus(fileStatus, (e as Error).message, 'err');
    }
  });

  // A sync this page did not start — after a change, or the one on opening —
  // can bring in new values too. The sections that read storage once at load
  // would then show the old ones, and saving one would re-stamp it over what
  // arrived; so the page redraws the same way a Sync now does.
  let seenArrival: number | undefined = (await chrome.storage.local.get('syncStatus'))
    .syncStatus?.arrivedAt as number | undefined;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.syncStatus) return;
    const arrived = (changes.syncStatus.newValue as { arrivedAt?: number } | undefined)?.arrivedAt;
    void renderSync();
    if (!arrived || arrived === seenArrival) return;
    seenArrival = arrived;
    if (syncingHere) return;
    void reflectArrival(true, status, 'Synced — changes from your other browser arrived');
  });

  await renderSync();
}

/** A Sync now from this page is running; it reports its own arrivals. */
let syncingHere = false;

/* ---------------- Sync badge ---------------- */

/**
 * The top bar's sync chip: whether this browser is in step with the other, on
 * every tab. Drawn from the background's sync state (`syncBadge` decides the
 * state and the words), redrawn whenever the sync's status, its tokens or the
 * settings change, and every half minute so "2 min ago" keeps counting.
 */
async function initSyncBadge(): Promise<void> {
  const badge = $<HTMLAnchorElement>('sync-badge');
  const dot = badge.querySelector<HTMLElement>('.cf-dot')!;
  const text = badge.querySelector<HTMLElement>('.sync-badge-text')!;
  let pending: Promise<void> | undefined;

  const render = async () => {
    const [state, settings] = await Promise.all([sendBg<SyncState>(MSG.SYNC_STATE), getSettings()]);
    const shown = state && !('error' in state)
      ? syncBadge({ ...state, enabled: settings.syncEnabled })
      : null;
    badge.hidden = !shown;
    if (!shown) return;
    badge.className = `chip sync-badge ${shown.tone === 'idle' ? '' : shown.tone}`.trim();
    dot.className = `cf-dot ${shown.tone}`;
    text.textContent = shown.text;
    badge.setAttribute('aria-label', `${shown.text} — open the Sync tab`);
  };
  const refresh = () => { pending ??= render().finally(() => { pending = undefined; }); };

  badge.addEventListener('click', (e) => {
    e.preventDefault();
    selectTab('sync');
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.syncStatus || changes.syncAuth || changes.settings || changes.syncClient)) {
      refresh();
    }
  });
  setInterval(refresh, 30_000);
  await render();
}

/* ---------------- Getting started ---------------- */

/**
 * The first-run checklist. Every step's tick is derived from storage rather
 * than remembered, so it cannot claim something is done that is not — and the
 * whole card disappears once the list is finished or dismissed.
 *
 * It lives on the Queue tab because that is where the page opens, and a new
 * user's problem is not "which tab" but "what am I supposed to do first".
 */
/** Where the checklist's dismissal is kept. Not a setting: it changes nothing the extension does. */
const START_DISMISSED_KEY = 'gettingStartedDismissed';

async function renderGettingStarted(): Promise<void> {
  const section = $('start-section');
  const dismissed = (await chrome.storage.local.get(START_DISMISSED_KEY))[START_DISMISSED_KEY];
  if (dismissed) { section.hidden = true; return; }

  const [profile, cv, urls] = await Promise.all([getProfile(), getCv(), getJobUrls()]);

  // `at` is the section the step is actually about and `focus` the control it
  // wants pressed or typed into: the tab alone is not an answer, and for the two
  // queue steps it is not even a change — the checklist is already on that tab.
  // `focus` is a selector rather than an id because the profile inputs are built
  // from the field list and only carry `data-field`.
  const steps: Array<{
    label: string; done: boolean; tab?: TabName; at?: string; focus?: string;
  }> = [
    {
      label: 'Add your details',
      done: Object.values(profile.values).some((v) => v?.trim()),
      tab: 'profile',
      at: 'profile-section',
      focus: '#profile-form [data-field]',
    },
    { label: 'Upload your CV', done: !!cv, tab: 'profile', at: 'cv-section', focus: '#cv-input' },
    {
      label: 'Paste some job links',
      done: urls.length > 0,
      tab: 'queue',
      at: 'import-section',
      focus: '#urls-paste',
    },
    {
      label: 'Add an answer for a question you get asked a lot',
      done: (profile.customFields ?? []).length > 0,
      tab: 'profile',
      at: 'custom-section',
      focus: '#custom-add',
    },
    {
      // Named for what the tick actually means. Nothing here requires a
      // session: a posting is marked done from its row, and a sync can arrive
      // carrying finished ones — so a step reading "Start a session" ticked
      // itself with the session panel never touched. There is no persistent "a session was
      // started" record to test instead, so the label is what moves. The Go
      // button still points at the session panel: starting one is the way to do
      // this that the extension is built around.
      label: 'Open some postings from the queue',
      done: urls.some((u) => u.status !== 'new'),
      tab: 'queue',
      at: 'session-panel',
      focus: '#session-toggle',
    },
  ];

  // Nothing left to guide: stop taking up the top of the page.
  section.hidden = steps.every((s) => s.done);
  if (section.hidden) return;

  $('start-steps').replaceChildren(...steps.map((step) => {
    const li = document.createElement('li');
    li.className = `startstep${step.done ? ' done' : ''}`;

    const mark = document.createElement('span');
    mark.className = 'startstep-mark';
    mark.textContent = step.done ? '✓' : '';
    // The tick is a state, not decoration, and the class carrying it is invisible
    // to a screen reader.
    mark.setAttribute('aria-label', step.done ? 'done' : 'to do');

    const label = document.createElement('span');
    label.className = 'startstep-label';
    label.textContent = step.label;

    li.append(mark, label);
    if (step.tab && !step.done) {
      const go = document.createElement('button');
      go.className = 'btn-ghost startstep-go';
      go.textContent = 'Go →';
      go.addEventListener('click', () => {
        selectTab(step.tab!);
        // selectTab unhides the panel synchronously, so the section can be
        // measured immediately.
        if (step.at) revealSection(step.at, step.focus);
      });
      li.append(go);
    }
    return li;
  }));
}

function initGettingStarted(): void {
  $('start-dismiss').addEventListener('click', async () => {
    $('start-section').hidden = true;
    await chrome.storage.local.set({ [START_DISMISSED_KEY]: true });
  });
}

/* ---------------- Boot ---------------- */

function customFieldsChanged(change: chrome.storage.StorageChange): boolean {
  const ids = (v: unknown) => JSON.stringify((v as Profile | undefined)?.customFields ?? []);
  const words = (v: unknown) => JSON.stringify((v as Profile | undefined)?.keywords ?? {});
  return ids(change.oldValue) !== ids(change.newValue) || words(change.oldValue) !== words(change.newValue);
}

/** Focus is in one of the lists of answers — a redraw now would lose what is being typed. */
function editingAnswers(): boolean {
  const active = document.activeElement;
  return !!active && ['custom-fields', 'also-list'].some((id) => $(id).contains(active));
}

async function main(): Promise<void> {
  initTabs();
  initScrollFade();
  initHelp();
  initGettingStarted();
  await Promise.all([
    initProfile(), initAlsoAsked(), initCustomFields(), initWontFill(), initCv(), initCoverLetter(),
    initSettings(), initSession(), initUrls(), initSync(), initSyncBadge(),
  ]);
  await renderGettingStarted();

  const { tab, at, focus } = parseHash();
  selectTab(tab ?? 'queue', false);

  // `&at=<section>` finishes the journey. A tab is not a destination: the URL
  // importer is the third section of the Queue tab and the config JSON is below
  // a reference and a chip row, so a link that only switched tab left the user
  // to find the thing it was sent for. Same helper the checklist's "Go →" uses,
  // and it has to run after the panels are built and shown.
  if (at) revealSection(at, focus);

  // The session runs in the background; reflect its progress without a reload.
  // The checklist ticks off the same events, so it refreshes here too — and an
  // answer remembered on a page lands in Your answers while this tab is open. Not
  // while the user is editing one of those lists: a redraw would take the box from
  // under their hands. It catches up on the next change.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' || area === 'session') {
      void renderQueue();
      void renderGettingStarted();
    }
    if (area !== 'local') return;
    const answersChanged = 'lessons' in changes || ('profile' in changes && customFieldsChanged(changes.profile));
    if (answersChanged && !editingAnswers()) void renderAnswers();
  });

  // Boot is done — every read this page makes at startup has landed, and so has
  // the capture prune, which is a read-modify-write of storage. `load` says
  // nothing about that: it fires while `main` is still awaiting. Anything that
  // writes storage underneath a booting options page has to wait for this or it
  // races the prune, and the E2E archive spec is exactly that shape.
  document.body.dataset.ready = '1';

  // Opening Options is when someone looks at their data, so pull the other
  // browser's changes now — if "Sync automatically" is on and the last sync is
  // over a minute old (the background decides). What arrives comes back through
  // `syncStatus`, which the Sync tab and the badge already watch.
  void sendBg(MSG.SYNC_AUTO);
}

main().catch((e) => console.error('[chromium-filler] options failed', e));
