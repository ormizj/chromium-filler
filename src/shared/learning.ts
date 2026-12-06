/**
 * What the extension learns from an answer the user typed — pure.
 *
 * One rule: **next time, the same question gets what you left in it.** When the user
 * commits an answer (a trusted `change`, i.e. on blur after an edit), the engine asks
 * which fields would have produced that same answer, and this file decides how to
 * remember it:
 *
 *   one of your values     link: this question is that field, on every site
 *   an empty detail's box  save: the detail takes its first answer
 *   an answer it kept      update: an answer remembered from a page follows the latest one
 *   anything else          create: a new answer, kept for this question
 *   emptied our fill       ignore: this question is left to the user
 *
 * **A saved detail is never overwritten from a page** — a built-in that holds a value,
 * or a field the user made. Typing over one of those gives the *question* its own
 * answer instead; the detail stays as it is. Only an answer the extension itself
 * created from a page (`CustomField.learned`) follows what is typed later.
 *
 * A tick box is kept for its own question, never linked: one "Yes" would otherwise
 * tick every consent box (`learnTickBoxes`). A group of tick boxes keeps the boxes
 * ticked, one per line. A long answer is kept too (`learnLongAnswers`) — except an
 * edit of our fill of a saved long detail, which is tailoring that letter for one
 * employer. Never kept, beyond linking a value the user already keeps: anything typed
 * on a page where nothing was recognised (not a form).
 *
 * Every decision is announced on the pill with an Undo (`content/main.ts`).
 */

import type { CustomFieldKind, FieldId, InputKind, MatchConfidence, MatchSource, Settings } from './types';

/** Longer than this is prose: kept only as a long answer (`learnLongAnswers`). */
export const MAX_REMEMBERED_LENGTH = 120;
/** Longer than this is not an answer to keep at all. */
export const MAX_LONG_ANSWER = 10_000;

/** Kinds whose answers are prose, kept only as long answers. */
const PROSE = new Set<InputKind>(['textarea', 'editable']);

/**
 * Answers that say too little to identify a question. "Yes" equals a dozen yes/no
 * fields, and linking "Are you over 18?" to "Willing to relocate?" because both
 * happened to be Yes fills the wrong answer the day one of them changes. Such an
 * answer is kept for its own question instead.
 */
const LOW_ENTROPY = new Set(['yes', 'no', 'y', 'n', 'true', 'false', 'on', 'off', 'none', 'other', 'n/a', 'na']);

/** How long a remembered answer's name may be before it is shortened. */
const MAX_NAME_LENGTH = 80;

export interface LearningPolicy {
  /** Remember what the user answers. */
  on: boolean;
  /** Tick boxes too, lone ones and groups — each for its own question. */
  tickBoxes: boolean;
  /** Text areas, rich text and long answers too. */
  longAnswers: boolean;
}

/** The one place the learning settings are read. */
export function learningPolicy(settings: Settings): LearningPolicy {
  return { on: settings.learnFromTyping, tickBoxes: settings.learnTickBoxes, longAnswers: settings.learnLongAnswers };
}

export interface LearnInput {
  kind: InputKind;
  /** What the input holds now: its text, the chosen option's label, a file's name. */
  value: string;
  /** The fields whose stored value would have produced this same answer. */
  matches: readonly FieldId[];
  /** The profile holds nothing for `before.field` — the one case a page may write a detail. */
  fieldEmpty?: boolean;
  /** Something in this frame was recognised: it is a form. New answers are kept only on one. */
  onForm: boolean;
  /** The row before the user's edit. */
  before: {
    field?: FieldId;
    confidence: MatchConfidence;
    source?: MatchSource;
    /** We wrote into it. */
    filled: boolean;
    /** What we wrote, when we did. */
    filledValue?: string;
    /** A lesson from an earlier page set this question aside: it is the user's. */
    setAside?: boolean;
    /** `field` is an answer remembered from a page — its value follows the latest one. */
    learnedField?: boolean;
    /** `field` is a saved long detail — a cover letter, additional information. */
    longDetail?: boolean;
  };
}

export interface Decision {
  /** This question is that field. */
  link?: FieldId;
  /** This question is left to the user. */
  ignore?: true;
  /** A first answer: this empty detail takes what the user typed. Never a saved one. */
  save?: FieldId;
  /** An answer remembered from a page takes the new value. */
  update?: FieldId;
  /** A new answer, kept for this question. */
  create?: { kind: CustomFieldKind; value: string };
  /**
   * The lesson overrides what a built-in or a wording recognised: key it on every part
   * the input has (`narrowSignature`), so one site's referee box does not take over
   * every "Name" box on the web.
   */
  narrow?: true;
}

export function normalizeAnswer(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function isDistinctive(value: string): boolean {
  const n = normalizeAnswer(value);
  if (n.length < 3) return false;
  if (LOW_ENTROPY.has(n)) return false;
  return true;
}

const digits = (s: string) => s.replace(/\D+/g, '');

/** Digits and the punctuation people write a phone number with — nothing else. */
const PHONE_SHAPED = /^[\d\s+().\-/]+$/;
const MIN_PHONE_DIGITS = 7;

/**
 * The same phone number written two ways — "+1 (555) 123-4567" and "+1 555 123 4567".
 * Both must look like a phone number and carry the same digits, all of them: the local
 * number ("054-…") and the international one ("+972 54-…") stay two different answers,
 * which is what lets a box move from one to the other.
 */
export function samePhone(a: string, b: string): boolean {
  const x = a.trim();
  const y = b.trim();
  if (!PHONE_SHAPED.test(x) || !PHONE_SHAPED.test(y)) return false;
  const dx = digits(x);
  return dx.length >= MIN_PHONE_DIGITS && dx === digits(y);
}

const YES_NO: Record<string, string> = { yes: 'Yes', no: 'No' };

/** Prose: a text area, rich text, or more than a short answer. */
function isLong(kind: InputKind, value: string): boolean {
  return PROSE.has(kind) || value.length > MAX_REMEMBERED_LENGTH;
}

/**
 * A lone tick box, kept for its own question (its exact words): ticked is Yes. Our
 * tick taken off is left off next time — an answer kept from a page follows it to No.
 * One the user never had ticked for them teaches nothing unticked: we never untick.
 */
function decideTick(input: LearnInput, overrides: boolean): Decision {
  const { before } = input;
  if (!input.onForm) return {};
  if (before.field && before.learnedField) return { update: before.field };
  if (normalizeAnswer(input.value) === 'yes') return { create: { kind: 'yesNo', value: 'Yes' } };
  if (!before.filled) return {};
  return overrides ? { ignore: true, narrow: true } : { ignore: true };
}

/**
 * A remembered answer's name: the question as the page asked it, without the marks
 * forms hang on it — "*", "(optional)", a trailing colon. Empty for a box with no words.
 */
export function answerName(question: string): string {
  const name = question
    .replace(/\s+/g, ' ')
    .replace(/\(\s*optional\s*\)/gi, ' ')
    .replace(/[\s*:：]+$/u, '')
    .replace(/^[\s*]+/u, '')
    .replace(/\s+/g, ' ')
    .trim();
  return name.length > MAX_NAME_LENGTH ? `${name.slice(0, MAX_NAME_LENGTH - 1).trimEnd()}…` : name;
}

export function decideLearning(input: LearnInput, policy: LearningPolicy): Decision {
  const { kind, value, matches, before } = input;
  if (!policy.on || before.setAside) return {};
  // We wrote a value that a built-in or a wording chose — not a lesson's.
  const overrides = before.filled && before.source !== 'lesson';
  if (kind === 'checkbox') return policy.tickBoxes ? decideTick(input, overrides) : {};
  if (kind === 'checkboxes' && !policy.tickBoxes) return {};
  const known = (field: FieldId) => before.field === field && before.confidence === 'high';

  if (!value.trim()) {
    // Emptied what we filled: the user does not want it here.
    if (!before.filled) return {};
    return overrides ? { ignore: true, narrow: true } : { ignore: true };
  }

  if (kind === 'file') {
    return matches.length === 1 && !known(matches[0]) ? { link: matches[0] } : {};
  }

  // One of the user's values: the question is that field. A short answer only when it
  // agrees with our guess — on its own, "Yes" fits a dozen questions.
  if (matches.length === 1 && (isDistinctive(value) || before.field === matches[0])) {
    return known(matches[0]) ? {} : { link: matches[0] };
  }
  if (matches.length > 1 && before.field && matches.includes(before.field)) {
    return known(before.field) ? {} : { link: before.field };
  }

  // A box confidently recognised as a detail the profile has nothing for.
  if (input.fieldEmpty && before.field && before.confidence === 'high' && !before.filled) {
    return { save: before.field };
  }

  if (!input.onForm) return {};
  if (kind === 'checkboxes') {
    if (before.field && before.learnedField) return { update: before.field };
    const create = { kind: 'choices' as const, value: value.trim() };
    return overrides ? { create, narrow: true } : { create };
  }
  if (isLong(kind, value)) {
    if (!policy.longAnswers || value.length > MAX_LONG_ANSWER) return {};
    if (before.field && before.learnedField) return { update: before.field };
    // Our cover letter, edited: the letter tailored for this employer, not a new answer.
    if (before.filled && before.longDetail) return {};
    const create = { kind: 'longText' as const, value: value.trim() };
    return overrides ? { create, narrow: true } : { create };
  }

  // An answer remembered from a page follows the latest one. A saved detail never does.
  if (before.field && before.learnedField) return { update: before.field };

  const yesNo = YES_NO[normalizeAnswer(value)];
  const create = yesNo ? { kind: 'yesNo' as const, value: yesNo } : { kind: 'text' as const, value: value.trim() };
  return overrides ? { create, narrow: true } : { create };
}
