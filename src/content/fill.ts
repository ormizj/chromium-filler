/**
 * Writes values into form controls in a way frameworks (React/Vue) detect, and
 * attaches the CV file to a file input. Also provides on-page highlighting.
 */

import { deepActiveElement } from './deepDom';
import type { FieldId, MatchConfidence } from '../shared/types';
import { dialCodeOf, isPhoneField, isPhonePart, samePhonePart } from '../shared/phoneParts';
import { currentPalette } from '../ui/palette';
import { tagElement, retintTag, clearTags, untagElement } from './fieldTags';

/** Set `value` via the native setter so React's value tracker sees the change. */
function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = Object.getPrototypeOf(el);
  const desc = Object.getOwnPropertyDescriptor(proto, 'value');
  if (desc?.set) desc.set.call(el, value);
  else el.value = value;
}

function dispatch(el: Element, ...types: string[]): void {
  for (const t of types) el.dispatchEvent(new Event(t, { bubbles: true }));
}

/** The shortest value worth matching on a fragment of an option's text. */
const MIN_PARTIAL = 3;

/**
 * Exact value, then exact text, then an *unambiguous* partial. The partial
 * rules are deliberately strict: a plain `includes` on a short value picks
 * whatever comes first alphabetically ("US" selects Australia on a country
 * list), and a wrong selection is worse than none — the report can flag an
 * unfilled field, but it cannot know the filled one is wrong.
 */
function findOption(options: HTMLOptionElement[], wanted: string): HTMLOptionElement | undefined {
  if (!wanted) return undefined;
  const text = (o: HTMLOptionElement) => o.text.trim().toLowerCase();

  const byValue = options.find((o) => o.value.toLowerCase() === wanted);
  if (byValue) return byValue;

  const byText = options.find((o) => text(o) === wanted);
  if (byText) return byText;

  const prefixed = options.filter((o) => text(o).startsWith(wanted));
  if (prefixed.length === 1) return prefixed[0];
  if (prefixed.length > 1) return undefined; // ambiguous — don't guess

  if (wanted.length < MIN_PARTIAL) return undefined;
  const contained = options.filter((o) => text(o).includes(wanted));
  return contained.length === 1 ? contained[0] : undefined;
}

/**
 * What a value is for, when that changes how it goes in. Only the parts of a phone
 * number read an option differently, and only a phone number may be shortened to its
 * digits to fit a box.
 */
export interface FillHint {
  field?: FieldId;
  /** The profile's country — the tie-break between two lists entries sharing a dial code. */
  country?: string;
}

const lower = (s: string) => s.trim().toLowerCase();

/**
 * The option carrying a dial code: as the whole code in its words ("Israel (+972)" —
 * never "+1" read as the start of "+1242") or as its bare value ("972"). Two options
 * with one code — the US and Canada are both +1 — are told apart by the profile's
 * country, or not at all.
 */
function dialCodeOption(options: HTMLOptionElement[], value: string, country?: string): HTMLOptionElement | undefined {
  const code = value.replace(/\D+/g, '');
  if (!code) return undefined;
  const carries = (o: HTMLOptionElement) =>
    dialCodeOf(o.text) === code || dialCodeOf(o.value) === code || o.value.trim() === code;
  const matches = options.filter(carries);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1 && country) {
    const c = lower(country);
    const mine = matches.filter((o) => lower(o.text).includes(c));
    if (mine.length === 1) return mine[0];
  }
  return undefined;
}

/**
 * The option filling `value` would select. Exported for the other direction too:
 * learning asks which profile value would have produced the option the user chose,
 * and must answer with exactly the rule the fill uses.
 */
export function optionFor(el: HTMLSelectElement, value: string, hint: FillHint = {}): HTMLOptionElement | undefined {
  const options = Array.from(el.options);
  if (hint.field === 'phoneCountryCode') return dialCodeOption(options, value, hint.country);
  const plain = findOption(options, lower(value));
  if (plain || !hint.field || !isPhonePart(hint.field)) return plain;
  // A prefix list may write "54" for the user's "054": the same digits, one exactly.
  const same = options.filter((o) => samePhonePart(o.value, value) || samePhonePart(o.text, value));
  return same.length === 1 ? same[0] : undefined;
}

function fillSelect(el: HTMLSelectElement, value: string, hint: FillHint): boolean {
  const match = optionFor(el, value, hint);
  if (!match) return false;
  el.value = match.value;
  dispatch(el, 'input', 'change');
  return true;
}

/**
 * The value as it fits a box's `maxlength` — or nothing. The native setter ignores the
 * limit, so without this a whole phone number went into a three-character area-code
 * box. A phone number may lose its punctuation to fit; nothing else is cut.
 */
function fitting(el: HTMLInputElement | HTMLTextAreaElement, value: string, hint: FillHint): string | undefined {
  const max = el.maxLength;
  if (!(max > 0) || value.length <= max) return value;
  if (!isPhoneField(hint.field)) return undefined;
  const digits = value.replace(/\D+/g, '');
  return digits && digits.length <= max ? digits : undefined;
}

/**
 * Whether `value` would go into `el` — the option it would select, or the value as it
 * fits the box's limit — without writing anything. The same rules `fillTextField`
 * writes by, for a caller deciding whether to write at all.
 */
export function fits(el: HTMLElement, value: string, hint: FillHint = {}): boolean {
  if (el instanceof HTMLSelectElement) return !!optionFor(el, value, hint);
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return fitting(el, value, hint) !== undefined;
  return true;
}

/** The focus is in another box on the page — one the user is typing or choosing in. */
function userIsElsewhere(el: HTMLElement): boolean {
  // Through shadow roots: a box inside a web component, or the field menu's own search.
  const active = deepActiveElement(el.ownerDocument) as HTMLElement | null;
  if (!active || active === el) return false;
  return active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement
    || active instanceof HTMLSelectElement || active.isContentEditable;
}

/** Fill a text input / textarea / select / contenteditable. Returns success. */
export function fillTextField(el: HTMLElement, value: string, hint: FillHint = {}): boolean {
  if (el instanceof HTMLSelectElement) return fillSelect(el, value, hint);

  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const v = fitting(el, value, hint);
    if (v === undefined) return false;
    // A site's own validation listens for focus and blur, so the box is visited — but
    // never while the user is in another one: that would take the focus out from under
    // them (a fill a moment after they moved on, or after "Something else…" handed a
    // box back), and blur their box mid-answer, committing it half-typed.
    const visit = !userIsElsewhere(el);
    if (visit) el.focus();
    setNativeValue(el, v);
    dispatch(el, 'input', 'change');
    if (visit) el.blur();
    return true;
  }

  if ((el as HTMLElement).isContentEditable) {
    el.textContent = value;
    dispatch(el, 'input');
    return true;
  }

  return false;
}

/** A radio's own words — its labels, else its value. */
export function radioText(r: HTMLInputElement): string {
  const own = r.labels?.length ? Array.from(r.labels).map((l) => l.textContent ?? '').join(' ') : '';
  return (own || r.value).replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * The radio in a group whose label (or value) is the wanted answer — with the
 * same strictness `findOption` holds a `<select>` to: exact first, then a single
 * unambiguous prefix or phrase, and nothing at all when two options could be meant.
 * Exported, like `optionFor`, so learning reads a choice back by the same rule.
 */
export function radioFor(group: HTMLInputElement[], value: string): HTMLInputElement | undefined {
  const wanted = value.trim().toLowerCase();
  if (!wanted) return undefined;
  const exact = group.filter((r) => radioText(r) === wanted || r.value.toLowerCase() === wanted);
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;
  const prefixed = group.filter((r) => radioText(r).startsWith(wanted));
  if (prefixed.length) return prefixed.length === 1 ? prefixed[0] : undefined;
  if (wanted.length < MIN_PARTIAL) return undefined;
  const contained = group.filter((r) => radioText(r).includes(wanted));
  return contained.length === 1 ? contained[0] : undefined;
}

export function fillRadioGroup(group: HTMLInputElement[], value: string): boolean {
  const pick = radioFor(group, value);
  if (!pick) return false;
  pick.click();
  // `click()` on a radio checks it and fires `input`/`change` the way a user's press
  // does; a framework that ignores both still sees `checked` set.
  if (!pick.checked) {
    pick.checked = true;
    dispatch(pick, 'input', 'change');
  }
  return pick.checked;
}

const YES = /^(yes|y|true|1|on|checked|agree|i agree)$/i;
const NO = /^(no|n|false|0|off|unchecked)$/i;

/** Tick or untick a lone checkbox from a yes/no answer. Anything else is left alone. */
export function fillCheckbox(box: HTMLInputElement, value: string): boolean {
  const v = value.trim();
  const want = YES.test(v) ? true : NO.test(v) ? false : undefined;
  if (want === undefined) return false;
  if (box.checked !== want) box.click();
  if (box.checked !== want) {
    box.checked = want;
    dispatch(box, 'input', 'change');
  }
  return true;
}

/** The first option of a select that is a prompt rather than an answer. */
/**
 * The words a prompt starts with, once its dashes and dots are gone: "-- Select --",
 * "— Choose a country —", "Please select…", "בחר/י". A word, never a stem: "Selected
 * works" and "Chooser" are answers.
 */
const PROMPT_WORD = /^(?:(?:please|kindly)\s+)?(?:select|choose|pick)(?![a-z])|^none selected(?![a-z])|^(?:נא |יש )?(?:לבחור|בחר)/i;

/**
 * Whether an option is the select's prompt rather than an answer — only ever the
 * first: one the site disabled (it cannot be picked back), one that holds nothing
 * but punctuation ("—", "..."), or one whose words, its dashes stripped, start
 * with a prompt word.
 */
export function isPromptOption(opt: HTMLOptionElement, index: number): boolean {
  if (index !== 0) return false;
  if (opt.disabled) return true;
  const text = opt.text.trim();
  const words = text.replace(/^[\p{P}\p{S}\s]+/u, '');
  if (words === '') return true;
  return PROMPT_WORD.test(words);
}

/**
 * Whether an input already holds something — typed by the user, restored by the
 * browser, or set by the site. The engine fills empty inputs only: an answer
 * already in a box is never the extension's to replace.
 */
export function hasValue(el: HTMLElement, group?: HTMLInputElement[]): boolean {
  if (el instanceof HTMLInputElement) {
    if (el.type === 'radio') return (group ?? [el]).some((r) => r.checked);
    if (el.type === 'checkbox') return el.checked;
    if (el.type === 'file') return !!el.files?.length;
    return el.value.trim() !== '';
  }
  if (el instanceof HTMLTextAreaElement) return el.value.trim() !== '';
  if (el instanceof HTMLSelectElement) {
    const opt = el.selectedOptions[0];
    if (!opt || opt.value === '') return false;
    // A site that writes its prompt as the first option with a real value ("Please
    // select") is still asking — the selection is the browser's default, not an answer.
    return !isPromptOption(opt, el.selectedIndex);
  }
  return (el.textContent ?? '').trim() !== '';
}

/**
 * Attach a File to a file input using DataTransfer (the supported approach).
 *
 * Returns whether the file was **handed over** — judged before the site hears of it,
 * never after. Many upload widgets take the file in their `change` handler and then
 * empty the box so it can take another; reading the box afterwards called that a
 * failure, nothing recorded the attach, and the CV went in again at every re-draw and
 * every re-look. `onHanded` runs between the two, so the attach is on record before
 * any of the site's code runs.
 */
export function fillFileInput(input: HTMLInputElement, file: File, onHanded?: () => void): boolean {
  if (typeof DataTransfer === 'undefined') return false;
  try {
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    if (input.files?.length !== 1) return false;
  } catch {
    return false;
  }
  onHanded?.();
  dispatch(input, 'input', 'change');
  return true;
}

const HL_ATTR = 'data-cf-highlight';

/**
 * The on-page outline colour per outcome — high/low/none map to ok/warn/err.
 * Read from `palette.ts` (not a `var(--…)`): the highlight lands on the host
 * page's own element, outside every shadow root, so it cannot see the tokens.
 */
function highlightColor(confidence: MatchConfidence): string {
  const p = currentPalette();
  return confidence === 'high' ? p.ok : confidence === 'low' ? p.warn : p.err;
}

/**
 * Outline what was recognised, and — given a `label` — say what it was recognised
 * *as*.
 *
 * The label is optional because the two callers want different things. A fill has
 * the review modal to report it field by field, so an outline there is a pointer
 * into a report that is already open. Setting a site up has no such report on
 * screen — the panel folds to its pill the moment a recording starts — so out there
 * the name has to be on the page or it is nowhere. See `fieldTags.ts`.
 */
export function highlight(el: HTMLElement, confidence: MatchConfidence, label?: string): void {
  el.setAttribute(HL_ATTR, confidence);
  el.style.setProperty('outline', `2px solid ${highlightColor(confidence)}`, 'important');
  el.style.setProperty('outline-offset', '1px', 'important');
  // A label names the mark; no label re-colours whatever name is already on it.
  // `confirmField` takes the second path — it is reporting an outcome, not renaming
  // a field — and dropping the chip there would unname the one field just acted on.
  if (label) tagElement(el, label, confidence);
  else retintTag(el, confidence);
}

/** Take one element's mark away — a row that turned out to need nothing drawn. */
export function unhighlight(el: HTMLElement): void {
  if (!el.hasAttribute(HL_ATTR)) return;
  el.style.removeProperty('outline');
  el.style.removeProperty('outline-offset');
  el.removeAttribute(HL_ATTR);
  untagElement(el);
}

export function clearHighlights(root: ParentNode = document): void {
  root.querySelectorAll(`[${HL_ATTR}]`).forEach((node) => {
    const el = node as HTMLElement;
    el.style.removeProperty('outline');
    el.style.removeProperty('outline-offset');
    el.removeAttribute(HL_ATTR);
  });
  // One teardown, not two. The chips are part of the mark, and four call sites each
  // remembering to clear a second thing is how one of them ends up not doing it —
  // leaving labels pinned over a page nothing is marked on any more.
  clearTags();
}
