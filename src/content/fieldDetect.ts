/**
 * Which inputs on a page are ours to consider, and what each of them is.
 *
 * Two steps, kept apart because the engine runs them at different times:
 *
 *   `collectCandidates`  every input on the page that the extension may ever fill —
 *                        and, as importantly, every one it must never touch (login
 *                        forms, search boxes, card numbers, our own UI).
 *   `classify`           what each new candidate is, in a fixed order of authority:
 *                        a lesson the user taught, then the built-in heuristics and
 *                        the user's own keywords, scored together.
 *
 * Confidence: a match on a strong source (autocomplete/id/name/label/aria, a
 * lesson, a keyword the user wrote) is `high` and is filled; a placeholder-only
 * match is `low` — reported, never filled.
 */

import type {
  FieldId, FieldKey, InputKind, Lesson, MatchConfidence, MatchSource, PhonePartKey, Profile,
} from '../shared/types';
import {
  FIELD_EXCLUDES, FIELD_KEYWORDS, FIELD_KINDS, FIELD_REQUIRES, AUTOCOMPLETE_MAP, TEXT_FIELDS, normalizeAttr,
} from '../shared/fieldKeys';
import { fingerprint, inputKind, questionText, radioGroup } from '../shared/questionText';
import { lessonFor, signatureParts, type SignatureParts } from '../shared/inputSignature';
import { fieldValue, keywordMatch } from '../shared/profileFields';
import { PHONE_PART_KEYS, dialCodeOf, isPhonePart } from '../shared/phoneParts';
import { LATIN_NAME, hasLetters, isLatinScript, isNameKey } from '../shared/nameScript';
import { isRendered } from '../shared/visible';
import { isExtensionUi } from './extensionUi';
import { deepQueryAll } from './deepDom';
import { LIST_BUTTON_SELECTOR, isCombobox } from '../shared/widgets';
import { countryOf } from '../shared/countries';
import { fits } from './fill';
import { takesDocuments } from '../shared/docType';

/** One input the engine may fill. A radio group is one candidate, keyed on its first radio. */
export interface Candidate {
  el: HTMLElement;
  /** The whole group, for a radio. */
  group?: HTMLInputElement[];
  /**
   * What the user sees in its place, when the site hid the native control itself and
   * drew its own: the label of a restyled radio or tick box, the widget beside a
   * select a library enhanced. Its outline and name chip go there.
   */
  standIn?: HTMLElement;
  /** A typeahead: a box whose answer is picked from the list it opens (`isCombobox`). */
  dropdown?: boolean;
  kind: InputKind;
  /** What it asks, as the page words it — the row's title in the report. */
  question: string;
  parts: SignatureParts;
}

export interface CollectOptions {
  /** "Can the user see it?" — injectable because jsdom has no layout. */
  visible?: (el: HTMLElement) => boolean;
  /**
   * Candidates already read on an earlier sweep. Reading a question and a section
   * walks the DOM around every input, and the engine sweeps the same page many
   * times; an input's words do not change between sweeps often enough to pay that.
   */
  known?: WeakMap<Element, Candidate>;
  /** Read inside web components' shadow roots too (`readWebComponents`). */
  deep?: boolean;
  /** Take the dropdowns a site drew: list buttons, and typeaheads as such (`fillDropdowns`). */
  dropdowns?: boolean;
  /** Take a group of tick boxes as one question (`learnTickBoxes`). Off: left alone. */
  tickGroups?: boolean;
}

/**
 * Autocomplete tokens that mark an input as somebody else's business: card
 * details, one-time codes, a login's username. Filling any of them with profile
 * data is wrong on every site in the world.
 */
const FORBIDDEN_AUTOCOMPLETE = /\b(cc-[a-z-]+|one-time-code|username|webauthn)\b/;
/**
 * The password tokens — which sites also put on ordinary boxes ("Country",
 * "City") to keep the browser's own autofill out. They forbid a box only when
 * the box's own words are about a password.
 */
const PASSWORD_AUTOCOMPLETE = /\b(current-password|new-password)\b/;
const PASSWORD_WORDS = /(?:^|[^a-z])(?:pass(?:word|wd|phrase|wort)?|pwd)(?:[^a-z]|$)|סיסמ|kennwort|mot de passe|contraseña|senha|пароль/i;

const CONTROL_SELECTOR = 'input, select, textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';

/** A page's landmarks — a form holding them is the whole page, not one form. */
const LANDMARKS = 'header, nav, main, footer, aside, [role="banner"], [role="navigation"], [role="main"], '
  + '[role="contentinfo"], [role="complementary"]';
/** How many controls a login's own block may hold before it is the page's form. */
const LOGIN_BLOCK_MAX = 8;

/**
 * The block a password box sits in: up from it while the block holds a login's
 * worth of controls, and no further than a landmark (a header's login stops at the
 * header) or the form itself.
 */
function loginBlock(pw: HTMLElement, form: HTMLElement): Element {
  let block: Element = pw.parentElement ?? pw;
  while (block !== form && !block.matches(LANDMARKS)) {
    const up = block.parentElement;
    if (!up || up === form || up.querySelectorAll(CONTROL_SELECTOR).length > LOGIN_BLOCK_MAX) break;
    block = up;
  }
  return block;
}

/**
 * Inside something that is not an application form: a form with a password box
 * on show (login, sign-up), or a search. The engine runs on every site, so this is
 * what keeps it out of the forms that are none of its business.
 *
 * A password box nobody can see does not count (a collapsed "create an account"
 * section). And in a form that is the whole page — ASP.NET wraps everything in one
 * `<form>`, the header's login included — only the login's own block is left alone.
 */
function inForbiddenForm(el: HTMLElement, visible: (el: HTMLElement) => boolean): boolean {
  if (el.closest('[role="search"], search')) return true;
  const form = el.closest('form');
  if (!form) return false;
  if (form.getAttribute('role') === 'search') return true;
  const passwords = Array.from(form.querySelectorAll<HTMLElement>('input[type="password"]')).filter(visible);
  if (passwords.length === 0) return false;
  if (!form.querySelector(LANDMARKS)) return true;
  return passwords.some((pw) => loginBlock(pw, form).contains(el));
}

function isUsable(el: HTMLElement): boolean {
  if ((el as HTMLInputElement).disabled || (el as HTMLInputElement).readOnly) return false;
  if (el.getAttribute('aria-disabled') === 'true' || el.getAttribute('aria-readonly') === 'true') return false;
  const ac = (el.getAttribute('autocomplete') ?? '').toLowerCase();
  if (FORBIDDEN_AUTOCOMPLETE.test(ac)) return false;
  if (PASSWORD_AUTOCOMPLETE.test(ac)) {
    const words = [
      el.id, el.getAttribute('name'), el.getAttribute('placeholder'), el.getAttribute('aria-label'), questionText(el),
    ].join(' ');
    if (PASSWORD_WORDS.test(words)) return false;
  }
  return true;
}

/** Native controls a site restyles by hiding them and drawing its own. */
const RESTYLED = new Set<InputKind>(['radio', 'checkbox', 'select']);
/** The widget a select library draws beside the select it hides. */
const SELECT_WIDGET = '[role="combobox"], [role="button"], [aria-haspopup], .select2-container, .select2, '
  + '.chosen-container, .bootstrap-select, .nice-select, .selectize-control, .choices, .ts-wrapper, .dropdown-toggle';

/** A tick box's or radio's label on show — what the user presses instead. */
function shownLabel(box: HTMLInputElement, visible: (el: HTMLElement) => boolean): HTMLElement | undefined {
  return Array.from(box.labels ?? []).find((l) => visible(l));
}

/**
 * What stands in for a native control hidden *itself* (opacity 0, clipped,
 * `display: none` on the control alone): its label on show, for a radio or tick box;
 * for a select, the widget an enhancement library drew beside it. A control whose
 * whole region is hidden has none, and stays out.
 */
export function standIn(
  el: HTMLElement, kind: InputKind, group: HTMLInputElement[] | undefined, visible: (el: HTMLElement) => boolean,
): HTMLElement | undefined {
  if (kind === 'radio' || kind === 'checkbox') {
    for (const box of group ?? [el as HTMLInputElement]) {
      const label = shownLabel(box, visible);
      if (label) return label;
    }
    return undefined;
  }
  if (kind === 'select') {
    const parent = el.parentElement;
    if (!parent) return undefined;
    return Array.from(parent.children).find((c): c is HTMLElement =>
      c !== el && c instanceof HTMLElement && c.matches(SELECT_WIDGET) && visible(c));
  }
  return undefined;
}

/** Every input on the page the extension may fill, in page order. */
export function collectCandidates(root: ParentNode, opts: CollectOptions = {}): Candidate[] {
  const visible = opts.visible ?? isRendered;
  const out: Candidate[] = [];
  const seenGroups = new Set<HTMLInputElement>();

  const selector = opts.dropdowns ? `${CONTROL_SELECTOR}, ${LIST_BUTTON_SELECTOR}` : CONTROL_SELECTOR;
  const controls = opts.deep ? deepQueryAll(root, selector) : Array.from(root.querySelectorAll(selector));
  for (const node of controls) {
    const el = node as HTMLElement;
    const kind = inputKind(el);
    if (!kind || (kind === 'listbox' && !opts.dropdowns)) continue;
    if (isExtensionUi(el) || !isUsable(el) || inForbiddenForm(el, visible)) continue;
    // A file input is routinely `display: none` behind a styled "Upload CV" button,
    // and is still the control that takes the file. A restyled radio, tick box or
    // select is hidden too, behind what the site drew for it (`standIn`).
    let shownBy: HTMLElement | undefined;
    if (kind !== 'file' && !visible(el)) {
      if (!RESTYLED.has(kind)) continue;
      shownBy = standIn(el, kind, kind === 'radio' ? radioGroup(el as HTMLInputElement) : undefined, visible);
      if (!shownBy) continue;
    }

    const cached = opts.known?.get(el);
    if (cached) {
      if (cached.group) {
        if (seenGroups.has(el as HTMLInputElement)) continue;
        for (const r of cached.group) seenGroups.add(r);
      }
      out.push(cached);
      continue;
    }

    let group: HTMLInputElement[] | undefined;
    if (kind === 'radio') {
      const radio = el as HTMLInputElement;
      if (seenGroups.has(radio)) continue;
      group = radioGroup(radio);
      for (const r of group) seenGroups.add(r);
    }
    let candKind: InputKind = kind;
    if (kind === 'checkbox') {
      // A group of checkboxes is a multiple choice ("Which languages do you speak?"):
      // one question, answered by any number of its boxes — or, with the setting
      // off, left to the user.
      const box = el as HTMLInputElement;
      if (seenGroups.has(box)) continue;
      const scope: ParentNode = box.form ?? (el.getRootNode() as ParentNode);
      // Only the boxes on show: a responsive page's hidden second copy of the form
      // repeats every name, and would make a lone consent box a "group".
      const shown = (b: HTMLInputElement) => b === el || visible(b) || !!shownLabel(b, visible);
      const boxes = box.name
        ? Array.from(scope.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
          .filter((b) => b.name === box.name && (b.form ?? null) === (box.form ?? null) && shown(b) && isUsable(b))
        : [];
      if (boxes.length > 1) {
        if (!opts.tickGroups) continue;
        group = boxes;
        for (const b of boxes) seenGroups.add(b);
        candKind = 'checkboxes';
      }
    }

    out.push({
      el, group, kind: candKind, question: questionText(el, group), parts: signatureParts(el, candKind === 'checkboxes' ? group : undefined),
      ...(shownBy ? { standIn: shownBy } : {}),
      ...(opts.dropdowns && isCombobox(el) ? { dropdown: true } : {}),
    });
  }
  return out;
}

/* ---------------- Scoring ---------------- */

const STRONG_WEIGHT = 5; // >= this => high confidence
const WEIGHT = {
  autocomplete: 10,
  /** A wording the user wrote — their own word outranks every guess but autocomplete. */
  keyword: 8,
  id: 7,
  name: 7,
  label: 6,
  aria: 6,
  /**
   * The question as `questionText` reads it — which, past the label sources already
   * scored above, means the words written *above* the box. Loose evidence: "Tell us
   * about your first project" says "first". So it is `low` on its own — reported,
   * never filled — and the user answering it with a profile value makes it a lesson everywhere.
   */
  question: 4,
  placeholder: 4,
};

/** The text-like kinds the built-in heuristics are written for. */
const HEURISTIC_KINDS = new Set<InputKind>(['text', 'email', 'tel', 'url', 'number', 'date', 'textarea', 'select', 'editable', 'listbox']);

interface Context {
  idN: string;
  nameN: string;
  labelN: string;
  ariaN: string;
  questionN: string;
  placeholderN: string;
  autocompleteTokens: string[];
}

function labelText(el: HTMLElement): string {
  let s = '';
  const labels = (el as HTMLInputElement).labels;
  if (labels) for (const l of Array.from(labels)) s += ' ' + (l.textContent ?? '');
  const ariaLabelledBy = el.getAttribute('aria-labelledby');
  if (ariaLabelledBy) {
    for (const id of ariaLabelledBy.split(/\s+/)) {
      if (id === el.id) continue;
      const root = el.getRootNode() as Document | ShadowRoot;
      const ref = root.getElementById?.(id) ?? el.ownerDocument.getElementById(id);
      if (ref) s += ' ' + (ref.textContent ?? '');
    }
  }
  return s;
}

function contextFor(c: Candidate): Context {
  const el = c.el;
  return {
    idN: normalizeAttr(el.id),
    nameN: normalizeAttr(el.getAttribute('name')),
    labelN: normalizeAttr(labelText(el)),
    ariaN: normalizeAttr(el.getAttribute('aria-label')),
    questionN: normalizeAttr(c.question),
    placeholderN: normalizeAttr(el.getAttribute('placeholder')),
    autocompleteTokens: (el.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/),
  };
}

/** Best (highest-weight) built-in source that matches this field for this input; 0 if none. */
function scoreField(ctx: Context, field: FieldKey): number {
  let best = 0;
  const texts = [ctx.idN, ctx.nameN, ctx.labelN, ctx.ariaN, ctx.questionN, ctx.placeholderN];
  // A field that needs a word ("English" for a Latin name) is out of the running
  // without it — autocomplete included: `given-name` alone is the name as written.
  const requires = FIELD_REQUIRES[field];
  if (requires && !texts.some((text) => text && requires.some((re) => re.test(text)))) return 0;
  const acTokens = AUTOCOMPLETE_MAP[field];
  if (acTokens && acTokens.some((t) => ctx.autocompleteTokens.includes(t))) best = WEIGHT.autocomplete;

  const keywords = FIELD_KEYWORDS[field];
  const sources: Array<[string, number]> = [
    [ctx.idN, WEIGHT.id],
    [ctx.nameN, WEIGHT.name],
    [ctx.labelN, WEIGHT.label],
    [ctx.ariaN, WEIGHT.aria],
    [ctx.questionN, WEIGHT.question],
    [ctx.placeholderN, WEIGHT.placeholder],
  ];
  // Words that say this box is some other field's take it out of the running —
  // but never past an autocomplete token, which is the page's own word.
  const excludes = FIELD_EXCLUDES[field];
  if (excludes && sources.some(([text]) => text && excludes.some((re) => re.test(text)))) return best;
  for (const [text, weight] of sources) {
    if (!text || weight <= best) continue;
    if (keywords.some((re) => re.test(text))) best = weight;
  }
  return best;
}

function confidenceFor(weight: number): MatchConfidence {
  if (weight >= STRONG_WEIGHT) return 'high';
  if (weight > 0) return 'low';
  return 'none';
}

/* ---------------- A phone number in parts ---------------- */

/**
 * What a box looks like as part of a phone number:
 *   `code`   a list of dial codes ("Israel (+972)", "+1");
 *   `prefix` a list of short prefixes ("050", "(02)", "555");
 *   `short`  a box that takes four characters or fewer;
 *   `number` any other text box — big enough for the rest of a number.
 */
type PhoneShape = 'code' | 'prefix' | 'short' | 'number';

const PART_KINDS = new Set<InputKind>(['text', 'tel', 'number', 'select']);
/** Share of a list's options that must look alike for the list to be read by its look. */
const SHAPE_SHARE = 0.6;
const PHONE_WHOLE: readonly FieldKey[] = ['phone', 'phoneLocal'];

function listShape(el: HTMLSelectElement, phoneWords: boolean): PhoneShape | undefined {
  const options = Array.from(el.options).filter((o) => o.value.trim() !== '');
  if (options.length < 2) return undefined;
  const share = (test: (o: HTMLOptionElement) => boolean) => options.filter(test).length / options.length;
  if (share((o) => !!dialCodeOf(o.text) || !!dialCodeOf(o.value)) >= SHAPE_SHARE) return 'code';
  // Countries by name ("Israel", "🇮🇱") under phone words: a dial-code list that
  // shows no codes. Without them, a list of countries is the Country.
  if (phoneWords && share((o) => !!countryOf(o.text) || !!countryOf(o.value)) >= SHAPE_SHARE) return 'code';
  // "050", "(02)", or three digits ("555"). Two bare digits ("54") only under phone
  // words: on its own that is a list of ages or years of experience.
  const prefix = (o: HTMLOptionElement) => {
    const t = o.text.trim();
    return /^\(?0\d{1,3}\)?$/.test(t) || /^\d{3}$/.test(t) || (phoneWords && /^\d{2}$/.test(t));
  };
  if (share(prefix) >= SHAPE_SHARE) return 'prefix';
  return undefined;
}

interface PartMember {
  cand: Candidate;
  shape?: PhoneShape;
  /** The part its own words or autocomplete name, and how strongly. */
  explicit?: { field: PhonePartKey; weight: number };
  /** The strongest evidence that this box is about a phone number at all. */
  phoneWeight: number;
  /** The strongest evidence that it is some other field. */
  otherWeight: number;
}

function partMember(cand: Candidate): PartMember | undefined {
  if (!PART_KINDS.has(cand.kind)) return undefined;
  const ctx = contextFor(cand);
  let explicit: PartMember['explicit'];
  for (const field of PHONE_PART_KEYS) {
    const weight = scoreField(ctx, field);
    if (weight > (explicit?.weight ?? 0)) explicit = { field, weight };
  }
  const phoneWeight = Math.max(explicit?.weight ?? 0, ...PHONE_WHOLE.map((f) => scoreField(ctx, f)));
  const otherWeight = Math.max(0, ...TEXT_FIELDS
    .filter((f) => !isPhonePart(f) && !PHONE_WHOLE.includes(f))
    .map((f) => scoreField(ctx, f)));
  let shape: PhoneShape | undefined;
  if (cand.el instanceof HTMLSelectElement) shape = listShape(cand.el, phoneWeight > 0);
  else {
    const max = (cand.el as HTMLInputElement).maxLength;
    shape = max > 0 && max <= 4 ? 'short' : 'number';
  }
  return { cand, shape, explicit, phoneWeight, otherWeight };
}

const SHAPE_ROLE: Record<string, PhonePartKey> = { code: 'phoneCountryCode', prefix: 'phonePrefix' };

/**
 * The parts a run of boxes stands for, by their looks — or nothing, for a run that
 * is no phone number this knows. Explicit words on a box win for that box.
 */
function partsFor(run: PartMember[]): PhonePartKey[] | undefined {
  const s = run.map((m) => {
    if (m.explicit) return m.explicit.field === 'phoneCountryCode' ? 'code' : m.explicit.field === 'phonePrefix' ? 'prefix' : m.shape;
    return m.shape;
  });
  const lead = (x?: PhoneShape) => x === 'prefix' || x === 'short';
  const rest = (x?: PhoneShape) => x === 'number' || x === 'short';
  let roles: PhonePartKey[] | undefined;
  const [a, b, c, d] = s;
  if (run.length === 2 && a === 'code' && rest(b)) roles = ['phoneCountryCode', 'phoneAfterCode'];
  else if (run.length === 2 && lead(a) && rest(b)) roles = ['phonePrefix', 'phoneAfterPrefix'];
  else if (run.length === 3 && a === 'code' && lead(b) && rest(c)) roles = ['phoneCountryCode', 'phonePrefix', 'phoneAfterPrefix'];
  else if (run.length === 3 && lead(a) && b === 'short' && rest(c)) roles = ['phonePrefix', 'phoneLocalPrefix', 'phoneLocalSuffix'];
  else if (run.length === 4 && a === 'code' && lead(b) && c === 'short' && rest(d)) {
    roles = ['phoneCountryCode', 'phonePrefix', 'phoneLocalPrefix', 'phoneLocalSuffix'];
  }
  if (!roles) return undefined;
  // A box's own words name its part; the looks must agree, or it is not this shape.
  for (let i = 0; i < run.length; i++) {
    const e = run[i].explicit?.field;
    if (e && e !== roles[i] && !(SHAPE_ROLE[s[i] ?? ''] === roles[i])) return undefined;
  }
  return roles;
}

function nearestCommonAncestor(els: HTMLElement[]): Element | null {
  let a: Element | null = els[0].parentElement;
  while (a && !els.every((e) => a!.contains(e))) a = a.parentElement;
  return a;
}

export interface PhoneGroup {
  members: Candidate[];
  roles: PhonePartKey[];
  confidence: MatchConfidence;
  /** The group's question, for a member with none of its own. */
  question: string;
}

/**
 * Runs of 2–4 boxes that are one phone number in parts: a dial-code list and the
 * rest, a prefix and the rest, a US area code, exchange and line.
 *
 * A run counts only when its boxes are alone in their container (the field's own
 * wrapper — a flat form holding every input in one element is left alone, failing
 * closed), when something in it speaks of a phone (its words, or a dial-code list,
 * which can be nothing else), when no box in it is more plainly some other field
 * ("Apt", "Zip"), and when its shape is one `partsFor` knows. Two whole-number boxes
 * ("Phone", "Mobile") have no part shape at all, so they never group.
 */
export function phoneGroups(all: Candidate[]): PhoneGroup[] {
  const members = all.map(partMember);
  const groups: PhoneGroup[] = [];
  for (let i = 0; i < all.length; i++) {
    const first = members[i];
    if (!first || !(first.shape === 'code' || first.shape === 'prefix' || first.shape === 'short' || first.explicit)) continue;
    for (const n of [4, 3, 2]) {
      const run = members.slice(i, i + n);
      if (run.length < n || run.some((m) => !m)) continue;
      const ms = run as PartMember[];
      const anc = nearestCommonAncestor(ms.map((m) => m.cand.el));
      if (!anc || all.filter((c) => anc.contains(c.el)).length !== n) {
        // Boxes that name their parts need no wrapper of their own.
        if (!ms.every((m) => m.explicit && m.explicit.weight >= STRONG_WEIGHT)) continue;
      }
      const roles = partsFor(ms);
      if (!roles) continue;
      const dialList = ms.some((m) => m.shape === 'code');
      const phoneWeight = Math.max(...ms.map((m) => m.phoneWeight));
      if (!dialList && phoneWeight === 0) continue;
      // A box more plainly some other field is that field — but a dial-code list is
      // a dial-code list even under the word "Country".
      if (ms.some((m) => m.shape !== 'code' && !m.explicit && m.otherWeight > m.phoneWeight)) continue;
      const strong = dialList || phoneWeight >= STRONG_WEIGHT;
      groups.push({
        members: ms.map((m) => m.cand),
        roles,
        confidence: strong ? 'high' : 'low',
        question: ms.map((m) => m.cand.question).find((q) => q.trim()) ?? '',
      });
      i += n - 1;
      break;
    }
  }
  return groups;
}

/**
 * Runs of boxes under phone words that look like a number in parts but are no shape
 * `partsFor` knows — five two-digit boxes. Each is left unfilled: a whole number in a
 * part-sized box is the one thing certain to be wrong.
 */
function unknownPartRuns(all: Candidate[], grouped: ReadonlySet<Candidate>): Set<Candidate> {
  const out = new Set<Candidate>();
  for (let i = 0; i < all.length; i++) {
    const m = partMember(all[i]);
    if (!m || grouped.has(all[i]) || m.shape !== 'short' || m.phoneWeight === 0) continue;
    const next = all[i + 1] && !grouped.has(all[i + 1]) ? partMember(all[i + 1]) : undefined;
    if (next?.shape === 'short') { out.add(all[i]); out.add(all[i + 1]); }
  }
  return out;
}

/* ---------------- Classifying ---------------- */

export interface Classified {
  cand: Candidate;
  /** What it is. Absent: not recognised — the user answers it, and it may be learned. */
  field?: FieldId;
  source: MatchSource;
  confidence: MatchConfidence;
  /** The lesson that decided it, for the hit counter. */
  lessonId?: string;
  /** A lesson says to leave this input alone. Never reported, never filled. */
  ignored?: boolean;
  /**
   * The report's title for an input with no words of its own — the second box of a
   * split phone number takes its group's "Phone". Display only: the signature is
   * still the input's own.
   */
  question?: string;
}

export interface ClassifyContext {
  profile: Profile;
  lessons: readonly Lesson[];
  /** The page's host — only consulted for lessons pinned to one site. */
  host: string;
  /** Fields already holding a live input from an earlier sweep of this page. */
  claimed?: ReadonlySet<FieldId>;
  /**
   * Read a phone number split across boxes as its parts (`phoneGroups`). Only `false`
   * turns it off — `settings.splitPhoneNumbers`, read by the Controller alone.
   */
  splitPhones?: boolean;
  /**
   * A plain name box asked in Latin letters takes the Latin spelling, when the
   * profile keeps one (`shared/nameScript.ts`). Only `false` turns it off —
   * `settings.preferLatinNames`, read by the Controller alone.
   */
  latinNames?: boolean;
}

/**
 * The words a box asks in, as written — for its script. The question first; a box
 * whose question has no letters is judged by its label, aria-label or placeholder.
 */
function askedIn(cand: Candidate): string {
  const el = cand.el;
  for (const text of [cand.question, labelText(el), el.getAttribute('aria-label'), el.getAttribute('placeholder')]) {
    if (text && hasLetters(text)) return text;
  }
  return '';
}

/**
 * The fields that can be satisfied by a file input, in the order they get to
 * claim one. Order is the whole rule: a page with one unlabelled upload means
 * the CV, and `resume` takes it before `coverLetter` is even considered.
 *
 * Only `resume` gets that fallback. A cover letter attached to an unlabelled
 * input is the wrong document sent to an employer, so this fails closed and
 * reports the input unrecognised instead.
 */
const UPLOAD_FIELDS: FieldKey[] = ['resume', 'coverLetter'];

/**
 * Decide what each of `fresh` is. `all` is every candidate on the page, fresh or
 * not: a lesson can only be judged unique against the whole page.
 *
 * Authority, highest first:
 *   1. a lesson — the user's own word about this exact input;
 *   2. the built-in heuristics and the user's keywords, scored together so the
 *      strongest evidence wins, one input per field (greedy, like before);
 *   3. for uploads, the CV's fallback onto an unlabelled file input, at `low`.
 */
export function classify(all: Candidate[], fresh: Candidate[], ctx: ClassifyContext): Classified[] {
  const parts = all.map((c) => c.parts);
  const indexOf = new Map(all.map((c, i) => [c, i]));
  const result = new Map<Candidate, Classified>();
  const claimed = new Set<FieldId>(ctx.claimed ?? []);
  const open: Candidate[] = [];

  // 1. Lessons.
  for (const cand of fresh) {
    const lesson = lessonFor(ctx.lessons, parts, indexOf.get(cand)!, ctx.host);
    if (lesson && lesson !== 'ambiguous') {
      if ('ignore' in lesson.target) {
        result.set(cand, { cand, source: 'lesson', confidence: 'none', ignored: true, lessonId: lesson.id });
      } else {
        result.set(cand, { cand, field: lesson.target.field, source: 'lesson', confidence: 'high', lessonId: lesson.id });
        claimed.add(lesson.target.field);
      }
      continue;
    }
    // Two inputs one lesson cannot tell apart: neither is filled, and both are
    // left for the user — without a heuristic guess standing in for the lesson.
    if (lesson === 'ambiguous') {
      result.set(cand, { cand, source: 'none', confidence: 'none' });
      continue;
    }
    open.push(cand);
  }

  // 1b. A phone number split across boxes: each box takes its part, before the
  //     heuristics could give the first box the whole number.
  const splitPhones = ctx.splitPhones !== false;
  if (splitPhones) {
    const fresh = new Set(open);
    const grouped = new Set<Candidate>();
    const country = fieldValue(ctx.profile, 'country');
    for (const g of phoneGroups(all)) {
      // Whole or not at all: half a number in an employer's form is a wrong number.
      // When the user's number has parts, and one of them has no value or will not
      // go in its box, the group is reported for the user and none of it is filled.
      const values = g.roles.map((field) => fieldValue(ctx.profile, field));
      const goesIn = g.members.map((cand, i) => values[i] !== undefined && fits(cand.el, values[i]!, { field: g.roles[i], country }));
      const confidence = values.some((v) => v !== undefined) && goesIn.includes(false) ? 'low' : g.confidence;
      g.members.forEach((cand, i) => {
        grouped.add(cand);
        if (!fresh.has(cand)) return;
        const field = g.roles[i];
        const question = cand.question.trim() ? undefined : g.question || undefined;
        if (claimed.has(field)) {
          result.set(cand, { cand, source: 'none', confidence: 'none', ...(question ? { question } : {}) });
          return;
        }
        result.set(cand, { cand, field, source: 'heuristic', confidence, ...(question ? { question } : {}) });
        claimed.add(field);
      });
    }
    for (const cand of unknownPartRuns(all, grouped)) {
      if (fresh.has(cand) && !result.has(cand)) result.set(cand, { cand, source: 'none', confidence: 'none' });
    }
  }

  // 2. Heuristics and keywords, scored together.
  interface Pair { field: FieldId; cand: Candidate; weight: number; source: MatchSource }
  const pairs: Pair[] = [];
  for (const cand of open) {
    if (cand.kind === 'file' || result.has(cand)) continue;
    const kw = keywordMatch(ctx.profile, fingerprint(cand.question));
    if (kw) pairs.push({ field: kw, cand, weight: WEIGHT.keyword, source: 'keyword' });
    if (!HEURISTIC_KINDS.has(cand.kind)) continue;
    const c = contextFor(cand);
    for (const field of TEXT_FIELDS) {
      if (!splitPhones && isPhonePart(field)) continue;
      const kinds = FIELD_KINDS[field];
      if (kinds && !kinds.includes(cand.kind)) continue;
      const weight = scoreField(c, field);
      if (weight > 0) pairs.push({ field, cand, weight, source: 'heuristic' });
    }
  }
  const order = new Map(all.map((c, i) => [c, i]));
  pairs.sort((a, b) => b.weight - a.weight || order.get(a.cand)! - order.get(b.cand)!);
  for (const p of pairs) {
    if (claimed.has(p.field) || result.has(p.cand)) continue;
    result.set(p.cand, { cand: p.cand, field: p.field, source: p.source, confidence: confidenceFor(p.weight) });
    claimed.add(p.field);
  }

  // 2b. A plain name box asked in Latin letters takes the Latin spelling, if the
  //     user keeps one and no box that says "English" took it already. Only a guess
  //     is switched — a lesson or the user's own wording is their word — and only
  //     towards Latin: a local form keeps the name as written, even an empty one.
  if (ctx.latinNames !== false) {
    for (const [cand, row] of result) {
      if (row.source !== 'heuristic' || !row.field || !isNameKey(row.field)) continue;
      const latin = LATIN_NAME[row.field];
      if (claimed.has(latin) || fieldValue(ctx.profile, latin) === undefined) continue;
      if (!isLatinScript(askedIn(cand))) continue;
      claimed.delete(row.field);
      claimed.add(latin);
      result.set(cand, { ...row, field: latin });
    }
  }

  // 3. Uploads — every *named* input is claimed before the CV's fallback runs, or a
  //    page whose one upload says "Cover letter" would have it taken by the CV.
  const files = () => open.filter((c) => c.kind === 'file' && !result.has(c));
  for (const field of UPLOAD_FIELDS) {
    if (claimed.has(field)) continue;
    let best: Candidate | undefined;
    let bestWeight = 0;
    for (const cand of files()) {
      const w = scoreField(contextFor(cand), field);
      if (w > bestWeight) { best = cand; bestWeight = w; }
    }
    if (best && bestWeight >= STRONG_WEIGHT) {
      result.set(best, { cand: best, field, source: 'heuristic', confidence: 'high' });
      claimed.add(field);
    }
  }
  if (!claimed.has('resume')) {
    // Never onto a box that takes no document (`accept="image/*"`: a photo).
    const [first] = files().filter((c) => takesDocuments((c.el as HTMLInputElement).accept));
    if (first) {
      result.set(first, { cand: first, field: 'resume', source: 'heuristic', confidence: 'low' });
      claimed.add('resume');
    }
  }

  return fresh.map((c) => result.get(c) ?? { cand: c, source: 'none', confidence: 'none' });
}
