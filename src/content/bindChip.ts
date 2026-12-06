/**
 * The field chip: the explicit way to say what fills a box.
 *
 * When the user moves into a box on a form, a small chip stands where its name chip
 * sits — above the box, right-aligned (`fieldTags.positionAbove`) — saying what fills
 * it: the field's name, "Set field" for a question nothing recognised, "Not filled
 * here" for one a lesson set aside. Pressing it opens a menu of the values the user
 * keeps that this box can take (`shared/binding.ts`), the most recently chosen first,
 * and "Something else…" — none of these: a wrong fill comes out, and what the user
 * types instead is learned. The choice is the caller's to store and apply
 * (`Controller.bindInput`, `Controller.somethingElse`).
 *
 * It is the one control the extension puts on someone else's page, so it is built to
 * stay out of that page's way:
 *
 *   - **one at a time**, beside the box the user is in, and only on a form — the
 *     caller's gate. Never a ring of buttons over every input on the web.
 *   - **a shadow root** (`BIND_HOST_ID` is in `extensionUi`'s own-selector list),
 *     holding buttons and nothing else, every one `type="button"`: there is no form
 *     control in it for the engine to fill, and nothing to submit a form with.
 *   - **inside the site's dialog** when the box is in one, so a dialog that closes
 *     on an outside click, traps focus, or sits in the `<dialog>` top layer still
 *     counts the chip as inside it — and with its pointer and key events stopped at
 *     the host, so the page's own handlers never hear a press meant for it.
 *   - **a grace period after blur** (`RELEASE_MS`): on a phone the tap that reaches
 *     the chip blurs the box first, and a chip that vanished on blur could never be
 *     pressed.
 */

import type { FieldId, LessonTarget } from '../shared/types';
import type { BindChoice } from '../shared/binding';
import { BIND_TEXT } from '../shared/labels';
import { BASE_CSS } from '../ui/shadowCss';
import { BIND_HOST_ID } from './extensionUi';
import { positionAbove, suppressTag } from './fieldTags';
import { watchPageChange } from './pageChange';
import chipCss from './bindChip.css?inline';

/** How long the chip stays after its box loses focus — long enough to reach for it. */
export const RELEASE_MS = 4_000;

/** Room the menu needs below the chip before it opens upward instead. */
const MENU_MIN_ROOM = 220;
const EDGE = 8;

/** The containers a site's modal is built from — the chip joins the one its box is in. */
const MODAL_SCOPE = 'dialog, [role="dialog"], [aria-modal="true"]';

/** Events stopped at the host, so the page never hears a press or a key meant for us. */
const CONTAINED = [
  'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'touchstart', 'touchend',
  'keydown', 'keyup', 'focusout',
];

/**
 * Whether a press is down on the page right now. The chip appears on the focus a
 * press gives a box, before the press is released: a press that brought it must
 * finish on the box — a tick box's click lands where the press began, or it is no
 * click. Watched from the start, since the first press comes before the first chip.
 */
let pressing = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => { pressing = true; }, true);
  for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, () => { pressing = false; }, true);
}

export interface BindMenu {
  choices: BindChoice[];
  /** What fills the box now, for the menu's mark. */
  current?: FieldId;
}

export interface BindChipCallbacks {
  /** The chip was pressed: what may fill this box? Asked on every open — the profile moves. */
  menu(): BindMenu;
  pick(target: LessonTarget): void;
  /** None of these: the user will answer the box themselves. */
  somethingElse(): void;
  /** The empty menu's way to the profile. */
  openOptions(): void;
}

export class BindChip {
  private host?: HTMLElement;
  private chip?: HTMLButtonElement;
  private menuEl?: HTMLElement;
  private anchor?: HTMLElement;
  private cb?: BindChipCallbacks;
  private open = false;
  private stopWatch?: () => void;
  private releaseTimer?: ReturnType<typeof setTimeout>;
  private frame = 0;

  get shown(): boolean {
    return !!this.anchor;
  }

  /**
   * Stand beside this box, saying what fills it. `unset`: nothing recognised it and
   * no lesson binds it — "Set field", drawn dashed.
   */
  show(anchor: HTMLElement, label: string, cb: BindChipCallbacks, unset = false): void {
    const same = anchor === this.anchor;
    this.cancelRelease();
    if (!same) this.closeMenu();
    this.anchor = anchor;
    this.cb = cb;
    this.mount(anchor);

    const text = document.createElement('span');
    text.className = 'cf-bchip-text';
    text.textContent = label;
    const caret = document.createElement('span');
    caret.className = 'cf-bchip-caret';
    caret.setAttribute('aria-hidden', 'true');
    // Heard, not seen — and in the button's own text rather than an `aria-label`,
    // which would give it the box's label as its name and leave two controls on the
    // page answering to "Cover letter".
    const hint = document.createElement('span');
    hint.className = 'sr-only';
    hint.textContent = BIND_TEXT.chipHint;
    this.chip!.replaceChildren(text, caret, hint);
    this.chip!.classList.toggle('unset', unset);

    suppressTag(anchor);
    this.listen();
    this.place();
    if (pressing) this.letPressFinish();
  }

  /** Out of the pointer's way until the press that brought it is released. */
  private letPressFinish(): void {
    const host = this.host;
    if (!host) return;
    host.style.pointerEvents = 'none';
    const done = () => {
      window.removeEventListener('pointerup', done, true);
      window.removeEventListener('pointercancel', done, true);
      // After the release's own click has gone to the box.
      setTimeout(() => { host.style.pointerEvents = ''; }, 0);
    };
    window.addEventListener('pointerup', done, true);
    window.addEventListener('pointercancel', done, true);
  }

  /** The box lost focus: go in a moment, unless the menu is open or the chip is pressed. */
  release(): void {
    if (!this.anchor || this.open) return;
    this.cancelRelease();
    this.releaseTimer = setTimeout(() => this.hide(), RELEASE_MS);
  }

  hide(): void {
    this.cancelRelease();
    this.closeMenu();
    if (this.anchor) suppressTag(undefined);
    this.anchor = undefined;
    this.cb = undefined;
    this.unlisten();
    if (this.host) this.host.style.display = 'none';
  }

  destroy(): void {
    this.hide();
    this.host?.remove();
    this.host = undefined;
  }

  /* ---------------- Building ---------------- */

  private mount(anchor: HTMLElement): void {
    if (!this.host) this.build();
    const parent = anchor.closest(MODAL_SCOPE) ?? document.documentElement;
    if (this.host!.parentNode !== parent) parent.appendChild(this.host!);
  }

  private build(): void {
    const host = document.createElement('div');
    host.id = BIND_HOST_ID;
    host.style.setProperty('all', 'initial');
    host.style.setProperty('position', 'fixed');
    host.style.setProperty('z-index', '2147483645');
    host.style.setProperty('top', '0');
    host.style.setProperty('left', '0');
    host.style.setProperty('display', 'none');
    for (const type of CONTAINED) host.addEventListener(type, (e) => e.stopPropagation());

    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `${BASE_CSS}\n${chipCss}`;
    const wrap = document.createElement('div');
    wrap.className = 'cf-bind';

    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'cf-bchip';
    chip.setAttribute('aria-haspopup', 'menu');
    chip.setAttribute('aria-expanded', 'false');
    // A mouse press keeps the focus in the box the chip is about.
    chip.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') e.preventDefault(); });
    chip.addEventListener('click', () => (this.open ? this.closeMenu() : this.openMenu()));

    const menu = document.createElement('div');
    menu.className = 'cf-bmenu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', BIND_TEXT.menuTitle);
    menu.hidden = true;

    wrap.append(chip, menu);
    shadow.append(style, wrap);
    this.host = host;
    this.chip = chip;
    this.menuEl = menu;
  }

  /* ---------------- The menu ---------------- */

  private openMenu(): void {
    if (!this.cb || !this.menuEl) return;
    this.cancelRelease();
    const { choices, current } = this.cb.menu();
    const menu = this.menuEl;
    menu.replaceChildren();

    const title = document.createElement('p');
    title.className = 'cf-bmenu-title';
    title.textContent = BIND_TEXT.menuTitle;
    menu.append(title);

    if (!choices.length) {
      const empty = document.createElement('p');
      empty.className = 'cf-bmenu-empty';
      empty.textContent = BIND_TEXT.nothingFits;
      menu.append(empty, this.item(BIND_TEXT.openOptions, undefined, undefined, () => {
        const cb = this.cb;
        this.hide();
        cb?.openOptions();
      }));
    }
    for (const c of choices) {
      menu.append(this.item(c.label, c.preview, current === c.id, () => this.pick(c.target)));
    }
    const sep = document.createElement('div');
    sep.className = 'cf-bmenu-sep';
    sep.setAttribute('role', 'separator');
    menu.append(sep, this.item(BIND_TEXT.somethingElse, undefined, undefined, () => {
      const cb = this.cb;
      this.hide();
      cb?.somethingElse();
    }));

    menu.hidden = false;
    this.open = true;
    this.chip?.setAttribute('aria-expanded', 'true');
    this.place();
  }

  private item(label: string, preview: string | undefined, checked: boolean | undefined, onPress: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cf-btn btn-ghost cf-bitem';
    if (checked === undefined) {
      b.setAttribute('role', 'menuitem');
      b.textContent = label;
    } else {
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', String(checked));
      const name = document.createElement('b');
      name.textContent = label;
      b.append(name);
      if (preview) {
        const small = document.createElement('small');
        small.textContent = preview;
        b.append(small);
      }
    }
    b.addEventListener('click', onPress);
    return b;
  }

  private pick(target: LessonTarget): void {
    const cb = this.cb;
    this.hide();
    cb?.pick(target);
  }

  private closeMenu(): void {
    if (!this.open) return;
    this.open = false;
    if (this.menuEl) this.menuEl.hidden = true;
    this.chip?.setAttribute('aria-expanded', 'false');
    // Closed without a choice, with the box no longer focused: go in a moment.
    if (this.anchor && !this.anchor.contains(document.activeElement)) this.release();
  }

  /* ---------------- Following the box ---------------- */

  /**
   * Where the name chip would be, then — inside a transformed ancestor, which
   * re-bases `position: fixed` on itself — corrected by what was actually drawn.
   */
  private place(): void {
    const host = this.host;
    if (!host || !this.anchor) return;
    if (!this.anchor.isConnected) { this.hide(); return; }
    if (!positionAbove(this.anchor.getBoundingClientRect(), host)) return;
    const wantTop = parseFloat(host.style.top);
    const wantLeft = parseFloat(host.style.left);
    const got = host.getBoundingClientRect();
    if (Math.abs(got.left - wantLeft) > 0.5 || Math.abs(got.top - wantTop) > 0.5) {
      host.style.top = `${wantTop * 2 - got.top}px`;
      host.style.left = `${wantLeft * 2 - got.left}px`;
    }
    if (this.open) this.placeMenu(got.width ? { top: wantTop, left: wantLeft, w: got.width, h: got.height } : undefined);
  }

  /** Below the chip, or above it when the room below — the keyboard's too — is short. */
  private placeMenu(chip?: { top: number; left: number; w: number; h: number }): void {
    const menu = this.menuEl;
    if (!menu || !chip) return;
    const vh = window.visualViewport?.height ?? window.innerHeight;
    const below = vh - (chip.top + chip.h) - EDGE;
    const above = chip.top - EDGE;
    const up = below < MENU_MIN_ROOM && above > below;
    menu.classList.toggle('up', up);
    menu.style.maxHeight = `${Math.max(MENU_MIN_ROOM / 2, (up ? above : below) - EDGE)}px`;
    // Right-aligned to the chip, kept on screen at either edge.
    const w = menu.offsetWidth;
    const left = Math.min(Math.max(chip.left + chip.w - w, EDGE), window.innerWidth - w - EDGE);
    menu.style.left = `${left - chip.left}px`;
  }

  private schedule = (): void => {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.place();
    });
  };

  private onPointerDown = (e: Event): void => {
    if (!this.anchor || !this.host) return;
    const path = e.composedPath();
    if (path.includes(this.host) || path.includes(this.anchor)) return;
    this.hide();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || !this.anchor) return;
    if (this.open) {
      // Only our menu closes — a site's dialog must not hear this Escape too.
      e.stopPropagation();
      this.closeMenu();
      return;
    }
    this.hide();
  };

  private onFocusOut = (e: FocusEvent): void => {
    if (!this.anchor || !this.host) return;
    const target = e.target as Node | null;
    if (!target || !this.anchor.contains(target)) return;
    const next = e.relatedTarget as Node | null;
    if (next && (next === this.host || this.host.contains(next))) return;
    this.release();
  };

  private listen(): void {
    if (this.stopWatch) return;
    const stopPage = watchPageChange(this.schedule);
    document.addEventListener('pointerdown', this.onPointerDown, true);
    document.addEventListener('keydown', this.onKeyDown, true);
    document.addEventListener('focusout', this.onFocusOut, true);
    window.visualViewport?.addEventListener('resize', this.schedule);
    window.visualViewport?.addEventListener('scroll', this.schedule);
    this.stopWatch = () => {
      stopPage();
      document.removeEventListener('pointerdown', this.onPointerDown, true);
      document.removeEventListener('keydown', this.onKeyDown, true);
      document.removeEventListener('focusout', this.onFocusOut, true);
      window.visualViewport?.removeEventListener('resize', this.schedule);
      window.visualViewport?.removeEventListener('scroll', this.schedule);
    };
  }

  private unlisten(): void {
    this.stopWatch?.();
    this.stopWatch = undefined;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  private cancelRelease(): void {
    if (this.releaseTimer) clearTimeout(this.releaseTimer);
    this.releaseTimer = undefined;
  }
}
