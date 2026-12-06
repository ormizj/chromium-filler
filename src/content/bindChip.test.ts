import { describe, it, expect, afterEach, vi } from 'vitest';
import type { LessonTarget } from '../shared/types';
import { BIND_TEXT } from '../shared/labels';
import { isDisplayed } from '../shared/visible';
import { BindChip, RELEASE_MS, type BindChipCallbacks } from './bindChip';
import { BIND_HOST_ID, isExtensionUi } from './extensionUi';
import { collectCandidates } from './fieldDetect';

const CHOICES = [
  { id: 'phone', label: 'Phone (international)', preview: '+1 555 123 4567', target: { field: 'phone' } },
  { id: 'phoneLocal', label: 'Phone (local)', preview: '020 7946 0958', target: { field: 'phoneLocal' } },
] satisfies Array<{ id: string; label: string; preview: string; target: LessonTarget }>;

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

const chipButton = (shadow: ShadowRoot) => shadow.querySelector<HTMLButtonElement>('.cf-bchip')!;
const items = (shadow: ShadowRoot) => [...shadow.querySelectorAll<HTMLButtonElement>('.cf-bmenu button')];

afterEach(() => {
  chip?.destroy();
  chip = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('BindChip', () => {
  it('names what fills the box, and opens a menu of what could', () => {
    const { shadow } = setup();
    expect(chipButton(shadow).textContent).toContain('Phone (local)');
    expect(shadow.querySelector('.cf-bmenu')!.hasAttribute('hidden')).toBe(true);

    chipButton(shadow).click();
    const list = items(shadow);
    expect(list.map((b) => b.querySelector('b')?.textContent ?? b.textContent)).toEqual([
      'Phone (international)', 'Phone (local)', BIND_TEXT.somethingElse,
    ]);
    expect(list.map((b) => b.getAttribute('aria-checked'))).toEqual(['false', 'true', null]);
    expect(list.at(-1)!.getAttribute('role')).toBe('menuitem');
    expect(list[0].textContent).toContain('+1 555 123 4567');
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
    items(shadow)[0].click();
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

  it('is ours: never a candidate, holds no form control, and keeps the page\'s handlers out of it', () => {
    const { host, shadow } = setup();
    expect(isExtensionUi(host)).toBe(true);
    expect(shadow.querySelectorAll('input, select, textarea')).toHaveLength(0);
    chipButton(shadow).click();
    expect(items(shadow).every((b) => b.type === 'button')).toBe(true);
    expect(collectCandidates(document, { visible: isDisplayed }).map((c) => c.el.id)).toEqual(['p', 'other']);

    const pageHeard = vi.fn();
    document.addEventListener('click', pageHeard);
    chipButton(shadow).click();
    document.removeEventListener('click', pageHeard);
    expect(pageHeard).not.toHaveBeenCalled();
  });

  it('sits inside a site\'s dialog, so the dialog\'s own handlers count it as inside', () => {
    document.body.innerHTML = '<div role="dialog" id="d"><label for="q">Q</label><input id="q"></div>';
    chip = new BindChip();
    chip.show(document.getElementById('q')!, BIND_TEXT.setField, { menu: () => ({ choices: [] }), pick: vi.fn(), somethingElse: vi.fn(), openOptions: vi.fn() });
    expect(document.getElementById(BIND_HOST_ID)!.parentElement!.id).toBe('d');
  });
});
