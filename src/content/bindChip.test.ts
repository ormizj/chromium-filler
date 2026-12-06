import { describe, it, expect, afterEach, vi } from 'vitest';
import type { LessonTarget } from '../shared/types';
import { BIND_TEXT } from '../shared/labels';
import { isDisplayed } from '../shared/visible';
import { BindChip, RELEASE_MS, type BindChipCallbacks } from './bindChip';
import { BIND_HOST_ID, isExtensionUi } from './extensionUi';
import { collectCandidates } from './fieldDetect';

const CHOICES = [
  { id: 'phone', label: 'Phone (international)', preview: '+1 555 123 4567', text: '+1 555 123 4567', target: { field: 'phone' } },
  { id: 'phoneLocal', label: 'Phone (local)', preview: '020 7946 0958', text: '020 7946 0958', target: { field: 'phoneLocal' } },
] satisfies Array<{ id: string; label: string; preview: string; text: string; target: LessonTarget }>;

let chip: BindChip | undefined;

function setup(over: Partial<BindChipCallbacks> = {}) {
  document.body.innerHTML = '<label for="p">Local phone</label><input id="p"><input id="other">';
  const input = document.getElementById('p') as HTMLInputElement;
  const cb: BindChipCallbacks = {
    menu: () => ({ choices: CHOICES, current: 'phoneLocal' }),
    pick: vi.fn(),
    somethingElse: vi.fn(),
    openOptions: vi.fn(),
    ...over,
  };
  chip = new BindChip();
  chip.show(input, 'Phone (local)', cb);
  const shadow = document.getElementById(BIND_HOST_ID)!.shadowRoot!;
  return { input, cb, shadow, host: document.getElementById(BIND_HOST_ID)! };
}

/** Twelve values: more than the menu lists at once. */
const MANY = Array.from({ length: 12 }, (_, i) => ({
  id: `c_${i}`, label: `Detail ${i}`, preview: `value ${i}`, text: `value ${i}`, target: { field: `c_${i}` },
}));
MANY[4] = { ...MANY[4], label: 'Notice period', preview: '1 month', text: '1 month' };
MANY[9] = { ...MANY[9], label: 'City', preview: 'London', text: 'London' };

const chipButton = (shadow: ShadowRoot) => shadow.querySelector<HTMLButtonElement>('.cf-bchip')!;
const items = (shadow: ShadowRoot) => [...shadow.querySelectorAll<HTMLButtonElement>('.cf-bmenu button')];

afterEach(() => {
  chip?.destroy();
  chip = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('BindChip', () => {
  it('names what fills the box, and opens a menu of what could — what fills it first', () => {
    const { shadow } = setup();
    expect(chipButton(shadow).textContent).toContain('Phone (local)');
    expect(shadow.querySelector('.cf-bmenu')!.hasAttribute('hidden')).toBe(true);

    chipButton(shadow).click();
    const list = items(shadow);
    expect(list.map((b) => b.querySelector('b')?.textContent ?? b.textContent)).toEqual([
      'Phone (local)', 'Phone (international)', BIND_TEXT.somethingElse,
    ]);
    expect(list.map((b) => b.getAttribute('aria-checked'))).toEqual(['true', 'false', null]);
    expect(list.at(-1)!.getAttribute('role')).toBe('menuitem');
    expect(list[1].textContent).toContain('+1 555 123 4567');
    expect(shadow.querySelector('.cf-bmenu-title')!.textContent).toBe(BIND_TEXT.menuTitle);
  });

  it('a press that brought it finishes on the box, never on the chip', () => {
    // The press is still down when the box's focus brings the chip: a tick box's click
    // must land on the box, wherever the chip is drawn in the meantime.
    window.dispatchEvent(new Event('pointerdown'));
    const { host } = setup();
    expect(host.style.pointerEvents).toBe('none');
    window.dispatchEvent(new Event('pointerup'));
    return new Promise<void>((done) => setTimeout(() => {
      expect(host.style.pointerEvents).toBe('');
      done();
    }, 0));
  });

  it('shown by a key, it can be pressed at once', () => {
    const { host } = setup();
    expect(host.style.pointerEvents).toBe('');
  });

  it('a box nothing recognised wears the unset look; a recognised one does not', () => {
    const { shadow, input } = setup();
    expect(chipButton(shadow).classList.contains('unset')).toBe(false);
    chip!.show(input, BIND_TEXT.setField, { menu: () => ({ choices: [] }), pick: vi.fn(), somethingElse: vi.fn(), openOptions: vi.fn() }, true);
    expect(chipButton(shadow).classList.contains('unset')).toBe(true);
  });

  it('a pick says what was chosen, and the chip goes', () => {
    const { shadow, cb, host } = setup();
    chipButton(shadow).click();
    items(shadow)[1].click();
    expect(cb.pick).toHaveBeenCalledWith({ field: 'phone' });
    expect(host.style.display).toBe('none');
    expect(chip!.shown).toBe(false);
  });

  it('"Something else…" is the last line: it hands the box back, and the chip goes', () => {
    const { shadow, cb } = setup();
    chipButton(shadow).click();
    items(shadow).at(-1)!.click();
    expect(cb.somethingElse).toHaveBeenCalledOnce();
    expect(cb.pick).not.toHaveBeenCalled();
    expect(chip!.shown).toBe(false);
  });

  it('with nothing to offer, it says so and points at Options', () => {
    const { shadow, cb } = setup({ menu: () => ({ choices: [] }) });
    chipButton(shadow).click();
    expect(shadow.querySelector('.cf-bmenu-empty')!.textContent).toBe(BIND_TEXT.nothingFits);
    const add = items(shadow).find((b) => b.textContent === BIND_TEXT.openOptions)!;
    add.click();
    expect(cb.openOptions).toHaveBeenCalled();
  });

  it('Escape closes the menu, then the chip', () => {
    const { shadow } = setup();
    chipButton(shadow).click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(shadow.querySelector('.cf-bmenu')!.hasAttribute('hidden')).toBe(true);
    expect(chip!.shown).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(chip!.shown).toBe(false);
  });

  it('a press anywhere else closes it; a press on its own box does not', () => {
    const { input } = setup();
    input.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    expect(chip!.shown).toBe(true);
    document.getElementById('other')!.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    expect(chip!.shown).toBe(false);
  });

  it('stays a moment after the box loses focus, so a tap on it still lands', () => {
    vi.useFakeTimers();
    setup();
    chip!.release();
    vi.advanceTimersByTime(RELEASE_MS - 1);
    expect(chip!.shown).toBe(true);
    vi.advanceTimersByTime(1);
    expect(chip!.shown).toBe(false);
  });

  it('an open menu is not released', () => {
    vi.useFakeTimers();
    const { shadow } = setup();
    chipButton(shadow).click();
    chip!.release();
    vi.advanceTimersByTime(RELEASE_MS * 2);
    expect(chip!.shown).toBe(true);
  });

  it('is ours: never a candidate, holds nothing to fill, and keeps the page\'s handlers out of it', () => {
    const { host, shadow } = setup({ menu: () => ({ choices: MANY, recent: [] }) });
    expect(isExtensionUi(host)).toBe(true);
    expect(shadow.querySelectorAll('input, select, textarea')).toHaveLength(0);
    chipButton(shadow).click();
    // Open, the one box in it is its search, in no form.
    const controls = [...shadow.querySelectorAll<HTMLInputElement>('input, select, textarea')];
    expect(controls.map((c) => [c.type, c.form])).toEqual([['search', null]]);
    expect(items(shadow).every((b) => b.type === 'button')).toBe(true);
    for (const deep of [false, true]) {
      expect(collectCandidates(document, { visible: isDisplayed, deep }).map((c) => c.el.id)).toEqual(['p', 'other']);
    }

    // Only what came from inside: closing the menu puts the focus back in the page's box,
    // and that focus is the page's own.
    const pageHeard = vi.fn((e: Event) => e.composedPath().includes(host));
    for (const t of ['click', 'input', 'keydown', 'focusin']) document.addEventListener(t, pageHeard);
    const search = shadow.querySelector<HTMLInputElement>('.cf-search')!;
    search.focus();
    search.value = 'x';
    search.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true, composed: true }));
    chipButton(shadow).click();
    for (const t of ['click', 'input', 'keydown', 'focusin']) document.removeEventListener(t, pageHeard);
    expect(pageHeard.mock.results.filter((r) => r.value).length).toBe(0);
    expect(pageHeard.mock.calls.length).toBeGreaterThan(0);
  });

  describe('a long menu', () => {
    const type = (shadow: ShadowRoot, q: string) => {
      const search = shadow.querySelector<HTMLInputElement>('.cf-search')!;
      search.value = q;
      search.dispatchEvent(new Event('input'));
      return search;
    };
    const names = (shadow: ShadowRoot) => items(shadow).map((b) => b.querySelector('b')?.textContent ?? b.textContent);
    const hint = (shadow: ShadowRoot) => shadow.querySelector<HTMLElement>('.cf-bmenu-hint')!;

    it('a few values need no search', () => {
      const { shadow } = setup();
      chipButton(shadow).click();
      expect(shadow.querySelector('.cf-search')).toBeNull();
    });

    it('leads with what fills the box and your recent picks; the rest are found by typing', () => {
      const { shadow } = setup({ menu: () => ({ choices: MANY, current: 'c_2', recent: ['c_9', 'c_4'] }) });
      chipButton(shadow).click();
      expect(names(shadow)).toEqual(['Detail 2', 'City', 'Notice period', BIND_TEXT.somethingElse]);
      expect(hint(shadow).hidden).toBe(false);
      expect(hint(shadow).textContent).toBe('9 more details — type to find one.');

      type(shadow, 'lond');
      expect(names(shadow)).toEqual(['City', BIND_TEXT.somethingElse]);
      expect(hint(shadow).hidden).toBe(true);
      type(shadow, 'zzz');
      expect(names(shadow)).toEqual([BIND_TEXT.somethingElse]);
      expect(hint(shadow).textContent).toBe('Nothing of yours matches.');
    });

    it('with no picks yet, the search is the menu', () => {
      const { shadow } = setup({ menu: () => ({ choices: MANY, recent: [] }) });
      chipButton(shadow).click();
      expect(names(shadow)).toEqual([BIND_TEXT.somethingElse]);
      expect(hint(shadow).textContent).toBe('Type to find one of your 12 details.');
    });

    it('Enter in the search picks the first match, and the focus goes back to the box', () => {
      const { shadow, cb, input } = setup({ menu: () => ({ choices: MANY, recent: [] }) });
      chipButton(shadow).click();
      const search = type(shadow, 'notice');
      search.focus();
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
      expect(cb.pick).toHaveBeenCalledWith({ field: 'c_4' });
      expect(document.activeElement).toBe(input);
      expect(chip!.shown).toBe(false);
    });

    it('the arrows walk from the search through the items', () => {
      const { shadow } = setup({ menu: () => ({ choices: MANY, current: 'c_2', recent: ['c_9'] }) });
      chipButton(shadow).click();
      const search = shadow.querySelector<HTMLInputElement>('.cf-search')!;
      search.focus();
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, composed: true }));
      expect(shadow.activeElement).toBe(items(shadow)[0]);
      items(shadow)[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, composed: true }));
      expect(shadow.activeElement).toBe(items(shadow)[1]);
      items(shadow)[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, composed: true }));
      items(shadow)[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, composed: true }));
      expect(shadow.activeElement).toBe(search);
    });

    it('Escape clears what was typed, then closes the menu and puts the focus back in the box', () => {
      const { shadow, input } = setup({ menu: () => ({ choices: MANY, recent: [] }) });
      chipButton(shadow).click();
      const search = type(shadow, 'city');
      search.focus();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(search.value).toBe('');
      expect(shadow.querySelector('.cf-bmenu')!.hasAttribute('hidden')).toBe(false);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(shadow.querySelector('.cf-bmenu')!.hasAttribute('hidden')).toBe(true);
      expect(document.activeElement).toBe(input);
      expect(chip!.shown).toBe(true);
    });

    it('with a mouse, the search takes the focus as the menu opens; on a phone it does not', () => {
      const media = (fine: boolean) => vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: fine } as MediaQueryList);
      window.matchMedia ??= (() => ({ matches: false })) as unknown as typeof window.matchMedia;
      media(true);
      const { shadow } = setup({ menu: () => ({ choices: MANY, recent: [] }) });
      chipButton(shadow).click();
      expect(shadow.activeElement).toBe(shadow.querySelector('.cf-search'));
      chipButton(shadow).click();
      media(false);
      chipButton(shadow).click();
      expect(shadow.activeElement).not.toBe(shadow.querySelector('.cf-search'));
      vi.restoreAllMocks();
    });

    it('is not released while the focus is in its search', () => {
      vi.useFakeTimers();
      const { shadow } = setup({ menu: () => ({ choices: MANY, recent: [] }) });
      chipButton(shadow).click();
      shadow.querySelector<HTMLInputElement>('.cf-search')!.focus();
      chipButton(shadow).click(); // closes the menu; the focus goes back to the box
      shadow.querySelector<HTMLButtonElement>('.cf-bchip')!.focus();
      chip!.release();
      vi.advanceTimersByTime(RELEASE_MS + 10);
      expect(chip!.shown).toBe(true);
    });
  });

  it('sits inside a site\'s dialog, so the dialog\'s own handlers count it as inside', () => {
    document.body.innerHTML = '<div role="dialog" id="d"><label for="q">Q</label><input id="q"></div>';
    chip = new BindChip();
    chip.show(document.getElementById('q')!, BIND_TEXT.setField, { menu: () => ({ choices: [] }), pick: vi.fn(), somethingElse: vi.fn(), openOptions: vi.fn() });
    expect(document.getElementById(BIND_HOST_ID)!.parentElement!.id).toBe('d');
  });
});
