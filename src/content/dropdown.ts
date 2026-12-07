/**
 * Filling a dropdown the site drew — a typeahead or a list button (`widgets.ts`).
 *
 * There is no value to set: the site keeps its own state, and only a press on one of
 * its options changes it. So a dropdown is worked the way a hand works it: open it
 * (type into the typeahead, or press the button), wait for its options, pick the one
 * the value means by the rules a `<select>` is held to (`choiceFor` — a country by
 * any of its names, a dial code by its country), press it, and check the widget now
 * shows it.
 *
 * It fails closed. No single option, or a widget that does not show the pick
 * afterwards: what was typed is cleared, the list closed, and the row says the box
 * would not take the value — never a box that looks filled and is not.
 */

import { choiceFor, setNativeValue, type Choice, type FillHint } from './fill';
import { isExtensionUi } from './extensionUi';
import { countryNames, countryOf, isosForDial, pageLocales } from '../shared/countries';
import { shownText, widgetValue } from '../shared/widgets';
import { isRendered } from '../shared/visible';

/** The options a drawn list offers, by their role or the class a library gives them. */
export const OPTION_SELECTOR = '[role="option"], .pac-item, .select2-results__option, .vs__dropdown-option, '
  + '.choices__item--choice, [class*="-option"]:not([class*="-options"])';

/** How long a list may take to appear. */
export const DROPDOWN_WAIT_MS = 2_500;
const POLL_MS = 40;
/** How long the widget may take to show the pick. */
const VERIFY_MS = 600;

export interface DropdownOptions {
  visible?: (el: HTMLElement) => boolean;
  waitMs?: number;
}

/** How it went: filled; no list ever opened; a list, and no one option in it. */
export type DropdownOutcome = 'filled' | 'no-list' | 'no-choice';

const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}+/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function waitFor<T>(read: () => T | undefined, ms: number): Promise<T | undefined> {
  const end = Date.now() + ms;
  for (;;) {
    const got = read();
    if (got !== undefined) return got;
    if (Date.now() >= end) return undefined;
    await sleep(POLL_MS);
  }
}

/** The list a dropdown says it controls — in its own root first. */
function listOf(el: HTMLElement): Element | null {
  const ids = `${el.getAttribute('aria-controls') ?? ''} ${el.getAttribute('aria-owns') ?? ''}`.split(/\s+/).filter(Boolean);
  const root = el.getRootNode() as Document | ShadowRoot;
  for (const id of ids) {
    const list = root.getElementById?.(id) ?? el.ownerDocument.getElementById(id);
    if (list) return list;
  }
  return null;
}

/** Whether `option` sits in the list this dropdown says it controls. */
export function controlsOption(el: HTMLElement, option: Element): boolean {
  return !!listOf(el)?.contains(option);
}

/** Whether an element is one of a drawn list's options. */
export function isOptionElement(el: Element | null | undefined): el is HTMLElement {
  return !!el && el instanceof HTMLElement && !!el.closest(OPTION_SELECTOR) && !isExtensionUi(el);
}

/** The options on show for this dropdown: its own list's, else ones that appeared since `before`. */
function optionsShown(el: HTMLElement, visible: (e: HTMLElement) => boolean, before: Set<Element>): HTMLElement[] {
  const list = listOf(el);
  const found = Array.from((list ?? el.ownerDocument).querySelectorAll<HTMLElement>(OPTION_SELECTOR))
    .filter((o) => visible(o) && (list || !before.has(o)) && !isExtensionUi(o) && o.getAttribute('aria-disabled') !== 'true');
  // An option's own parts may carry an option-like class: the outermost is the option.
  return found.filter((o) => !found.some((p) => p !== o && p.contains(o)));
}

function pointer(type: string): Event {
  const init = { bubbles: true, cancelable: true, composed: true, button: 0 };
  return typeof PointerEvent === 'function'
    ? new PointerEvent(type, { ...init, pointerType: 'mouse', isPrimary: true })
    : new MouseEvent(type, init);
}

/** A press as a hand makes it: libraries listen on any one of these. */
function press(target: HTMLElement): void {
  target.dispatchEvent(pointer('pointerdown'));
  target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true, button: 0 }));
  target.dispatchEvent(pointer('pointerup'));
  target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, composed: true, button: 0 }));
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, button: 0 }));
}

function key(el: HTMLElement, name: string): void {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, composed: true }));
  el.dispatchEvent(new KeyboardEvent('keyup', { key: name, bubbles: true, cancelable: true, composed: true }));
}

function type(el: HTMLInputElement, text: string): void {
  setNativeValue(el, text);
  el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
  el.dispatchEvent(new KeyboardEvent('keyup', { key: text.slice(-1) || 'Unidentified', bubbles: true, composed: true }));
}

/** Clear what we typed and close the list: the box as it was. */
function close(el: HTMLElement): void {
  if (el instanceof HTMLInputElement && el.value) {
    setNativeValue(el, '');
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'deleteContentBackward' }));
  }
  key(el, 'Escape');
}

/**
 * What to type into a typeahead for a value, most likely first. A dial-code list
 * is searched by its country's name (the page's language first), then by the code.
 */
export function searchTerms(value: string, hint: FillHint = {}): string[] {
  const langs = hint.langs ?? pageLocales();
  const out: string[] = [];
  if (hint.field === 'phoneCountryCode') {
    const isos = isosForDial(value);
    const mine = hint.country ? countryOf(hint.country, langs) : undefined;
    const iso = isos.length === 1 ? isos[0] : mine && isos.includes(mine) ? mine : undefined;
    if (iso) {
      const [english, ...local] = countryNames(iso, langs);
      out.push(...local, ...(english ? [english] : []));
    }
    out.push(value.trim(), value.replace(/\D+/g, ''));
  } else {
    out.push(value.trim());
    if (hint.field === 'country') {
      const iso = countryOf(value, langs);
      if (iso) out.push(...countryNames(iso, langs));
    }
  }
  return [...new Set(out.filter(Boolean))];
}

/** Whether the widget now shows the choice pressed. */
function shows(el: HTMLElement, text: string): boolean {
  const now = fold(widgetValue(el));
  const want = fold(text);
  return !!now && (now === want || now.includes(want) || want.includes(now));
}

/**
 * Fill a typeahead or a list button with `value`. Resolves once it is done — filled
 * and showing it, or put back as it was.
 */
export async function fillDropdown(
  el: HTMLElement, value: string, hint: FillHint = {}, opts: DropdownOptions = {},
): Promise<DropdownOutcome> {
  const visible = opts.visible ?? isRendered;
  const waitMs = opts.waitMs ?? DROPDOWN_WAIT_MS;
  const typeahead = el instanceof HTMLInputElement;
  const terms = typeahead ? searchTerms(value, hint) : [''];
  let sawList = false;
  el.focus({ preventScroll: true });
  try {
    for (const term of terms) {
      const before = new Set(Array.from(el.ownerDocument.querySelectorAll(OPTION_SELECTOR)));
      if (typeahead) type(el, term);
      else press(el);
      const options = await waitFor(() => {
        const shown = optionsShown(el, visible, before);
        return shown.length ? shown : undefined;
      }, waitMs);
      if (!options) {
        if (sawList) {
          close(el);
          continue;
        }
        // No list at all: a typeahead that is a text box after all takes the value as
        // it is, as it always did; a button that opened nothing takes nothing.
        if (typeahead) {
          type(el, value);
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return 'filled';
        }
        key(el, 'Escape');
        return 'no-list';
      }
      sawList = true;
      const choices: (Choice & { el: HTMLElement })[] = options.map((o) => ({
        el: o, text: shownText(o), value: o.getAttribute('data-value') ?? '',
      }));
      const pick = choiceFor(choices, value, hint);
      if (!pick) {
        close(el);
        if (!typeahead) return 'no-choice';
        continue;
      }
      press(pick.el);
      const done = await waitFor(() => (shows(el, pick.text) ? true : undefined), VERIFY_MS);
      if (done) return 'filled';
      close(el);
      return 'no-choice';
    }
    return sawList ? 'no-choice' : 'no-list';
  } finally {
    el.blur();
  }
}
