import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { FillEngine, GROUP_SETTLE_MS, IDLE_STOP_MS, SETTLE_MS, WAKE_THROTTLE_MS, type EngineDeps, type UserAnswer } from './fillEngine';
import type { Lesson, Profile } from '../shared/types';
import { isDisplayed } from '../shared/visible';

let profile: Profile;
let lessons: Lesson[];
let pageChanged: () => void;
let reports: number;

function engine(over: Partial<EngineDeps> = {}): FillEngine {
  return new FillEngine({
    profile: () => profile,
    lessons: () => lessons,
    docs: () => ({ cv: null, cover: null }),
    onReport: () => { reports++; },
    visible: isDisplayed,
    watch: (cb) => { pageChanged = cb; return () => {}; },
    host: 'jobs.test',
    isUserEvent: (e) => (e as Event & { user?: boolean }).user === true,
    ...over,
  });
}

const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;

const user = (type: string) => Object.assign(new Event(type, { bubbles: true }), { user: true });

/** The user pressing a box, which puts the focus in it. */
function userFocuses(el: HTMLElement): void {
  el.dispatchEvent(user('pointerdown'));
  el.dispatchEvent(user('focusin'));
}

/** The user typing — a trusted event in a browser, which jsdom cannot make. */
function userTypes(el: HTMLInputElement, value: string): void {
  el.value = value;
  el.dispatchEvent(user('input'));
}

/** The user typing and leaving the box — the browser's `change` on blur. */
function userAnswers(el: HTMLInputElement, value: string): void {
  userTypes(el, value);
  el.dispatchEvent(user('change'));
}

beforeEach(() => {
  profile = {
    values: { firstName: 'Ada', email: 'ada@example.test' },
    keywords: {},
    customFields: [{ id: 'c_visa', label: 'Sponsorship', kind: 'yesNo', value: 'No', keywords: [] }],
  };
  lessons = [];
  reports = 0;
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('FillEngine — a sweep', () => {
  it('fills what it is sure of and lists what it does not know', () => {
    document.body.innerHTML = `
      <label for="fn">First name</label><input id="fn">
      <label for="em">Email</label><input id="em" type="email">
      <label for="h">How did you hear about us?</label><input id="h">`;
    const e = engine();
    e.sweep();
    expect($('fn').value).toBe('Ada');
    expect($('em').value).toBe('ada@example.test');
    expect($('h').value).toBe('');
    // What needs the user leads the report.
    expect(e.rows.map((r) => r.question)).toEqual(['How did you hear about us?', 'First name', 'Email']);
    expect(e.rows[0].field).toBeUndefined();
    expect(reports).toBe(1);
  });

  it('never writes over an answer already in the box', () => {
    document.body.innerHTML = '<label for="fn">First name</label><input id="fn" value="Grace">';
    const e = engine();
    e.sweep();
    expect($('fn').value).toBe('Grace');
    expect(e.rows[0]).toMatchObject({ field: 'firstName', kept: true, filled: false });
  });

  it('does not report an unrecognised input that already holds an answer', () => {
    document.body.innerHTML = '<label for="x">Referral code</label><input id="x" value="ABC">';
    const e = engine();
    e.sweep();
    expect(e.rows).toHaveLength(0);
  });

  it('a recognised field with nothing in the profile is a row to check, not a fill', () => {
    document.body.innerHTML = '<label for="ph">Phone</label><input id="ph">';
    const e = engine();
    e.sweep();
    expect(e.rows[0]).toMatchObject({ field: 'phone', filled: false });
    expect(e.rows[0].valueToFill).toBeUndefined();
  });

  it('answers a radio group from a custom field', () => {
    document.body.innerHTML = `
      <fieldset><legend>Do you need sponsorship?</legend>
        <label><input type="radio" name="s" id="y"> Yes</label>
        <label><input type="radio" name="s" id="n"> No</label></fieldset>`;
    engine().sweep();
    expect($('n').checked).toBe(true);
  });
});

describe('FillEngine — the page stays where the user left it', () => {
  /** A site whose focus handler scrolls its box into view — the window "moves" to 2400. */
  function scrollingSite(): void {
    document.body.innerHTML = '<label for="fn">First name</label><input id="fn">';
    $('fn').addEventListener('focus', () => {
      Object.defineProperty(window, 'scrollY', { value: 2400, configurable: true });
    });
  }

  afterEach(() => {
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
  });

  it('puts the scroll back after a fill a site scrolled for', () => {
    scrollingSite();
    const scrollTo = vi.fn();
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
    engine().sweep();
    expect($('fn').value).toBe('Ada');
    expect(scrollTo).toHaveBeenCalledWith({ left: 0, top: 0, behavior: 'instant' });
  });

  it('leaves the scroll to the site with holdScrollWhileFilling off', () => {
    scrollingSite();
    const scrollTo = vi.fn();
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
    engine({ holdScroll: () => false }).sweep();
    expect($('fn').value).toBe('Ada');
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe('FillEngine — inputs that appear later', () => {
  it('fills a form that appears after the first sweep, and appends it without moving the report', () => {
    document.body.innerHTML = '<label for="h">How did you hear about us?</label><input id="h">';
    const e = engine();
    e.start();
    e.sweep();
    const before = e.rows.map((r) => r.id);

    document.body.insertAdjacentHTML('beforeend', '<label for="em">Email</label><input id="em">');
    pageChanged();

    expect($('em').value).toBe('ada@example.test');
    expect(e.rows.map((r) => r.id).slice(0, before.length)).toEqual(before);
    expect(e.rows.at(-1)).toMatchObject({ field: 'email', later: true });
    e.stop();
  });

  it('decides about each input once', () => {
    document.body.innerHTML = '<label for="fn">First name</label><input id="fn">';
    const e = engine();
    e.start();
    e.sweep();
    expect(e.sweep()).toBe(0);
    expect(e.rows).toHaveLength(1);
    e.stop();
  });

  it('never writes into a box the user has typed in', () => {
    document.body.innerHTML = '<label for="h">Notice period</label><input id="h">';
    const e = engine();
    e.start();
    e.sweep();
    userTypes($('h'), 'two weeks');
    profile.customFields!.push({ id: 'c_np', label: 'Notice period', kind: 'text', value: '1 month', keywords: [] });
    e.reconsider();
    expect($('h').value).toBe('two weeks');
    e.stop();
  });

  it('a field held by a box that has gone from view is free for the box that replaced it', () => {
    // A wizard hides step one and shows step two: the email box there is the one to fill.
    document.body.innerHTML = '<div id="s1"><label for="e1">Email</label><input id="e1"></div>';
    const e = engine();
    e.start();
    e.sweep();
    expect($('e1').value).toBe('ada@example.test');
    $('s1').style.display = 'none';
    document.body.insertAdjacentHTML('beforeend', '<div><label for="e2">Email address</label><input id="e2"></div>');
    pageChanged();
    expect($('e2').value).toBe('ada@example.test');
    e.stop();
  });

  it('a guess it did not fill holds no field against a box that plainly asks for it', () => {
    document.body.innerHTML = '<input id="g" placeholder="Your first name, please">';
    const e = engine();
    e.start();
    e.sweep();
    expect(e.rows[0]).toMatchObject({ field: 'firstName', confidence: 'low', filled: false });
    document.body.insertAdjacentHTML('beforeend', '<label for="fn">First name</label><input id="fn">');
    pageChanged();
    expect($('fn').value).toBe('Ada');
    e.stop();
  });

  it('waits for a hidden tab to come back before sweeping', () => {
    const e = engine();
    e.start();
    const spy = vi.spyOn(e, 'sweep');
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    pageChanged();
    expect(spy).not.toHaveBeenCalled();
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(spy).toHaveBeenCalledTimes(1);
    e.stop();
  });
});

describe('FillEngine — learning from what the user types', () => {
  it('hands a committed answer on, with the row as it was', () => {
    document.body.innerHTML = '<label for="h">Preferred contact</label><input id="h">';
    const onAnswer = vi.fn<(a: UserAnswer) => void>();
    const e = engine({ onAnswer });
    e.start();
    e.sweep();
    userAnswers($('h'), 'ada@example.test');
    expect(onAnswer).toHaveBeenCalledOnce();
    expect(onAnswer.mock.calls[0][0]).toMatchObject({
      answer: 'ada@example.test',
      before: { confidence: 'none', filled: false, source: 'none' },
    });
    expect(e.rows[0].answered).toBe(true);
    e.stop();
  });

  it('says whether the page is a form — something on it was recognised', () => {
    document.body.innerHTML = '<label for="h">Subject</label><input id="h">';
    const onAnswer = vi.fn<(a: UserAnswer) => void>();
    const e = engine({ onAnswer });
    e.start();
    e.sweep();
    userAnswers($('h'), 'Question about my order');
    expect(onAnswer.mock.calls[0][0].onForm).toBe(false);
    e.stop();

    document.body.innerHTML = '<label for="fn">First name</label><input id="fn"><label for="n">Notice period</label><input id="n">';
    const onForm = vi.fn<(a: UserAnswer) => void>();
    const f = engine({ onAnswer: onForm });
    f.start();
    f.sweep();
    userAnswers($('n'), '1 month');
    expect(onForm.mock.calls[0][0]).toMatchObject({ onForm: true, before: { setAside: false, learnedField: false } });
    f.stop();
  });

  it('says when the box held an answer remembered from a page', () => {
    profile = {
      ...profile,
      customFields: [{ id: 'c_n', label: 'Notice period', kind: 'text', value: '1 month', keywords: [], learned: true }],
    };
    lessons = [{ id: 'l1', signature: { question: 'notice period', kind: 'text' }, target: { field: 'c_n' }, label: 'Notice period', createdAt: 0, hits: 0 }];
    document.body.innerHTML = '<label for="n">Notice period</label><input id="n">';
    const onAnswer = vi.fn<(a: UserAnswer) => void>();
    const e = engine({ onAnswer });
    e.start();
    e.sweep();
    expect($('n').value).toBe('1 month');
    userAnswers($('n'), '2 weeks');
    expect(onAnswer.mock.calls[0][0]).toMatchObject({
      lessonId: 'l1',
      before: { field: 'c_n', filled: true, filledValue: '1 month', source: 'lesson', learnedField: true },
    });
    e.stop();
  });

  it('a question set aside by an earlier lesson says so when the user answers it anyway', () => {
    lessons = [{ id: 'l1', signature: { question: 'expected salary', kind: 'text' }, target: { ignore: true }, label: 'Expected salary', createdAt: 0, hits: 0 }];
    document.body.innerHTML = '<label for="fn">First name</label><input id="fn"><label for="s">Expected salary</label><input id="s">';
    const onAnswer = vi.fn<(a: UserAnswer) => void>();
    const e = engine({ onAnswer });
    e.start();
    e.sweep();
    userAnswers($('s'), '100k');
    expect(onAnswer.mock.calls[0][0].before.setAside).toBe(true);
    e.stop();
  });

  it('set aside on this page, by what the user just did, the next answer counts', () => {
    document.body.innerHTML = '<label for="fn">First name</label><input id="fn">';
    const onAnswer = vi.fn<(a: UserAnswer) => void>();
    const e = engine({ onAnswer });
    e.start();
    e.sweep();
    userAnswers($('fn'), '');
    e.learned(e.rows[0].id, { ignore: true }, 'l1');
    userAnswers($('fn'), 'Grace');
    expect(onAnswer.mock.calls[1][0].before.setAside).toBe(false);
    e.stop();
  });

  it('Undo puts a row back as it read, and writes nothing', () => {
    document.body.innerHTML = '<label for="h">Preferred contact</label><input id="h">';
    const e = engine();
    e.start();
    e.sweep();
    userAnswers($('h'), 'ada@example.test');
    const before = e.rowState(e.rows[0].id)!;
    e.learned(e.rows[0].id, { field: 'email' }, 'l1');
    expect(e.rows[0]).toMatchObject({ field: 'email', learned: true });
    e.restoreRow(e.rows[0].id, before);
    expect(e.rows[0].field).toBeUndefined();
    expect(e.rows[0].learned).toBeFalsy();
    expect(e.rows[0].answered).toBe(true);
    expect($('h').value).toBe('ada@example.test');
    e.stop();
  });

  it('typing without leaving the box commits nothing — learning waits for the blur', () => {
    document.body.innerHTML = '<label for="h">Preferred contact</label><input id="h">';
    const onAnswer = vi.fn();
    const e = engine({ onAnswer });
    e.start();
    e.sweep();
    userTypes($('h'), 'ada@');
    expect(onAnswer).not.toHaveBeenCalled();
    e.stop();
  });

  it('our own fills are never mistaken for the user', () => {
    document.body.innerHTML = '<label for="fn">First name</label><input id="fn">';
    const onAnswer = vi.fn();
    const e = engine({ onAnswer });
    e.start();
    e.sweep();
    expect($('fn').value).toBe('Ada');
    expect(onAnswer).not.toHaveBeenCalled();
    e.stop();
  });

  it('a correction says what we had written there', () => {
    document.body.innerHTML = '<label for="fn">First name</label><input id="fn">';
    const onAnswer = vi.fn<(a: UserAnswer) => void>();
    const e = engine({ onAnswer });
    e.start();
    e.sweep();
    userAnswers($('fn'), 'Grace');
    expect(onAnswer.mock.calls[0][0].before).toMatchObject({ field: 'firstName', filled: true, filledValue: 'Ada' });
    expect(e.rows[0]).toMatchObject({ filled: false, answered: true });
    e.stop();
  });

  it('an input no sweep listed gets a row at the end when the user answers it', () => {
    document.body.innerHTML = '<label for="x">Referral code</label><input id="x" value="ABC">';
    const onAnswer = vi.fn();
    const e = engine({ onAnswer });
    e.start();
    e.sweep();
    expect(e.rows).toHaveLength(0);
    userAnswers($('x'), 'XYZ');
    expect(e.rows).toHaveLength(1);
    expect(e.rows[0]).toMatchObject({ later: true, answered: true });
    e.stop();
  });

  it('a contenteditable commits as focus leaves, if its text changed', () => {
    document.body.innerHTML = '<label id="l">Summary</label><div id="ce" contenteditable="true" aria-labelledby="l"></div>';
    const onAnswer = vi.fn<(a: UserAnswer) => void>();
    const e = engine({ onAnswer });
    e.start();
    e.sweep();
    const ce = $<HTMLDivElement>('ce');
    ce.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    ce.textContent = 'Hello';
    ce.dispatchEvent(user('input'));
    ce.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    expect(onAnswer.mock.calls[0]?.[0].answer).toBe('Hello');
    e.stop();
  });

  it('a learned row changes in place and writes nothing', () => {
    document.body.innerHTML = `
      <label for="h">Preferred contact</label><input id="h">
      <label for="em">Email</label><input id="em">`;
    const e = engine();
    e.start();
    e.sweep();
    const row = e.rows.find((r) => r.question === 'Preferred contact')!;
    const at = e.rows.indexOf(row);
    userAnswers($('h'), 'ADA@example.test');
    e.learned(row.id, { field: 'email' }, 'l1');
    expect($('h').value).toBe('ADA@example.test');
    expect(e.rows.indexOf(row)).toBe(at);
    expect(row).toMatchObject({ field: 'email', learned: true, source: 'lesson', confidence: 'high' });
    e.stop();
  });

  it('a first answer saved to an empty detail says the profile took it, and writes nothing', () => {
    profile = { ...profile, values: { email: 'ada@example.test' } };
    document.body.innerHTML = '<label for="fn">First name</label><input id="fn">';
    const e = engine();
    e.start();
    e.sweep();
    expect($('fn').value).toBe('');
    userAnswers($('fn'), 'John');
    profile = { ...profile, values: { ...profile.values, firstName: 'John' } };
    e.saved(e.rows[0].id, 'firstName', 'John');
    expect($('fn').value).toBe('John');
    expect(e.rows[0]).toMatchObject({ field: 'firstName', saved: true, answered: true, valueToFill: 'John' });
    e.stop();
  });

  it('names every recognised input on the page, and only those', () => {
    document.body.innerHTML = `
      <label for="fn">First name</label><input id="fn">
      <label for="x">Favourite colour</label><input id="x">`;
    const e = engine();
    e.sweep();
    const chips = [...document.querySelectorAll('[data-cf-tag]')].map((t) => t.textContent);
    expect(chips).toEqual(['First name']);
  });

  it('a learned "leave it alone" sets the row aside', () => {
    document.body.innerHTML = '<label for="h">Middle name</label><input id="h">';
    const e = engine();
    e.sweep();
    e.learned(e.rows[0].id, { ignore: true });
    expect(e.rows[0]).toMatchObject({ ignored: true, learned: true });
    expect(e.rows[0].field).toBeUndefined();
  });

  it('a lesson learned elsewhere fills an open row on reconsider', () => {
    document.body.innerHTML = '<label for="h">Given name</label><input id="h">';
    const e = engine();
    e.sweep();
    lessons = [{ id: 'l1', signature: { question: 'given name', kind: 'text' }, target: { field: 'firstName' }, label: 'Given name', createdAt: 0, hits: 0 }];
    e.reconsider();
    expect($('h').value).toBe('Ada');
  });

  it('counts the lessons that filled something', () => {
    lessons = [{ id: 'l1', signature: { question: 'given name', kind: 'text' }, target: { field: 'firstName' }, label: 'Given name', createdAt: 0, hits: 0 }];
    document.body.innerHTML = '<label for="h">Given name</label><input id="h">';
    const onLessonHits = vi.fn();
    engine({ onLessonHits }).sweep();
    expect(onLessonHits).toHaveBeenCalledWith(['l1']);
  });
});

describe('FillEngine — the field menu', () => {
  beforeEach(() => {
    profile = {
      ...profile,
      values: { ...profile.values, phone: '+1 555 123 4567', phoneLocal: '020 7946 0958', additionalInfo: 'Available from March.' },
    };
  });

  it('a box bound to a field is filled with it when it is empty', () => {
    document.body.innerHTML = '<label for="t">Tell us more about yourself</label><textarea id="t"></textarea>';
    const e = engine();
    e.sweep();
    expect(e.rows[0].field).toBeUndefined();
    e.bind($<HTMLTextAreaElement>('t'), { field: 'additionalInfo' }, 'l1');
    expect($<HTMLTextAreaElement>('t').value).toBe('Available from March.');
    expect(e.rows[0]).toMatchObject({ field: 'additionalInfo', learned: true, source: 'lesson', confidence: 'high', filled: true });
  });

  it('moving a box we filled to another field replaces our own fill', () => {
    document.body.innerHTML = '<label for="p">Local phone</label><input id="p" type="tel">';
    const e = engine();
    e.sweep();
    expect($('p').value).toBe('020 7946 0958');
    e.bind($('p'), { field: 'phone' }, 'l1');
    expect($('p').value).toBe('+1 555 123 4567');
    expect(e.rows).toHaveLength(1);
    expect(e.rows[0]).toMatchObject({ field: 'phone', filled: true });
  });

  it('never writes over what the user typed', () => {
    document.body.innerHTML = '<label for="t">Tell us more about yourself</label><input id="t">';
    const e = engine();
    e.start();
    e.sweep();
    userAnswers($('t'), 'Mine');
    e.bind($('t'), { field: 'additionalInfo' }, 'l1');
    expect($('t').value).toBe('Mine');
    expect(e.rows[0]).toMatchObject({ field: 'additionalInfo', learned: true, filled: false });
    e.stop();
  });

  it('a box the user emptied takes the field they chose for it', () => {
    document.body.innerHTML = '<label for="t">Tell us more about yourself</label><input id="t">';
    const e = engine();
    e.start();
    e.sweep();
    userAnswers($('t'), 'x');
    userAnswers($('t'), '');
    e.bind($('t'), { field: 'additionalInfo' }, 'l1');
    expect($('t').value).toBe('Available from March.');
    e.stop();
  });

  it('binding a box to "not filled" empties our fill and sets the row aside', () => {
    document.body.innerHTML = '<label for="fn">First name</label><input id="fn">';
    const e = engine();
    e.sweep();
    e.bind($('fn'), { ignore: true }, 'l1');
    expect($('fn').value).toBe('');
    expect(e.rows[0]).toMatchObject({ ignored: true, learned: true, filled: false });
    expect(document.querySelector('[data-cf-tag]')).toBeNull();
  });

  it('"Something else…" takes our fill out, drops the field, and the next answer is learned from scratch', () => {
    document.body.innerHTML = '<label for="fn">First name</label><input id="fn">';
    const onAnswer = vi.fn();
    const e = engine({ onAnswer });
    e.start();
    e.sweep();
    expect($('fn').value).toBe('Ada');
    const out = e.reopen($('fn'))!;
    expect(out).toMatchObject({ rowId: e.rows[0].id, ours: true });
    expect(out.before.row).toMatchObject({ field: 'firstName', filled: true });
    expect($('fn').value).toBe('');
    expect(e.rows[0]).toMatchObject({ field: undefined, filled: false, ignored: false });
    expect(document.querySelector('[data-cf-tag]')).toBeNull();
    expect(document.activeElement).toBe($('fn'));

    userAnswers($('fn'), 'Grace');
    expect(onAnswer.mock.lastCall![0].before).toMatchObject({ field: undefined, filled: false, setAside: false });
    e.stop();
  });

  it('"Something else…" never empties the user\'s own answer', () => {
    document.body.innerHTML = '<label for="fn">First name</label><input id="fn">';
    const e = engine();
    e.start();
    e.sweep();
    userAnswers($('fn'), 'Grace');
    expect(e.reopen($('fn'))!.ours).toBe(false);
    expect($('fn').value).toBe('Grace');
    e.stop();
  });

  it('"Something else…" opens a box an earlier page set aside to learning, under that lesson', () => {
    lessons = [{ id: 'l1', signature: { question: 'middle name', kind: 'text' }, target: { ignore: true }, label: 'Middle name', createdAt: 0, hits: 0 }];
    document.body.innerHTML = '<label for="fn">First name</label><input id="fn"><label for="m">Middle name</label><input id="m">';
    const onAnswer = vi.fn();
    const e = engine({ onAnswer });
    e.start();
    e.sweep();
    e.reopen($('m'));
    userAnswers($('m'), 'Lovelace');
    expect(onAnswer.mock.lastCall![0]).toMatchObject({ lessonId: 'l1', before: { setAside: false } });
    e.stop();
  });

  it('Undo of "Something else…" puts our fill back, only into an empty box', () => {
    document.body.innerHTML = '<label for="fn">First name</label><input id="fn">';
    const e = engine();
    e.sweep();
    const { rowId, before } = e.reopen($('fn'))!;
    e.restoreRow(rowId, before);
    e.refill(rowId);
    expect($('fn').value).toBe('Ada');
    expect(e.rows[0]).toMatchObject({ field: 'firstName', filled: true });

    e.reopen($('fn'));
    $('fn').value = 'Grace';
    e.restoreRow(rowId, before);
    e.refill(rowId);
    expect($('fn').value).toBe('Grace');
  });

  it('a box a lesson set aside can be bound again — it joins the report at the end', () => {
    lessons = [{ id: 'l1', signature: { question: 'middle name', kind: 'text' }, target: { ignore: true }, label: 'Middle name', createdAt: 0, hits: 0 }];
    document.body.innerHTML = '<label for="fn">First name</label><input id="fn"><label for="m">Middle name</label><input id="m">';
    const e = engine();
    e.sweep();
    expect(e.rows).toHaveLength(1);
    e.bind($('m'), { field: 'firstName' }, 'l2');
    expect($('m').value).toBe('Ada');
    expect(e.rows.map((r) => r.question)).toEqual(['First name', 'Middle name']);
    expect(e.rows[1]).toMatchObject({ field: 'firstName', later: true });
  });

  it('says which box the user is in — trusted focus only, never our own UI', () => {
    lessons = [{ id: 'l1', signature: { question: 'middle name', kind: 'text' }, target: { ignore: true }, label: 'Middle name', createdAt: 0, hits: 0 }];
    document.body.innerHTML = `
      <label for="fn">First name</label><input id="fn">
      <label for="h">How did you hear about us?</label><input id="h">
      <label for="m">Middle name</label><input id="m">
      <input type="password" id="pw">
      <div id="chromium-filler-bind-host"><button id="ours">x</button></div>`;
    const onFocusInput = vi.fn();
    const e = engine({ onFocusInput });
    e.start();
    e.sweep();

    $('fn').dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(onFocusInput).not.toHaveBeenCalled();

    userFocuses($('fn'));
    expect(onFocusInput).toHaveBeenLastCalledWith(expect.objectContaining({
      el: $('fn'), row: expect.objectContaining({ field: 'firstName' }), ignored: false, recognisedOnPage: true,
    }));
    userFocuses($('h'));
    expect(onFocusInput.mock.lastCall![0].row.field).toBeUndefined();
    userFocuses($('m'));
    expect(onFocusInput).toHaveBeenLastCalledWith(expect.objectContaining({ el: $('m'), ignored: true, lessonId: 'l1' }));

    // Somewhere that is not a box it would fill: the chip goes. Our own chip: nothing.
    onFocusInput.mockClear();
    userFocuses($('pw'));
    expect(onFocusInput).toHaveBeenCalledOnce();
    expect(onFocusInput).toHaveBeenCalledWith(undefined);
    userFocuses($('ours'));
    expect(onFocusInput).toHaveBeenCalledOnce();
    e.stop();
  });

  it('a focus the user did not cause is not the user moving in — the site\'s focus(), or our own fill', () => {
    document.body.innerHTML = '<label for="fn">First name</label><input id="fn"><label for="h">Nickname</label><input id="h"><button id="next">Next</button>';
    const onFocusInput = vi.fn();
    // Every event counts as trusted here, as a focus() call's events do in a browser.
    const e = engine({ onFocusInput, isUserEvent: () => true });
    e.start();
    // The user presses "Next"; the site moves the focus into a box.
    $('next').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    $('h').dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(onFocusInput).not.toHaveBeenCalled();
    // The user presses the box, and our fill focuses it as it writes.
    $('fn').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    e.sweep();
    expect($('fn').value).toBe('Ada');
    expect(onFocusInput).not.toHaveBeenCalled();
    e.stop();
  });

  it('pressing a box\'s label, or Tab, is the user moving in', () => {
    document.body.innerHTML = '<label for="fn" id="lbl">First name</label><input id="fn"><input id="x">';
    const onFocusInput = vi.fn();
    const e = engine({ onFocusInput });
    e.start();
    e.sweep();
    $('lbl').dispatchEvent(user('pointerdown'));
    $('fn').dispatchEvent(user('focusin'));
    expect(onFocusInput).toHaveBeenCalledTimes(1);
    document.dispatchEvent(Object.assign(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }), { user: true }));
    $('fn').dispatchEvent(user('focusin'));
    expect(onFocusInput).toHaveBeenCalledTimes(2);
    e.stop();
  });

  it('a page with nothing recognised says so', () => {
    document.body.innerHTML = '<label for="h">Message</label><input id="h">';
    const onFocusInput = vi.fn();
    const e = engine({ onFocusInput });
    e.start();
    e.sweep();
    userFocuses($('h'));
    expect(onFocusInput.mock.lastCall![0]).toMatchObject({ recognisedOnPage: false });
    e.stop();
  });
});

describe('FillEngine — the watch while the user works', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('stands down after a long quiet, and comes back — and looks — when the user acts', () => {
    vi.useFakeTimers();
    let watching = 0;
    const e = engine({ watch: (cb) => { watching++; pageChanged = cb; return () => { watching--; }; } });
    e.start();
    e.sweep();
    vi.advanceTimersByTime(IDLE_STOP_MS + 1);
    expect(watching).toBe(0);

    document.body.innerHTML = '<label for="em">Email</label><input id="em">';
    document.dispatchEvent(user('pointerdown'));
    expect(watching).toBe(1);
    expect($('em').value).toBe('ada@example.test');
    e.stop();
  });

  it('a user working the page keeps the watch from standing down', () => {
    vi.useFakeTimers();
    let watching = 0;
    const e = engine({ watch: () => { watching++; return () => { watching--; }; } });
    e.start();
    vi.advanceTimersByTime(IDLE_STOP_MS - WAKE_THROTTLE_MS);
    document.dispatchEvent(user('keydown'));
    vi.advanceTimersByTime(IDLE_STOP_MS - 1);
    expect(watching).toBe(1);
    e.stop();
  });
});

describe('FillEngine — a page that changes without a mutation', () => {
  afterEach(() => { vi.useRealTimers(); });

  /**
   * What a press reveals is not always a mutation: a `:checked ~ .step` rule, a
   * popover, an iframe that was `display: none`. The press itself is the signal.
   */
  it('looks again once the page settles after the user presses something', () => {
    vi.useFakeTimers();
    const e = engine();
    e.start();
    e.sweep();
    document.body.innerHTML = '<label for="em">Email</label><input id="em">';
    document.body.dispatchEvent(user('pointerdown'));
    expect($('em').value).toBe('');
    vi.advanceTimersByTime(SETTLE_MS);
    expect($('em').value).toBe('ada@example.test');
    e.stop();
  });

  it('looks again when a transition ends, or the frame is resized', () => {
    vi.useFakeTimers();
    const e = engine();
    e.start();
    e.sweep();
    document.body.innerHTML = '<label for="em">Email</label><input id="em">';
    document.body.dispatchEvent(new Event('transitionend', { bubbles: true }));
    vi.advanceTimersByTime(SETTLE_MS);
    expect($('em').value).toBe('ada@example.test');

    document.body.insertAdjacentHTML('beforeend', '<label for="fn">First name</label><input id="fn">');
    window.dispatchEvent(new Event('resize'));
    vi.advanceTimersByTime(SETTLE_MS);
    expect($('fn').value).toBe('Ada');
    e.stop();
  });

  it('does not look for the transitions our own marks make', () => {
    vi.useFakeTimers();
    const e = engine();
    e.start();
    e.sweep();
    const spy = vi.spyOn(e, 'sweep');
    const mine = document.createElement('div');
    mine.id = 'chromium-filler-modal-host';
    document.body.append(mine);
    mine.dispatchEvent(new Event('transitionend', { bubbles: true }));
    vi.advanceTimersByTime(SETTLE_MS);
    expect(spy).not.toHaveBeenCalled();
    e.stop();
  });
});

describe('FillEngine — our own fill is never the user\'s answer', () => {
  it('a radio or tick box set by click() fires a change Chromium calls trusted: it is ignored', () => {
    document.body.innerHTML = `<fieldset><legend>Sponsorship</legend>
      <label><input type="radio" name="v" value="Yes"> Yes</label><label><input type="radio" name="v" value="No"> No</label></fieldset>`;
    const onAnswer = vi.fn();
    // Every event counts as the user's, as a trusted one would.
    const e = engine({ onAnswer, isUserEvent: () => true });
    e.start();
    e.sweep();
    expect(document.querySelector<HTMLInputElement>('input[value="No"]')!.checked).toBe(true);
    expect(onAnswer).not.toHaveBeenCalled();
    expect(e.rows).toHaveLength(1);
    expect(e.rows[0].filled).toBe(true);
    expect(e.rows[0].answered).toBeFalsy();
    e.stop();
  });
});

describe('FillEngine — a group of tick boxes', () => {
  it('learns the boxes ticked once the ticking stops — one answer, not three', () => {
    vi.useFakeTimers();
    try {
      document.body.innerHTML = `<label for="fn">First name</label><input id="fn">
        <fieldset><legend>Languages</legend>
          <label><input type="checkbox" name="l" id="en"> English</label>
          <label><input type="checkbox" name="l" id="fr"> French</label>
          <label><input type="checkbox" name="l" id="he"> Hebrew</label></fieldset>`;
      const onAnswer = vi.fn();
      const e = engine({ onAnswer });
      e.start();
      e.sweep();
      for (const id of ['en', 'he']) {
        $(id).checked = true;
        $(id).dispatchEvent(user('change'));
      }
      expect(onAnswer).not.toHaveBeenCalled();
      vi.advanceTimersByTime(GROUP_SETTLE_MS);
      expect(onAnswer).toHaveBeenCalledTimes(1);
      expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ answer: 'English\nHebrew' }));
      e.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('fills a group from an answer of several choices', () => {
    document.body.innerHTML = `<fieldset><legend>Languages</legend>
      <label><input type="checkbox" name="l" id="en"> English</label>
      <label><input type="checkbox" name="l" id="he"> Hebrew</label></fieldset>`;
    profile = { ...profile, customFields: [{ id: 'c_l', label: 'Languages', kind: 'choices', value: 'Hebrew', keywords: [] }] };
    engine().sweep();
    expect([$('en').checked, $('he').checked]).toEqual([false, true]);
  });
});

describe('FillEngine — a dropdown the site drew', () => {
  /** A list button over a role=listbox it controls, showing what is picked. */
  function countryButton(): HTMLButtonElement {
    document.body.innerHTML = `
      <label for="fn">First name</label><input id="fn">
      <span id="cl">Country</span>
      <button id="b" type="button" aria-haspopup="listbox" aria-controls="lb" aria-labelledby="cl">Select…</button>
      <ul id="lb" role="listbox" hidden><li role="option">Ireland</li><li role="option">Israel</li><li role="option">Italy</li></ul>`;
    const b = $<HTMLButtonElement>('b');
    const lb = $<HTMLElement>('lb');
    b.addEventListener('click', () => { lb.hidden = false; });
    lb.addEventListener('click', (e) => {
      b.textContent = (e.target as HTMLElement).textContent;
      lb.hidden = true;
    });
    return b;
  }

  const settled = () => new Promise((r) => setTimeout(r, 400));

  it('opens it and presses the option — in its turn, reported when done', async () => {
    profile = { ...profile, values: { ...profile.values, country: 'Israel' } };
    const b = countryButton();
    const e = engine({ dropdownWaitMs: 100 });
    e.sweep();
    const row = () => e.rows.find((r) => r.question === 'Country')!;
    expect(row()).toMatchObject({ kind: 'listbox', field: 'country', filled: false });
    await settled();
    expect(b.textContent).toBe('Israel');
    expect(row().filled).toBe(true);
  });

  it('learns what the user picks from its list', async () => {
    const b = countryButton();
    const onAnswer = vi.fn();
    const e = engine({ onAnswer, dropdownWaitMs: 100 });
    e.start();
    e.sweep();
    b.dispatchEvent(user('pointerdown'));
    b.click();
    const israel = $<HTMLElement>('lb').children[1] as HTMLElement;
    israel.dispatchEvent(Object.assign(new MouseEvent('click', { bubbles: true }), { user: true }));
    await settled();
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ answer: 'Israel' }));
    e.stop();
  });

  it('is left alone with the setting off', async () => {
    profile = { ...profile, values: { ...profile.values, country: 'Israel' } };
    const b = countryButton();
    const e = engine({ dropdowns: () => false, dropdownWaitMs: 100 });
    e.sweep();
    await settled();
    expect(b.textContent).toBe('Select…');
    expect(e.rows.some((r) => r.question === 'Country')).toBe(false);
  });
});

describe('FillEngine — our own UI, inside its shadow root', () => {
  it('a focus on a control inside our own UI is never taken for the user moving into a box', () => {
    document.body.innerHTML = '<label for="fn">First name</label><input id="fn"><div id="chromium-filler-bind-host"></div>';
    const shadow = $('chromium-filler-bind-host').attachShadow({ mode: 'open' });
    shadow.innerHTML = '<button id="pick">Email</button>';
    const onFocusInput = vi.fn();
    const e = engine({ onFocusInput });
    e.start();
    e.sweep();
    const pick = shadow.getElementById('pick')!;
    pick.dispatchEvent(Object.assign(new Event('pointerdown', { bubbles: true, composed: true }), { user: true }));
    pick.dispatchEvent(Object.assign(new FocusEvent('focusin', { bubbles: true, composed: true }), { user: true }));
    expect(onFocusInput).not.toHaveBeenCalled();
    e.stop();
  });
});

describe('FillEngine — a form inside a web component', () => {
  function component(): ShadowRoot {
    document.body.innerHTML = '<x-apply id="host"></x-apply>';
    const shadow = $('host').attachShadow({ mode: 'open' });
    shadow.innerHTML = '<label for="fn">First name</label><input id="fn"><label for="np">Notice period</label><input id="np">';
    return shadow;
  }

  it('fills it, and learns from an answer committed inside it', () => {
    const shadow = component();
    const onAnswer = vi.fn();
    const e = engine({ onAnswer });
    e.start();
    e.sweep();
    expect((shadow.getElementById('fn') as HTMLInputElement).value).toBe('Ada');
    // `change` is not composed: it never reaches the document from in there.
    const np = shadow.getElementById('np') as HTMLInputElement;
    np.value = 'one month';
    np.dispatchEvent(user('input'));
    np.dispatchEvent(user('change'));
    expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ answer: 'one month' }));
    e.stop();
  });

  it('never writes again into a box typed in inside it', () => {
    const shadow = component();
    const e = engine();
    e.start();
    e.sweep();
    const fn = shadow.getElementById('fn') as HTMLInputElement;
    fn.value = '';
    // Composed: the document hears it, retargeted to the host.
    fn.dispatchEvent(Object.assign(new Event('input', { bubbles: true, composed: true }), { user: true }));
    e.reconsider();
    expect(fn.value).toBe('');
    e.stop();
  });

  it('leaves it alone with the setting off', () => {
    const shadow = component();
    const e = engine({ webComponents: () => false });
    e.sweep();
    expect((shadow.getElementById('fn') as HTMLInputElement).value).toBe('');
  });
});

describe('FillEngine — reset', () => {
  it('empties what it filled and starts over', () => {
    document.body.innerHTML = '<label for="fn">First name</label><input id="fn"><label for="x">Nickname</label><input id="x" value="mine">';
    const e = engine();
    e.sweep();
    e.reset();
    expect($('fn').value).toBe('');
    expect($('x').value).toBe('mine');
    expect(e.rows).toHaveLength(0);
  });
});

describe('FillEngine — a phone number in parts', () => {
  beforeEach(() => {
    profile = { ...profile, values: { ...profile.values, phone: '+972 54-123-4567', phoneLocal: '054-123-4567', country: 'Israel' } };
  });

  it('fills a dial-code list and the number after it', () => {
    document.body.innerHTML = `
      <div><label for="c">Phone</label>
        <select id="c"><option value="">Code</option><option value="US">USA (+1)</option><option value="IL">Israel (+972)</option></select>
        <input id="p" type="tel" name="phone"></div>`;
    const e = engine();
    e.sweep();
    expect($<HTMLSelectElement>('c').value).toBe('IL');
    expect($('p').value).toBe('54-123-4567');
    // The box with no words of its own is titled by its group.
    expect(e.rows.find((r) => r.field === 'phoneAfterCode')?.question).toBe('Phone');
  });

  it('fills a prefix list and the rest, as digits where the box is short', () => {
    document.body.innerHTML = `
      <div><label for="x">Mobile</label>
        <select id="x"><option value="">—</option><option>050</option><option>054</option></select>
        <input id="r" maxlength="7"></div>`;
    engine().sweep();
    expect($<HTMLSelectElement>('x').value).toBe('054');
    expect($('r').value).toBe('1234567');
  });

  it('fills three US boxes, and never a whole number into one of them', () => {
    profile = { ...profile, values: { phone: '+1 (555) 123-4567' } };
    document.body.innerHTML = `
      <div><label for="a">Phone</label><input id="a" maxlength="3"><input id="b" maxlength="3"><input id="c" maxlength="4"></div>`;
    engine().sweep();
    expect([$('a').value, $('b').value, $('c').value]).toEqual(['555', '123', '4567']);
  });

  it('with the setting off, reads the boxes as it always did', () => {
    profile = { ...profile, values: { phone: '+1 (555) 123-4567' } };
    document.body.innerHTML = `
      <div><label for="a">Phone</label><input id="a" maxlength="3"><input id="b" maxlength="3"><input id="c" maxlength="4"></div>`;
    engine({ splitPhones: () => false }).sweep();
    // The whole number does not fit a three-character box, so it is not cut to fit.
    expect([$('a').value, $('b').value, $('c').value]).toEqual(['', '', '']);
  });
});

describe('FillEngine — an upload that does not take the document', () => {
  beforeEach(() => {
    profile = { values: {} };
    lessons = [];
  });

  it('is never handed it, and says what it takes', () => {
    document.body.innerHTML = `
      <label for="cv">Upload your CV</label><input id="cv" type="file" accept="image/*">`;
    const cv = new File(['%PDF'], 'cv.pdf', { type: 'application/pdf' });
    const e = engine({ docs: () => ({ cv, cover: null }) });
    e.sweep();
    expect(e.rows[0]).toMatchObject({ field: 'resume', filled: false, refused: 'images' });
    expect(e.rows[0].attachedOnce).toBeFalsy();
  });

  it('a box that takes it is not refused', () => {
    document.body.innerHTML = `
      <label for="cv">Upload your CV</label><input id="cv" type="file" accept=".pdf,.docx">`;
    const cv = new File(['%PDF'], 'cv.pdf', { type: 'application/pdf' });
    const e = engine({ docs: () => ({ cv, cover: null }) });
    e.sweep();
    expect(e.rows[0].refused).toBeUndefined();
  });
});
