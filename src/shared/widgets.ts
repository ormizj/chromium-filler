/**
 * Dropdowns a site drew itself, told apart by their markup — and what they show.
 *
 * Two shapes cover nearly all of them:
 *   - a **typeahead**: a text box that opens a list as you type — react-select,
 *     MUI Autocomplete, Select2's search, vue-select, Choices, Google Places — read as
 *     the text box it is (`isCombobox`), with the list behind it;
 *   - a **list button**: no box at all, a button that opens a list — Workday's
 *     Country, MUI Select, Headless UI's Listbox (`isListButton`, kind `listbox`).
 *
 * A widget a library draws *beside* a native `<select>` it hides is neither: the
 * select is the control (`standIn` in fieldDetect), and filling it is enough.
 */

/** Typeahead inputs known by their class or id, when they carry no ARIA. */
const COMBO_MARK = /(?:^|\s)(?:\S*select__input\S*|select2-search__field|MuiAutocomplete-input|vs__search|choices__input\S*|pac-target-input)(?:\s|$)/;

/** A text box that opens a list of choices as it is typed in. */
export function isCombobox(el: Element): boolean {
  if (!(el instanceof HTMLInputElement)) return false;
  // A native list is filled at once, by its options (`fillTextField`).
  if (el.getAttribute('list')) return false;
  const role = el.getAttribute('role');
  const auto = (el.getAttribute('aria-autocomplete') ?? '').toLowerCase();
  if (role === 'combobox' || auto === 'list' || auto === 'both') return true;
  return COMBO_MARK.test(el.className) || /^react-select-\d+-input$/.test(el.id);
}

/** What may be a list button — `isListButton` decides. */
export const LIST_BUTTON_SELECTOR = 'button[aria-haspopup="listbox" i], [role="button"][aria-haspopup="listbox" i], '
  + '[role="combobox"]:not(input):not(select):not(textarea):not([contenteditable])';

/**
 * Drawn for a native select beside it (Select2, bootstrap-select): the select is the
 * control. The first block up holding a select decides — when that select is all
 * it holds; a block holding other boxes too is a form, not one widget.
 */
function besideSelect(el: Element): boolean {
  let node: Element | null = el.parentElement;
  for (let i = 0; node && i < 4; i++, node = node.parentElement) {
    const selects = node.querySelectorAll('select');
    if (!selects.length) continue;
    return selects.length === 1 && !node.querySelector('input:not([type="hidden"]), textarea');
  }
  return false;
}

/** A button (or a `role=combobox` that is no box) opening a list to pick one from. */
export function isListButton(el: Element): boolean {
  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) return false;
  if (!el.matches(LIST_BUTTON_SELECTOR)) return false;
  // A typeahead's wrapper carries the role while its box takes the typing.
  if (el.querySelector('input:not([type="hidden"]), textarea, [contenteditable]')) return false;
  return !besideSelect(el);
}

/**
 * The words a prompt starts with, once its dashes and dots are gone: "-- Select --",
 * "— Choose a country —", "Please select…", "בחר/י". A word, never a stem: "Selected
 * works" and "Chooser" are answers.
 */
const PROMPT_WORD = /^(?:(?:please|kindly)\s+)?(?:select|choose|pick)(?![a-z])|^none selected(?![a-z])|^(?:נא |יש )?(?:לבחור|בחר)/i;

/** Whether words a list shows are its prompt rather than an answer — or nothing at all. */
export function isPromptText(text: string): boolean {
  const words = text.replace(/^[\p{P}\p{S}\s]+/u, '');
  return words === '' || PROMPT_WORD.test(words);
}

/** Text as it reads on screen: zero-width marks gone, spaces collapsed. */
export function shownText(el: Element | null | undefined): string {
  return (el?.textContent ?? '').replace(/[​-‍﻿]/g, '').replace(/\s+/g, ' ').trim();
}

/** Where a typeahead library shows the choice once made, when its box is emptied. */
const SELECTION = '[class*="singleValue"], [class*="single-value"], .select2-selection__rendered, .vs__selected, '
  + '.choices__item--selectable, .MuiChip-label';

const CONTROLS = 'input:not([type="hidden"]), select, textarea, button, [role="combobox"], [contenteditable]';

/**
 * The choice a typeahead shows beside its emptied box — react-select, vue-select… —
 * looked for in its own control only: up from the box while nothing else there is a
 * control, so another list's pick on the same form is never read as this one's.
 */
function comboSelection(el: HTMLInputElement): string {
  let node: Element | null = el.parentElement;
  for (let i = 0; node && i < 4; i++, node = node.parentElement) {
    const others = Array.from(node.querySelectorAll(CONTROLS)).some((c) => c !== el && !c.contains(el));
    if (others) break;
    const shown = node.querySelector(SELECTION);
    if (shown) return shownText(shown);
  }
  return '';
}

/**
 * What a dropdown shows now: a list button's words, a typeahead's text or the choice
 * shown beside it. A prompt is nothing.
 */
export function widgetValue(el: Element): string {
  if (el instanceof HTMLInputElement) {
    const typed = el.value.trim();
    if (typed) return typed;
    const chosen = comboSelection(el);
    return isPromptText(chosen) ? '' : chosen;
  }
  const text = shownText(el);
  const placeholder = el.getAttribute('aria-placeholder') ?? el.getAttribute('placeholder') ?? '';
  if (isPromptText(text) || (placeholder && text === placeholder.trim())) return '';
  return text;
}
