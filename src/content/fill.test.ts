import { describe, it, expect, afterEach, vi } from 'vitest';
import { fillCheckbox, fillCheckboxGroup, fillFileInput, fillRadioGroup, fillTextField, hasValue, isPromptOption, optionFor } from './fill';

function mount(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  document.body.appendChild(root);
  return root;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('fillTextField', () => {
  it('never takes the focus from a box the user is in', () => {
    document.body.innerHTML = '<input id="mine"><input id="ours">';
    const mine = document.getElementById('mine') as HTMLInputElement;
    const ours = document.getElementById('ours') as HTMLInputElement;
    mine.focus();
    const blurred = vi.fn();
    mine.addEventListener('blur', blurred);
    expect(fillTextField(ours, 'x')).toBe(true);
    expect(ours.value).toBe('x');
    expect(document.activeElement).toBe(mine);
    expect(blurred).not.toHaveBeenCalled();
  });

  it('visits the box without scrolling the page to it', () => {
    document.body.innerHTML = '<input id="ours">';
    const ours = document.getElementById('ours') as HTMLInputElement;
    const focus = vi.spyOn(ours, 'focus');
    expect(fillTextField(ours, 'x')).toBe(true);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('writes into the box the user is in without taking them out of it', () => {
    document.body.innerHTML = '<input id="mine">';
    const mine = document.getElementById('mine') as HTMLInputElement;
    mine.focus();
    const blurred = vi.fn();
    mine.addEventListener('blur', blurred);
    expect(fillTextField(mine, '+1 555 123 4567')).toBe(true);
    expect(mine.value).toBe('+1 555 123 4567');
    expect(document.activeElement).toBe(mine);
    expect(blurred).not.toHaveBeenCalled();
  });

  it('sets an input value and dispatches bubbling input + change events', () => {
    const root = mount(`<input id="email" />`);
    const el = root.querySelector('input')!;
    const input = vi.fn();
    const change = vi.fn();
    el.addEventListener('input', input);
    el.addEventListener('change', change);

    const ok = fillTextField(el, 'you@example.com');

    expect(ok).toBe(true);
    expect(el.value).toBe('you@example.com');
    expect(input).toHaveBeenCalledOnce();
    expect(change).toHaveBeenCalledOnce();
  });

  it('fills a textarea', () => {
    const root = mount(`<textarea></textarea>`);
    const el = root.querySelector('textarea')!;
    expect(fillTextField(el, 'a cover letter')).toBe(true);
    expect(el.value).toBe('a cover letter');
  });

  it('selects a matching <select> option by value', () => {
    const root = mount(`
      <select>
        <option value="">--</option>
        <option value="us">United States</option>
        <option value="il">Israel</option>
      </select>`);
    const el = root.querySelector('select')!;
    expect(fillTextField(el, 'il')).toBe(true);
    expect(el.value).toBe('il');
  });

  it('selects a <select> option by visible text (case-insensitive)', () => {
    const root = mount(`
      <select>
        <option value="1">United States</option>
        <option value="2">Israel</option>
      </select>`);
    const el = root.querySelector('select')!;
    expect(fillTextField(el, 'israel')).toBe(true);
    expect(el.value).toBe('2');
  });

  it('does not pick an unrelated option that merely contains the value', () => {
    // Country lists are alphabetical and often carry no ISO value, so a
    // substring match on a short value hits "A-us-tralia" long before it
    // reaches "United States" — and the modal would report it as filled.
    const root = mount(`
      <select>
        <option>Select a country</option>
        <option>Australia</option>
        <option>Belarus</option>
        <option>United States</option>
      </select>`);
    const el = root.querySelector('select')!;
    expect(fillTextField(el, 'US')).toBe(false);
    expect(el.selectedIndex).toBe(0);
  });

  it('still resolves an unambiguous prefix (a value the user typed short)', () => {
    const root = mount(`
      <select>
        <option>Select…</option>
        <option>United Kingdom</option>
        <option>United States</option>
      </select>`);
    const el = root.querySelector('select')!;
    expect(fillTextField(el, 'United States of')).toBe(false); // no option matches
    expect(fillTextField(el, 'United King')).toBe(true);
    expect(el.value).toBe('United Kingdom');
  });

  it('returns false when a select has no matching option', () => {
    const root = mount(`<select><option value="1">One</option></select>`);
    const el = root.querySelector('select')!;
    expect(fillTextField(el, 'nope')).toBe(false);
  });
});

describe('fillChoice — radio groups and checkboxes', () => {
  const radios = () => {
    document.body.innerHTML = `
      <label><input type="radio" name="v" id="y" value="1"> Yes</label>
      <label><input type="radio" name="v" id="n" value="0"> No</label>`;
    return Array.from(document.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
  };

  it('picks the radio whose label matches the value', () => {
    const group = radios();
    expect(fillRadioGroup(group, 'No')).toBe(true);
    expect(group[1].checked).toBe(true);
  });

  it('matches on the value attribute too', () => {
    const group = radios();
    expect(fillRadioGroup(group, '1')).toBe(true);
    expect(group[0].checked).toBe(true);
  });

  it('refuses to guess between options', () => {
    document.body.innerHTML = `
      <label><input type="radio" name="l"> Senior engineer</label>
      <label><input type="radio" name="l"> Senior manager</label>`;
    const group = Array.from(document.querySelectorAll<HTMLInputElement>('input'));
    expect(fillRadioGroup(group, 'senior')).toBe(false);
    expect(group.some((r) => r.checked)).toBe(false);
  });

  it('ticks a checkbox for yes and leaves it for no', () => {
    document.body.innerHTML = '<input type="checkbox" id="c">';
    const box = document.getElementById('c') as HTMLInputElement;
    expect(fillCheckbox(box, 'No')).toBe(true);
    expect(box.checked).toBe(false);
    expect(fillCheckbox(box, 'Yes')).toBe(true);
    expect(box.checked).toBe(true);
    expect(fillCheckbox(box, 'maybe')).toBe(false);
  });
});

describe('fillCheckboxGroup — "select all that apply"', () => {
  const boxes = () => Array.from(mount(`
    <label><input type="checkbox" name="l" value="en"> English</label>
    <label><input type="checkbox" name="l" value="fr"> French</label>
    <label><input type="checkbox" name="l" value="he"> Hebrew</label>`).querySelectorAll<HTMLInputElement>('input'));

  it('ticks the box for each line, by its words or its value', () => {
    const group = boxes();
    expect(fillCheckboxGroup(group, 'English\nhe')).toBe(true);
    expect(group.map((b) => b.checked)).toEqual([true, false, true]);
    expect(hasValue(group[0], group)).toBe(true);
  });

  it('ticks nothing when any line names no one box — all or nothing', () => {
    const group = boxes();
    expect(fillCheckboxGroup(group, 'English\nGerman')).toBe(false);
    expect(group.some((b) => b.checked)).toBe(false);
    expect(hasValue(group[1], group)).toBe(false);
  });
});

describe('hasValue — what the engine must leave alone', () => {
  it('reads text, select, radio and checkbox state', () => {
    document.body.innerHTML = `
      <input id="t" value="x"><input id="e">
      <select id="s1"><option value="">Choose…</option><option>A</option></select>
      <select id="s2"><option>A</option><option selected>B</option></select>
      <input type="radio" name="r" id="r1"><input type="radio" name="r" id="r2" checked>
      <input type="radio" name="q" id="q1">
      <input type="checkbox" id="cb" checked>`;
    const $ = (id: string) => document.getElementById(id) as HTMLElement;
    expect(hasValue($('t'))).toBe(true);
    expect(hasValue($('e'))).toBe(false);
    expect(hasValue($('s1'))).toBe(false);
    expect(hasValue($('s2'))).toBe(true);
    expect(hasValue($('r1'), [$('r1'), $('r2')] as HTMLInputElement[])).toBe(true);
    expect(hasValue($('q1'), [$('q1')] as HTMLInputElement[])).toBe(false);
    expect(hasValue($('cb'))).toBe(true);
  });

  it('a select whose first option is a prompt counts as empty', () => {
    document.body.innerHTML = '<select id="s"><option>Please select</option><option>Spain</option></select>';
    expect(hasValue(document.getElementById('s') as HTMLElement)).toBe(false);
  });

  /**
   * The prompt rule had a `\b` after `-+`, which never matches between a dash and a
   * space: "-- Select --" read as an answer, so the select was kept, never filled.
   */
  it('reads the prompts sites really write as empty', () => {
    const prompts = ['-- Select --', '— Choose —', '- Please select -', '...', '—', 'Select…', 'בחר', 'בחר/י מדינה', 'Choose a country'];
    for (const text of prompts) {
      document.body.innerHTML = `<select id="s"><option value="x">${text}</option><option value="es">Spain</option></select>`;
      expect(hasValue(document.getElementById('s') as HTMLElement), text).toBe(false);
    }
  });

  it('reads a disabled first option as a prompt, whatever it says', () => {
    document.body.innerHTML = '<select id="s"><option value="x" disabled selected>Country</option><option value="es">Spain</option></select>';
    expect(hasValue(document.getElementById('s') as HTMLElement)).toBe(false);
  });

  it('never takes a real first answer for a prompt', () => {
    for (const text of ['Selected works', 'Chooser', 'Afghanistan', 'Yes']) {
      document.body.innerHTML = `<select id="s"><option value="a">${text}</option><option value="b">Other</option></select>`;
      expect(hasValue(document.getElementById('s') as HTMLElement), text).toBe(true);
    }
  });

  it('isPromptOption looks only at the first option', () => {
    document.body.innerHTML = '<select id="s"><option>Pick one</option><option>-- Select --</option></select>';
    const [first, second] = Array.from((document.getElementById('s') as HTMLSelectElement).options);
    expect(isPromptOption(first, 0)).toBe(true);
    expect(isPromptOption(second, 1)).toBe(false);
  });
});

describe('a box too short for the value', () => {
  it('is left empty rather than given a clipped value', () => {
    const el = mount(`<input maxlength="3" />`).querySelector('input')!;
    expect(fillTextField(el, 'Amsterdam')).toBe(false);
    expect(el.value).toBe('');
  });

  it('takes a phone number as digits only when that is what fits', () => {
    const el = mount(`<input maxlength="7" />`).querySelector('input')!;
    expect(fillTextField(el, '123-4567', { field: 'phoneAfterPrefix' })).toBe(true);
    expect(el.value).toBe('1234567');
    const code = mount(`<input maxlength="3" />`).querySelector('input')!;
    expect(fillTextField(code, '+972', { field: 'phoneCountryCode' })).toBe(true);
    expect(code.value).toBe('972');
  });

  it('never squeezes a whole number into a part-sized box', () => {
    const el = mount(`<input maxlength="3" />`).querySelector('input')!;
    expect(fillTextField(el, '+1 (555) 123-4567', { field: 'phone' })).toBe(false);
    expect(el.value).toBe('');
  });

  it('leaves a box with no limit alone', () => {
    const el = mount(`<input />`).querySelector('input')!;
    expect(fillTextField(el, '+972 54-123-4567', { field: 'phone' })).toBe(true);
    expect(el.value).toBe('+972 54-123-4567');
  });
});

describe('optionFor — the parts of a phone number', () => {
  const select = (html: string) => mount(`<select>${html}</select>`).querySelector('select')!;

  it('finds a dial code as a whole token in the option text', () => {
    const el = select(`
      <option value="">Code</option>
      <option value="IL">Israel (+972)</option>
      <option value="GB">United Kingdom (+44)</option>
      <option value="JE">Jersey (+44 1534)</option>`);
    expect(optionFor(el, '+972', { field: 'phoneCountryCode' })?.value).toBe('IL');
    // "+44" is the UK and the start of Jersey's: two options carry the token.
    expect(optionFor(el, '+44', { field: 'phoneCountryCode' })?.value).toBe('GB');
  });

  it('finds a dial code written as the bare option value', () => {
    const el = select(`<option value="972">Israel</option><option value="1">USA</option>`);
    expect(optionFor(el, '+972', { field: 'phoneCountryCode' })?.value).toBe('972');
    expect(optionFor(el, '+1', { field: 'phoneCountryCode' })?.value).toBe('1');
  });

  it('breaks a shared code by the profile country, and otherwise fails closed', () => {
    const el = select(`
      <option value="US">United States (+1)</option>
      <option value="CA">Canada (+1)</option>
      <option value="IL">Israel (+972)</option>`);
    expect(optionFor(el, '+1', { field: 'phoneCountryCode' })).toBeUndefined();
    expect(optionFor(el, '+1', { field: 'phoneCountryCode', country: 'Canada' })?.value).toBe('CA');
    // "+1" must not be read as the start of "+1242".
    const caribbean = select(`<option value="BS">Bahamas (+1242)</option><option value="US">USA (+1)</option>`);
    expect(optionFor(caribbean, '+1', { field: 'phoneCountryCode' })?.value).toBe('US');
  });

  it('matches a prefix with or without its trunk 0', () => {
    const zeros = select(`<option>050</option><option>052</option><option>054</option>`);
    expect(optionFor(zeros, '054', { field: 'phonePrefix' })?.text).toBe('054');
    const bare = select(`<option value="50">50</option><option value="54">54</option>`);
    expect(optionFor(bare, '054', { field: 'phonePrefix' })?.value).toBe('54');
  });

  it('keeps the plain rules for every other field', () => {
    const el = select(`<option value="972">Israel</option>`);
    expect(optionFor(el, '+972')).toBeUndefined();
  });
  it('finds the country when the list shows only names — Israel, not "+972"', () => {
    const el = select(`
      <option value="">Select</option>
      <option value="105">Ireland</option>
      <option value="106">Israel</option>
      <option value="107">Italy</option>`);
    expect(optionFor(el, '+972', { field: 'phoneCountryCode' })?.text).toBe('Israel');
    const flags = select(`<option value="a">🇮🇱</option><option value="b">🇬🇧</option>`);
    expect(optionFor(flags, '+972', { field: 'phoneCountryCode' })?.value).toBe('a');
  });

  it('breaks a shared code among names by the profile country, or fails closed', () => {
    const el = select(`<option>United States</option><option>Canada</option><option>Israel</option>`);
    expect(optionFor(el, '+1', { field: 'phoneCountryCode' })).toBeUndefined();
    expect(optionFor(el, '+1', { field: 'phoneCountryCode', country: 'USA' })?.text).toBe('United States');
    // A country that does not share the code breaks nothing.
    expect(optionFor(el, '+1', { field: 'phoneCountryCode', country: 'Israel' })).toBeUndefined();
    const coded = select(`<option value="US">United States (+1)</option><option value="CA">Canada (+1)</option>`);
    expect(optionFor(coded, '+1', { field: 'phoneCountryCode', country: 'US' })?.value).toBe('US');
  });
});

describe('a box with a list of its own (datalist)', () => {
  it('writes the option the value picks, by the list\'s rules', () => {
    const root = mount(`<input id="c" list="cl"><datalist id="cl"><option value="IL">Israel</option><option value="GB">United Kingdom</option></datalist>
      <input id="p" list="pl"><datalist id="pl"><option value="Israel +972"></option><option value="UK +44"></option></datalist>`);
    const c = root.querySelector<HTMLInputElement>('#c')!;
    fillTextField(c, 'Israel', { field: 'country' });
    expect(c.value).toBe('IL');
    const p = root.querySelector<HTMLInputElement>('#p')!;
    fillTextField(p, '+972', { field: 'phoneCountryCode' });
    expect(p.value).toBe('Israel +972');
  });

  it('writes the value itself when no one option is it — the list only suggests', () => {
    const root = mount(`<input id="c" list="cl"><datalist id="cl"><option value="London, UK"></option><option value="London, Canada"></option></datalist>`);
    const c = root.querySelector<HTMLInputElement>('#c')!;
    fillTextField(c, 'London', { field: 'city' });
    expect(c.value).toBe('London');
  });

  it('leaves the list alone with dropdowns off', () => {
    const root = mount(`<input id="c" list="cl"><datalist id="cl"><option value="IL">Israel</option></datalist>`);
    const c = root.querySelector<HTMLInputElement>('#c')!;
    fillTextField(c, 'Israel', { field: 'country', lists: false });
    expect(c.value).toBe('Israel');
  });
});

describe('optionFor — a country list', () => {
  const select = (html: string) => mount(`<select>${html}</select>`).querySelector('select')!;

  it('finds the country the profile names, however the list writes it', () => {
    const iso = select(`<option value="">--</option><option value="IE">Ire.</option><option value="IL">Isr.</option>`);
    expect(optionFor(iso, 'Israel', { field: 'country' })?.value).toBe('IL');
    const iso3 = select(`<option value="IRL">-</option><option value="ISR">-</option>`);
    expect(optionFor(iso3, 'Israel', { field: 'country' })?.value).toBe('ISR');
    const hebrew = select(`<option>אירלנד</option><option>ישראל</option>`);
    expect(optionFor(hebrew, 'Israel', { field: 'country', langs: ['he'] })?.text).toBe('ישראל');
    const usa = select(`<option>United Kingdom</option><option>United States of America</option>`);
    expect(optionFor(usa, 'USA', { field: 'country' })?.text).toBe('United States of America');
    expect(optionFor(usa, 'US', { field: 'country' })?.text).toBe('United States of America');
  });

  it('fails closed on a value that is no country, and on two options for one', () => {
    const twice = select(`<option value="IL">Israel</option><option value="ISR">Israel</option>`);
    expect(optionFor(twice, 'ישראל', { field: 'country', langs: ['he'] })).toBeUndefined();
    expect(optionFor(select(`<option>Israel</option>`), 'Tel Aviv', { field: 'country' })).toBeUndefined();
  });

  it('selects the very option chosen, when two share a value', () => {
    const el = select(`<option value="">-</option><option value="+1">United States</option><option value="+1">Canada</option>`);
    fillTextField(el, '+1', { field: 'phoneCountryCode', country: 'Canada' });
    expect(el.selectedOptions[0].text).toBe('Canada');
  });
});


/*
 * jsdom has no DataTransfer, and its `files` setter takes only a real FileList — so
 * both are stood in for: a DataTransfer whose `files` is a plain list, and an input
 * whose own `files` accessor keeps whatever it is given (or refuses it).
 */
describe('fillFileInput', () => {
  const CV = new File(['%PDF'], 'cv.pdf', { type: 'application/pdf' });

  class FakeDataTransfer {
    private list: File[] = [];
    items = { add: (f: File) => { this.list.push(f); } };
    get files(): File[] { return this.list; }
  }

  function fileBox(takes = true): HTMLInputElement {
    const root = mount('<input type="file" id="cv">');
    const el = root.querySelector('input')!;
    let files: File[] = [];
    Object.defineProperty(el, 'files', {
      configurable: true,
      get: () => files,
      set: (v: File[]) => { if (takes) files = v; },
    });
    return el;
  }

  afterEach(() => { vi.unstubAllGlobals(); });

  it('counts as attached once the file is handed over, even when the site empties the box', () => {
    vi.stubGlobal('DataTransfer', FakeDataTransfer);
    const el = fileBox();
    // What many widgets do: take the file, then empty the box so it can take one again.
    el.addEventListener('change', () => { (el as unknown as { files: File[] }).files = []; });
    expect(fillFileInput(el, CV)).toBe(true);
    expect(el.files?.length).toBe(0);
  });

  it('records the attach before the site hears of it', () => {
    vi.stubGlobal('DataTransfer', FakeDataTransfer);
    const el = fileBox();
    const order: string[] = [];
    el.addEventListener('change', () => order.push('site'));
    fillFileInput(el, CV, () => order.push('handed'));
    expect(order).toEqual(['handed', 'site']);
  });

  it('a box that will not take the file is not attached, and the site hears nothing', () => {
    vi.stubGlobal('DataTransfer', FakeDataTransfer);
    const el = fileBox(false);
    const change = vi.fn();
    const handed = vi.fn();
    el.addEventListener('change', change);
    expect(fillFileInput(el, CV, handed)).toBe(false);
    expect(change).not.toHaveBeenCalled();
    expect(handed).not.toHaveBeenCalled();
  });
});
