import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fillDropdown, searchTerms } from './dropdown';
import { hasValue } from './fill';

const visible = (el: HTMLElement) => !el.closest('[hidden]');
const opts = { visible, waitMs: 200 };

/** A list button that opens a role=listbox it controls, and shows what is picked. */
function listButton(options: string[]): HTMLButtonElement {
  document.body.innerHTML = `
    <span id="lbl">Country</span>
    <button id="b" type="button" aria-haspopup="listbox" aria-controls="lb" aria-labelledby="lbl">Select…</button>
    <ul id="lb" role="listbox" hidden>${options.map((o) => `<li role="option">${o}</li>`).join('')}</ul>`;
  const b = document.getElementById('b') as HTMLButtonElement;
  const lb = document.getElementById('lb')!;
  b.addEventListener('click', () => { lb.hidden = false; });
  lb.addEventListener('click', (e) => {
    const li = (e.target as HTMLElement).closest('li');
    if (!li) return;
    b.textContent = li.textContent;
    lb.hidden = true;
  });
  return b;
}

/**
 * A typeahead as react-select draws one: options filtered as it is typed in, and the
 * pick shown beside the box, which empties.
 */
function typeahead(options: string[], { list = true } = {}): HTMLInputElement {
  document.body.innerHTML = `
    <div class="sel__control"><div class="sel__placeholder">Select…</div><div class="sel__single-value-wrap"></div>
      <input id="t" role="combobox" aria-autocomplete="list" aria-controls="tl"></div>
    <div id="tl" role="listbox"></div>`;
  const t = document.getElementById('t') as HTMLInputElement;
  const tl = document.getElementById('tl')!;
  const wrap = document.querySelector('.sel__single-value-wrap')!;
  t.addEventListener('input', () => {
    if (!list) return;
    const q = t.value.toLowerCase();
    tl.innerHTML = q ? options.filter((o) => o.toLowerCase().includes(q)).map((o) => `<div role="option">${o}</div>`).join('') : '';
  });
  tl.addEventListener('click', (e) => {
    const opt = (e.target as HTMLElement).closest('[role=option]');
    if (!opt) return;
    wrap.innerHTML = `<div class="sel__singleValue">${opt.textContent}</div>`;
    t.value = '';
    tl.innerHTML = '';
  });
  t.addEventListener('keydown', (e) => { if (e.key === 'Escape') tl.innerHTML = ''; });
  return t;
}

beforeEach(() => { document.body.innerHTML = ''; });

describe('fillDropdown — a list button', () => {
  it('opens it without scrolling the page to it', async () => {
    const b = listButton(['Israel', 'Italy']);
    const focus = vi.spyOn(b, 'focus');
    await fillDropdown(b, 'Israel', { field: 'country' }, opts);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('opens it, presses the one option the value means, and sees it shown', async () => {
    const b = listButton(['Ireland', 'Israel', 'Italy']);
    expect(hasValue(b)).toBe(false);
    expect(await fillDropdown(b, 'Israel', { field: 'country' }, opts)).toBe('filled');
    expect(b.textContent).toBe('Israel');
    expect(hasValue(b)).toBe(true);
  });

  it('finds a dial code by its country', async () => {
    const b = listButton(['Ireland', 'Israel', 'Italy']);
    expect(await fillDropdown(b, '+972', { field: 'phoneCountryCode' }, opts)).toBe('filled');
    expect(b.textContent).toBe('Israel');
  });

  it('fails closed when no one option is it, and leaves the list shut', async () => {
    const b = listButton(['Tel Aviv-Yafo', 'Tel Aviv Port']);
    expect(await fillDropdown(b, 'Tel Aviv', {}, opts)).toBe('no-choice');
    expect(b.textContent).toBe('Select…');
  });
});

describe('fillDropdown — a typeahead', () => {
  it('types, picks, and reads the choice shown beside the emptied box', async () => {
    const t = typeahead(['Israel', 'Ireland', 'Iceland']);
    expect(hasValue(t)).toBe(false);
    expect(await fillDropdown(t, '+972', { field: 'phoneCountryCode' }, opts)).toBe('filled');
    expect(document.querySelector('.sel__singleValue')?.textContent).toBe('Israel');
    expect(t.value).toBe('');
    expect(hasValue(t)).toBe(true);
  });

  it('never reads another list\'s pick on the same form as its own', () => {
    document.body.innerHTML = `<form>
      <div><div class="a__control"><span class="a__single-value">Israel</span><input id="a" role="combobox"></div></div>
      <div><input id="b" class="pac-target-input"></div></form>`;
    expect(hasValue(document.getElementById('a')!)).toBe(true);
    expect(hasValue(document.getElementById('b')!)).toBe(false);
  });

  it('fails closed on two choices, and clears what it typed', async () => {
    const t = typeahead(['London, UK', 'London, Ontario']);
    expect(await fillDropdown(t, 'London', { field: 'city' }, opts)).toBe('no-choice');
    expect(t.value).toBe('');
    expect(document.querySelector('[role=option]')).toBeNull();
  });

  it('takes the value as it is when no list ever opens — a text box after all', async () => {
    const t = typeahead([], { list: false });
    expect(await fillDropdown(t, '+972', { field: 'phoneCountryCode' }, opts)).toBe('filled');
    expect(t.value).toBe('+972');
  });
});

describe('searchTerms', () => {
  it('searches a dial code by its country first, in the page\'s language before English', () => {
    expect(searchTerms('+972', { field: 'phoneCountryCode', langs: ['he'] })).toEqual(['ישראל', 'Israel', '+972', '972']);
    expect(searchTerms('+1', { field: 'phoneCountryCode', langs: [] })).toEqual(['+1', '1']);
    expect(searchTerms('+1', { field: 'phoneCountryCode', country: 'Canada', langs: [] })).toEqual(['Canada', '+1', '1']);
  });

  it('searches anything else by the value', () => {
    expect(searchTerms('London', { field: 'city', langs: [] })).toEqual(['London']);
    expect(searchTerms('IL', { field: 'country', langs: [] })).toEqual(['IL', 'Israel']);
  });
});
