import { describe, it, expect, afterEach } from 'vitest';
import { classify, collectCandidates, type Classified } from './fieldDetect';
import type { Lesson, Profile } from '../shared/types';
import { isDisplayed } from '../shared/visible';
import { uniqueSignature } from '../shared/inputSignature';

function mount(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  document.body.appendChild(root);
  return root;
}

afterEach(() => {
  document.body.innerHTML = '';
});

const EMPTY: Profile = { values: {}, keywords: {}, customFields: [] };

/** Everything on the page, classified at once — the engine's first sweep. */
function run(
  root: ParentNode,
  opts: { profile?: Profile; lessons?: Lesson[]; host?: string; splitPhones?: boolean; latinNames?: boolean } = {},
): Classified[] {
  const all = collectCandidates(root, { visible: isDisplayed });
  return classify(all, all, {
    profile: opts.profile ?? EMPTY, lessons: opts.lessons ?? [], host: opts.host ?? 'a.test', splitPhones: opts.splitPhones,
    latinNames: opts.latinNames,
  });
}

/** field -> the classified row that holds it. */
function byField(rows: Classified[]): Map<string, Classified> {
  return new Map(rows.filter((r) => r.field).map((r) => [r.field!, r]));
}
const idOf = (r?: Classified) => r?.cand.el.id;

describe('collectCandidates — what is ours to fill', () => {
  it('collects text inputs, selects, textareas, radios as groups, and uploads', () => {
    const root = mount(`
      <input id="a"><select id="b"><option>x</option></select><textarea id="c"></textarea>
      <input type="radio" name="r" id="r1"><input type="radio" name="r" id="r2">
      <input type="file" id="f" style="display:none">`);
    const cands = collectCandidates(root, { visible: isDisplayed });
    expect(cands.map((c) => c.el.id)).toEqual(['a', 'b', 'c', 'r1', 'f']);
    expect(cands[3].group?.map((r) => r.id)).toEqual(['r1', 'r2']);
  });

  it('never touches a login form, a search box or card details', () => {
    const root = mount(`
      <form><input id="user" autocomplete="email"><input type="password"></form>
      <form role="search"><input id="q"></form>
      <div role="search"><input id="q2"></div>
      <input id="cc" autocomplete="cc-number">
      <input id="otp" autocomplete="one-time-code">
      <input id="ok">`);
    expect(collectCandidates(root, { visible: isDisplayed }).map((c) => c.el.id)).toEqual(['ok']);
  });

  it('skips disabled, read-only and hidden inputs, and a group of checkboxes', () => {
    const root = mount(`
      <input id="d" disabled><input id="ro" readonly><input id="h" style="display:none">
      <input type="checkbox" name="lang" id="l1"><input type="checkbox" name="lang" id="l2">
      <input type="checkbox" name="agree" id="agree">`);
    expect(collectCandidates(root, { visible: isDisplayed }).map((c) => c.el.id)).toEqual(['agree']);
  });

  it('takes a group of tick boxes as one question, with the setting on', () => {
    const root = mount(`
      <fieldset><legend>Which languages do you speak?</legend>
        <label><input type="checkbox" name="lang" id="l1" value="en"> English</label>
        <label><input type="checkbox" name="lang" id="l2" value="he"> Hebrew</label>
        <label><input type="checkbox" name="lang" id="l3" value="fr"> French</label>
      </fieldset>
      <label><input type="checkbox" name="agree" id="agree"> I agree</label>`);
    const all = collectCandidates(root, { visible: isDisplayed, tickGroups: true });
    expect(all.map((c) => [c.el.id, c.kind])).toEqual([['l1', 'checkboxes'], ['agree', 'checkbox']]);
    const [group] = all;
    expect(group.group?.map((b) => b.id)).toEqual(['l1', 'l2', 'l3']);
    expect(group.question).toBe('Which languages do you speak?');
    expect(group.parts).toMatchObject({ question: 'which languages do you speak', kind: 'checkboxes', options: 'english|hebrew|french' });
    // The legend is the group's question, not its section.
    expect(group.parts.section).toBeUndefined();
  });

  it('takes a restyled radio, tick box or select hidden behind the control drawn for it', () => {
    // The site hides the native control itself and draws its own: the label is
    // what the user sees, and the native control is still what holds the answer.
    const root = mount(`
      <label><input type="radio" name="g" id="g1" style="opacity:0"> Yes</label>
      <label><input type="radio" name="g" id="g2" style="opacity:0"> No</label>
      <input type="checkbox" id="terms" style="opacity:0"><label for="terms">I agree</label>
      <div><select id="country" style="display:none"><option value="">Choose</option><option>Spain</option></select>
        <span class="select2-container" role="combobox">Choose</span></div>
      <div><select id="bare" style="display:none"><option>A</option></select></div>
      <div style="display:none"><label><input type="checkbox" id="gone" style="opacity:0"> Off</label></div>`);
    const cands = collectCandidates(root, { visible: isDisplayed });
    expect(cands.map((c) => c.el.id)).toEqual(['g1', 'terms', 'country']);
    // Its mark goes on what the user sees.
    expect(cands[1].standIn?.tagName).toBe('LABEL');
    expect(cands[2].standIn?.classList.contains('select2-container')).toBe(true);
  });

  it('reads an anti-autofill token as forbidding a box only when the box is about a password', () => {
    // Sites put `new-password` on ordinary boxes to stop the browser's autofill.
    const root = mount(`
      <label for="c">Country</label><input id="c" autocomplete="new-password">
      <label for="city">City</label><input id="city" autocomplete="current-password">
      <label for="pw">Confirm password</label><input id="pw" autocomplete="new-password">
      <input id="u" autocomplete="username">`);
    expect(collectCandidates(root, { visible: isDisplayed }).map((c) => c.el.id)).toEqual(['c', 'city']);
  });

  it('is not kept out of a form by a password box nobody can see', () => {
    const root = mount(`
      <form><input id="email" type="email"><div style="display:none"><input type="password"></div></form>`);
    expect(collectCandidates(root, { visible: isDisplayed }).map((c) => c.el.id)).toEqual(['email']);
  });

  it('in a form that is the whole page, leaves only the login block alone', () => {
    // ASP.NET wraps the whole page in one <form>, a header login included.
    const root = mount(`
      <form>
        <header><div class="login"><input id="user" type="email"><input type="password" id="p"></div></header>
        <main><label for="fn">First name</label><input id="fn"><label for="em">Email</label><input id="em" type="email"></main>
      </form>`);
    expect(collectCandidates(root, { visible: isDisplayed }).map((c) => c.el.id)).toEqual(['fn', 'em']);
  });

  it('counts only the tick boxes on show when deciding a box is one of a group', () => {
    // A responsive page with a second, hidden copy of the form: still one box.
    const root = mount(`
      <input type="checkbox" name="agree" id="a1">
      <div style="display:none"><input type="checkbox" name="agree" id="a2"></div>`);
    expect(collectCandidates(root, { visible: isDisplayed }).map((c) => c.el.id)).toEqual(['a1']);
  });

  it('reads the forms inside web components, in page order, with the setting on', () => {
    const root = mount('<input id="before"><my-form id="host"></my-form><input id="after">');
    const shadow = document.getElementById('host')!.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <label for="fn">First name</label><input id="fn">
      <input type="radio" name="g" id="y"><input type="radio" name="g" id="n">`;
    expect(collectCandidates(root, { visible: isDisplayed, deep: true }).map((c) => c.el.id))
      .toEqual(['before', 'fn', 'y', 'after']);
    // A radio group inside the component is its own group.
    expect(collectCandidates(root, { visible: isDisplayed, deep: true })[2].group?.map((r) => r.id)).toEqual(['y', 'n']);
    expect(collectCandidates(root, { visible: isDisplayed }).map((c) => c.el.id)).toEqual(['before', 'after']);
  });

  it('never reads into our own UI\'s shadow roots', () => {
    const root = mount('<div id="chromium-filler-modal-host"></div><input id="page">');
    document.getElementById('chromium-filler-modal-host')!.attachShadow({ mode: 'open' }).innerHTML = '<input id="mine">';
    expect(collectCandidates(root, { visible: isDisplayed, deep: true }).map((c) => c.el.id)).toEqual(['page']);
  });

  it('takes the dropdowns a site drew, with the setting on', () => {
    const root = mount(`
      <span id="cl">Country</span>
      <button id="country" type="button" aria-haspopup="listbox" aria-labelledby="cl country">Select…</button>
      <label for="loc">Location</label><input id="loc" role="combobox" aria-autocomplete="list">
      <label for="plain">City</label><input id="plain">
      <div class="select2"><select id="native"><option>A</option></select>
        <span id="s2" role="combobox" aria-haspopup="listbox">A</span></div>`);
    const on = collectCandidates(root, { visible: isDisplayed, dropdowns: true });
    expect(on.map((c) => [c.el.id, c.kind, !!c.dropdown])).toEqual([
      ['country', 'listbox', false], ['loc', 'text', true], ['plain', 'text', false], ['native', 'select', false],
    ]);
    // Its own words are what it shows now, never its question.
    expect(on[0].question).toBe('Country');
    const off = collectCandidates(root, { visible: isDisplayed });
    expect(off.map((c) => [c.el.id, !!c.dropdown])).toEqual([['loc', false], ['plain', false], ['native', false]]);
  });

  it('never offers our own UI', () => {
    const root = mount('<div id="chromium-filler-modal-host"><input id="mine"></div><input id="page">');
    expect(collectCandidates(root, { visible: isDisplayed }).map((c) => c.el.id)).toEqual(['page']);
  });
});

describe('classify — built-in heuristics', () => {
  it('detects email and phone by id with high confidence', () => {
    const by = byField(run(mount('<input id="email"><input id="phone">')));
    expect(idOf(by.get('email'))).toBe('email');
    expect(by.get('email')?.confidence).toBe('high');
    expect(idOf(by.get('phone'))).toBe('phone');
  });

  it('detects by label text and by autocomplete', () => {
    const by = byField(run(mount('<label for="x1">Phone number</label><input id="x1"><input id="q" autocomplete="email">')));
    expect(idOf(by.get('phone'))).toBe('x1');
    expect(idOf(by.get('email'))).toBe('q');
  });

  it('treats a placeholder-only match as low confidence', () => {
    expect(byField(run(mount('<input placeholder="Email address">'))).get('email')?.confidence).toBe('low');
  });

  it('treats the words written above the box as low confidence', () => {
    const rows = run(mount('<div><div>First name</div><div><input id="a"></div></div>'));
    expect(rows[0]).toMatchObject({ field: 'firstName', confidence: 'low' });
  });

  it('assigns first/last to their own inputs and never one input to two fields', () => {
    const by = byField(run(mount('<input id="first_name"><input id="last_name">')));
    expect(idOf(by.get('firstName'))).toBe('first_name');
    expect(idOf(by.get('lastName'))).toBe('last_name');
    expect(by.has('fullName')).toBe(false);
  });

  it('detects separator-free attribute names', () => {
    const by = byField(run(mount('<input name="firstname"><input name="lastname"><input name="emailaddress">')));
    expect(by.get('firstName')?.cand.el.getAttribute('name')).toBe('firstname');
    expect(by.get('email')?.cand.el.getAttribute('name')).toBe('emailaddress');
  });

  it('reports an input nothing recognises as a row to teach', () => {
    const rows = run(mount('<label for="h">How did you hear about us?</label><input id="h">'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: 'none', confidence: 'none' });
    expect(rows[0].field).toBeUndefined();
    expect(rows[0].cand.question).toBe('How did you hear about us?');
  });

  it('a field claimed by an earlier sweep is not claimed twice', () => {
    const root = mount('<input id="email">');
    const all = collectCandidates(root, { visible: isDisplayed });
    const rows = classify(all, all, { profile: EMPTY, lessons: [], host: 'a', claimed: new Set(['email']) });
    expect(rows[0].field).toBeUndefined();
  });
});

describe('classify — uploads', () => {
  it('a file input labelled as a CV, high; a lone unlabelled one, low', () => {
    expect(byField(run(mount('<label for="cv">Upload your CV / Resume</label><input id="cv" type="file">'))).get('resume')?.confidence).toBe('high');
    document.body.innerHTML = '';
    expect(byField(run(mount('<input type="file">'))).get('resume')?.confidence).toBe('low');
  });

  it('the CV\'s fallback passes over an upload that takes no document — a photo box', () => {
    const by = byField(run(mount('<input id="photo" type="file" accept="image/*"><input id="any" type="file">')));
    expect(idOf(by.get('resume'))).toBe('any');
    document.body.innerHTML = '';
    expect(byField(run(mount('<input type="file" accept=".jpg,.png">'))).has('resume')).toBe(false);
    document.body.innerHTML = '';
    expect(idOf(byField(run(mount('<input id="d" type="file" accept=".docx">'))).get('resume'))).toBe('d');
  });

  it('matches an accented "Résumé" label', () => {
    expect(idOf(byField(run(mount('<label for="cv">Résumé (PDF)</label><input id="cv" type="file">'))).get('resume'))).toBe('cv');
  });

  it('takes each of two labelled uploads, and never falls back onto the cover letter', () => {
    const by = byField(run(mount(`
      <label for="cv">Résumé</label><input id="cv" type="file">
      <label for="cl">Cover letter</label><input id="cl" type="file">`)));
    expect(idOf(by.get('resume'))).toBe('cv');
    expect(idOf(by.get('coverLetter'))).toBe('cl');
    document.body.innerHTML = '';
    expect(byField(run(mount('<input type="file">'))).has('coverLetter')).toBe(false);
  });

  it('still prefers a textarea for the cover letter when the page offers one', () => {
    const by = byField(run(mount(`
      <label for="clt">Cover letter</label><textarea id="clt"></textarea>
      <label for="cv">Résumé</label><input id="cv" type="file">`)));
    expect(idOf(by.get('coverLetter'))).toBe('clt');
    expect(idOf(by.get('resume'))).toBe('cv');
  });
});

describe('classify — the user\'s own fields', () => {
  const profile: Profile = {
    values: {},
    keywords: { firstName: ['christian name'] },
    customFields: [
      { id: 'c_exp', label: 'Years of experience', kind: 'text', value: '7', keywords: [] },
      { id: 'c_visa', label: 'Sponsorship', kind: 'yesNo', value: 'No', keywords: [] },
    ],
  };

  it('matches a custom field by its label, as a phrase in the question', () => {
    const rows = run(mount('<label for="a">How many years of experience do you have?</label><input id="a">'), { profile });
    expect(rows[0]).toMatchObject({ field: 'c_exp', source: 'keyword', confidence: 'high' });
  });

  it('matches a radio group by its legend', () => {
    const rows = run(mount(`
      <fieldset><legend>Do you require sponsorship?</legend>
        <label><input type="radio" name="s" value="y"> Yes</label>
        <label><input type="radio" name="s" value="n"> No</label></fieldset>`), { profile });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ field: 'c_visa', confidence: 'high' });
  });

  it('a wording the user added to a built-in field beats the guesses', () => {
    const rows = run(mount('<label for="a">Christian name</label><input id="a">'), { profile });
    expect(rows[0]).toMatchObject({ field: 'firstName', source: 'keyword' });
  });
});

describe('classify — lessons', () => {
  const lesson = (over: Partial<Lesson>): Lesson => ({
    id: 'l1', signature: { question: 'given name', kind: 'text' }, target: { field: 'firstName' },
    label: 'Given name', createdAt: 0, hits: 0, ...over,
  });

  it('a lesson decides the input, on any site', () => {
    const rows = run(mount('<label for="a">Given name</label><input id="a">'), { lessons: [lesson({})], host: 'other.test' });
    expect(rows[0]).toMatchObject({ field: 'firstName', source: 'lesson', confidence: 'high', lessonId: 'l1' });
  });

  it('a lesson outranks the heuristics', () => {
    const rows = run(mount('<label for="a">Email</label><input id="a">'), {
      lessons: [lesson({ signature: { question: 'email', kind: 'text' }, target: { field: 'c_work' } })],
    });
    expect(rows[0]).toMatchObject({ field: 'c_work', source: 'lesson' });
  });

  it('an ignore lesson takes the input out of the report', () => {
    const rows = run(mount('<label for="a">Middle name</label><input id="a">'), {
      lessons: [lesson({ signature: { question: 'middle name', kind: 'text' }, target: { ignore: true } })],
    });
    expect(rows[0].ignored).toBe(true);
  });

  it('two inputs one lesson cannot tell apart are both left for the user', () => {
    const rows = run(mount(`
      <label for="a">Name</label><input id="a">
      <label for="b">Name</label><input id="b">`), {
      lessons: [lesson({ signature: { question: 'name', kind: 'text' }, target: { field: 'fullName' } })],
    });
    expect(rows.map((r) => r.field)).toEqual([undefined, undefined]);
  });

  it('a lesson that carries its section fills only its own input', () => {
    const rows = run(mount(`
      <fieldset><legend>Reference 1</legend><label for="a">Name</label><input id="a"></fieldset>
      <fieldset><legend>Reference 2</legend><label for="b">Name</label><input id="b"></fieldset>`), {
      lessons: [lesson({ signature: { question: 'name', kind: 'text', section: 'reference 1' }, target: { field: 'c_ref' } })],
    });
    expect(rows[0].field).toBe('c_ref');
    expect(rows[1].field).not.toBe('c_ref');
  });
});

describe('classify — additional information', () => {
  it('fills Lever\'s box: a textarea named "comments", labelled "Additional information"', () => {
    const root = mount(`
      <label for="cover">Additional information</label>
      <textarea id="cover" name="comments" placeholder="Add a cover letter or anything else you want to share."></textarea>`);
    const r = byField(run(root)).get('additionalInfo');
    expect(idOf(r)).toBe('cover');
    expect(r?.confidence).toBe('high');
  });

  it('knows the other wordings forms end on', () => {
    for (const label of ['Additional comments', 'Is there anything else you would like us to know?', 'Other information']) {
      const root = mount(`<label for="t">${label}</label><textarea id="t"></textarea>`);
      expect(byField(run(root)).get('additionalInfo')?.confidence, label).toBe('high');
      document.body.innerHTML = '';
    }
  });

  it('fills a one-line box too — some forms ask for comments in one', () => {
    const root = mount('<label for="c">Comments</label><input id="c" name="comments">');
    expect(byField(run(root)).get('additionalInfo')?.confidence).toBe('high');
  });

  it('leaves a blog\'s comment box and a contact form\'s message alone', () => {
    const root = mount(`
      <label for="comment">Comment</label><textarea id="comment" name="comment"></textarea>
      <label for="msg">Message</label><textarea id="msg" name="message"></textarea>`);
    expect(byField(run(root)).get('additionalInfo')).toBeUndefined();
  });
});

describe('classify — the two phone numbers', () => {
  const phoneOf = (html: string) => {
    const rows = byField(run(mount(html)));
    return { intl: idOf(rows.get('phone')), local: idOf(rows.get('phoneLocal')) };
  };

  it('a box that only says phone takes the international number', () => {
    expect(phoneOf('<label for="p">Phone</label><input id="p" type="tel">')).toEqual({ intl: 'p', local: undefined });
    expect(phoneOf('<label for="p">Mobile number</label><input id="p">')).toEqual({ intl: 'p', local: undefined });
    expect(phoneOf('<label for="p">International phone number</label><input id="p">')).toEqual({ intl: 'p', local: undefined });
  });

  it('a box that says local or national takes the local number', () => {
    for (const label of ['Local phone number', 'Phone (local)', 'Mobile number, national format']) {
      expect(phoneOf(`<label for="p">${label}</label><input id="p" name="phone">`), label).toEqual({ intl: undefined, local: 'p' });
      document.body.innerHTML = '';
    }
  });

  it('autocomplete says which: tel is international, tel-national is local', () => {
    expect(phoneOf(`
      <input id="a" autocomplete="tel"><input id="b" autocomplete="tel-national">`)).toEqual({ intl: 'a', local: 'b' });
  });

  it('a form asking for both gets both', () => {
    expect(phoneOf(`
      <label for="a">Phone</label><input id="a">
      <label for="b">Local phone</label><input id="b">`)).toEqual({ intl: 'a', local: 'b' });
  });
});

describe('classify — names in two scripts', () => {
  /** id -> field for every recognised row. */
  const fields = (html: string, opts: { profile?: Profile; lessons?: Lesson[]; latinNames?: boolean } = {}) =>
    Object.fromEntries(run(mount(html), opts).filter((r) => r.field).map((r) => [idOf(r), r.field!]));
  const both: Profile = {
    ...EMPTY,
    values: {
      firstName: 'אדה', lastName: 'לאבלייס', fullName: 'אדה לאבלייס',
      firstNameLatin: 'Ada', lastNameLatin: 'Lovelace', fullNameLatin: 'Ada Lovelace',
    },
  };

  it('a box that says English or Latin takes the Latin name, whatever the profile holds', () => {
    expect(fields(`
      <label for="a">First name (in English)</label><input id="a">
      <label for="b">Last name in Latin letters</label><input id="b">
      <label for="c">Full name (English)</label><input id="c">`)).toEqual({
      a: 'firstNameLatin', b: 'lastNameLatin', c: 'fullNameLatin',
    });
  });

  it('"Name in English" is the full name in Latin', () => {
    expect(fields('<label for="a">Name in English</label><input id="a">')).toEqual({ a: 'fullNameLatin' });
    document.body.innerHTML = '';
    expect(fields('<label for="a">English name</label><input id="a">')).toEqual({ a: 'fullNameLatin' });
  });

  it('a given-name box that says English is the Latin first name', () => {
    expect(fields('<label for="a">First name (English)</label><input id="a" autocomplete="given-name">'))
      .toEqual({ a: 'firstNameLatin' });
  });

  it('a plain box with no Latin name kept is the name, as before', () => {
    expect(fields('<label for="a">First name</label><input id="a" autocomplete="given-name">')).toEqual({ a: 'firstName' });
  });

  it('a plain box in Latin letters takes the Latin name when one is kept', () => {
    expect(fields(`
      <label for="a">First name</label><input id="a">
      <label for="b">Last name</label><input id="b">
      <label for="c">Full name</label><input id="c">`, { profile: both })).toEqual({
      a: 'firstNameLatin', b: 'lastNameLatin', c: 'fullNameLatin',
    });
  });

  it('with the setting off, a plain box takes the name', () => {
    expect(fields('<label for="a">First name</label><input id="a">', { profile: both, latinNames: false }))
      .toEqual({ a: 'firstName' });
  });

  it('a box asked in another script takes the name, never the Latin one', () => {
    expect(fields('<label for="a">שם פרטי</label><input id="a" name="firstName">', { profile: both }))
      .toEqual({ a: 'firstName' });
  });

  it('a form asking for both gets both', () => {
    expect(fields(`
      <label for="a">First name</label><input id="a">
      <label for="b">First name (English)</label><input id="b">`, { profile: both })).toEqual({
      a: 'firstName', b: 'firstNameLatin',
    });
  });

  it('a lesson is never switched', () => {
    const lesson: Lesson = {
      id: 'l1', signature: { question: 'first name', kind: 'text' }, target: { field: 'firstName' },
      label: 'First name', createdAt: 0, hits: 0,
    };
    expect(fields('<label for="a">First name</label><input id="a">', { profile: both, lessons: [lesson] }))
      .toEqual({ a: 'firstName' });
  });

  it('English elsewhere in the form is not a name', () => {
    expect(fields('<label for="a">English level</label><input id="a">')).toEqual({});
  });
});

describe('classify — a phone number split across boxes', () => {
  /** id -> [field, confidence] for every recognised row. */
  const parts = (
    html: string, opts: { splitPhones?: boolean; lessons?: Lesson[]; profile?: Profile } = {},
  ): Record<string, [string, string]> =>
    Object.fromEntries(run(mount(html), opts).filter((r) => r.field).map((r) => [idOf(r), [r.field!, r.confidence]]));

  const DIAL = `<option value="">Code</option><option value="IL">Israel (+972)</option>
    <option value="US">United States (+1)</option><option value="GB">United Kingdom (+44)</option>`;

  it('a dial-code list and a box: the code, and the number after it', () => {
    expect(parts(`
      <label for="n">Full name</label><input id="n">
      <div class="field"><label for="c">Phone</label>
        <select id="c">${DIAL}</select><input id="p" type="tel" name="phone"></div>`)).toEqual({
      n: ['fullName', 'high'],
      c: ['phoneCountryCode', 'high'],
      p: ['phoneAfterCode', 'high'],
    });
  });

  it('a list of country names beside the number, under phone words, is the dial code', () => {
    const NAMES = '<option value="">—</option><option>Ireland</option><option>Israel</option><option>Italy</option>';
    expect(parts(`
      <div class="field"><label for="c">Phone</label>
        <select id="c">${NAMES}</select><input id="p" type="tel" name="phone"></div>`)).toEqual({
      c: ['phoneCountryCode', 'high'],
      p: ['phoneAfterCode', 'high'],
    });
    // Without phone words a list of countries is the Country.
    expect(parts(`<div><label for="c">Country</label><select id="c">${NAMES}</select></div>`).c?.[0]).toBe('country');
  });

  it('a dial-code list labelled "Country" is still the dial code, not the country', () => {
    expect(parts(`
      <div><label for="c">Country</label><select id="c">${DIAL}</select>
      <label for="p">Phone number</label><input id="p"></div>`)).toEqual({
      c: ['phoneCountryCode', 'high'],
      p: ['phoneAfterCode', 'high'],
    });
  });

  it('a prefix list and a box: the prefix, and the rest', () => {
    expect(parts(`
      <div><label for="x">Mobile</label>
        <select id="x"><option value="">—</option><option>050</option><option>052</option><option>054</option></select>
        <input id="r" maxlength="7"></div>`)).toEqual({
      x: ['phonePrefix', 'high'],
      r: ['phoneAfterPrefix', 'high'],
    });
  });

  it('three boxes the size of a US number: area code, exchange and line', () => {
    expect(parts(`
      <div><label for="a">Phone</label>
        <input id="a" maxlength="3"> <input id="b" maxlength="3"> <input id="c" maxlength="4"></div>`)).toEqual({
      a: ['phonePrefix', 'high'],
      b: ['phoneLocalPrefix', 'high'],
      c: ['phoneLocalSuffix', 'high'],
    });
  });

  it('a code, a prefix and the rest', () => {
    expect(parts(`
      <div><label for="c">Phone</label><select id="c">${DIAL}</select>
        <input id="a" maxlength="3"><input id="r"></div>`)).toEqual({
      c: ['phoneCountryCode', 'high'],
      a: ['phonePrefix', 'high'],
      r: ['phoneAfterPrefix', 'high'],
    });
  });

  it('names and autocomplete say which part, wherever the boxes sit', () => {
    expect(parts(`
      <input id="c" name="phone_country_code">
      <input id="a" autocomplete="tel-area-code">
      <input id="l" autocomplete="tel-local">`)).toEqual({
      c: ['phoneCountryCode', 'high'],
      a: ['phonePrefix', 'high'],
      l: ['phoneAfterPrefix', 'high'],
    });
  });

  it('a whole number that mentions its parts is still the whole number', () => {
    expect(parts('<label for="p">Phone number (include area code)</label><input id="p">')).toEqual({ p: ['phone', 'high'] });
    document.body.innerHTML = '';
    expect(parts('<label for="p">Phone (with country code)</label><input id="p">')).toEqual({ p: ['phone', 'high'] });
  });

  it('two whole numbers side by side are two numbers, not one in parts', () => {
    expect(parts(`
      <div><label for="a">Phone</label><input id="a"><label for="b">Mobile</label><input id="b"></div>`)).toEqual({
      a: ['phone', 'high'],
    });
  });

  it('a name prefix and an ISO country code are not phone parts', () => {
    expect(parts(`
      <label for="t">Name prefix</label><select id="t"><option>Mr</option><option>Ms</option></select>
      <label for="i">Country code</label><input id="i" maxlength="2">`)).toEqual({ i: ['country', 'high'] });
  });

  it('a short box beside the number that is something else breaks no number', () => {
    expect(parts(`
      <div><label for="z">Apt</label><input id="z" name="address_apt" maxlength="4">
      <label for="p">Phone</label><input id="p"></div>`)).toMatchObject({ p: ['phone', 'high'] });
  });

  it('boxes that share a container with the rest of the form are not grouped: it fails closed', () => {
    const got = parts(`
      <label for="n">Full name</label><input id="n">
      <label for="a">Phone</label><input id="a" maxlength="3"><input id="b" maxlength="3"><input id="c" maxlength="4">`);
    expect(got.a?.[0]).not.toBe('phone');
    expect(got.b).toBeUndefined();
  });

  it('a group shape it does not know fills none of it', () => {
    const got = parts(`<div><label for="a">Phone</label><input id="a" maxlength="2"><input id="b" maxlength="2">
      <input id="c" maxlength="2"><input id="d" maxlength="2"><input id="e" maxlength="2"></div>`);
    expect(Object.values(got).every(([, conf]) => conf !== 'high')).toBe(true);
  });

  it('a group is filled whole or not at all: a part that will not go in holds back the rest', () => {
    const US = `<div><label for="a">Phone</label><input id="a" maxlength="3"><input id="b" maxlength="3"><input id="c" maxlength="4"></div>`;
    // A UK local number splits 020 · 7946 · 0958, and 7946 does not fit a 3-digit box.
    const mixed: Profile = { ...EMPTY, values: { phone: '+1 555 123 4567', phoneLocal: '020 7946 0958' } };
    expect(Object.values(parts(US, { profile: mixed })).map(([, c]) => c)).toEqual(['low', 'low', 'low']);
    document.body.innerHTML = '';
    const us: Profile = { ...EMPTY, values: { phone: '+1 (555) 123-4567' } };
    expect(Object.values(parts(US, { profile: us })).map(([, c]) => c)).toEqual(['high', 'high', 'high']);
  });

  it('a dial-code list without the user\'s code holds back the number after it', () => {
    const html = `<div><label for="c">Phone</label><select id="c"><option value="">Code</option>
      <option>France (+33)</option><option>Germany (+49)</option></select><input id="p" type="tel"></div>`;
    const il: Profile = { ...EMPTY, values: { phone: '+972 54-123-4567' } };
    expect(parts(html, { profile: il })).toEqual({ c: ['phoneCountryCode', 'low'], p: ['phoneAfterCode', 'low'] });
  });

  it('with the setting off, nothing is read as a part', () => {
    expect(parts(`
      <div><label for="c">Phone</label><select id="c">${DIAL}</select><input id="p" type="tel" name="phone"></div>`,
    { splitPhones: false })).toEqual({ p: ['phone', 'high'] });
  });

  it('a lesson on one box still decides that box', () => {
    const html = `<div><label for="c">Phone</label><select id="c">${DIAL}</select><input id="p" type="tel" name="phone"></div>`;
    const all = collectCandidates(mount(html), { visible: isDisplayed });
    const lesson: Lesson = {
      id: 'l1', signature: uniqueSignature(all.map((c) => c.parts), 1, 'a.test'), target: { field: 'phoneLocal' },
      label: 'Phone', createdAt: 0, hits: 0,
    };
    document.body.innerHTML = '';
    const got = parts(html, { lessons: [lesson] });
    expect(got.p).toEqual(['phoneLocal', 'high']);
    expect(got.c).toEqual(['phoneCountryCode', 'high']);
  });

  it('a box with no words of its own is titled by the group in the report', () => {
    const rows = run(mount(`<div><label for="c">Phone</label><select id="c">${DIAL}</select><input id="p"></div>`));
    const p = rows.find((r) => idOf(r) === 'p')!;
    expect(p.question).toBe('Phone');
  });
});
