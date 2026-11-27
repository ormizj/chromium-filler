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
 * Never kept: a tick box (one "Yes" would tick every consent box), long text and rich
 * text (a paragraph written for one employer is wrong for the next), and — beyond
 * linking a value the user already keeps — anything typed on a page where nothing was
 * recognised (not a form).
 *
 * Every decision is announced on the pill with an Undo (`content/main.ts`).
 */

import type { CustomFieldKind, FieldId, InputKind, MatchConfidence, MatchSource, Settings } from './types';

/** Longer than this is prose, not a reusable answer — never kept. */
export const MAX_REMEMBERED_LENGTH = 120;

/** Kinds whose answers are never kept as new answers: prose, files, tick boxes. */
const NOT_REMEMBERED = new Set<InputKind>(['textarea', 'editable', 'file', 'checkbox']);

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
}

/** The one place the learning setting is read. */
export function learningPolicy(settings: Settings): LearningPolicy {
  return { on: settings.learnFromTyping };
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

function rememberable(kind: InputKind, value: string): boolean {
  return !NOT_REMEMBERED.has(kind) && value.trim().length > 0 && value.length <= MAX_REMEMBERED_LENGTH;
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
  if (!policy.on || kind === 'checkbox' || before.setAside) return {};
  // We wrote a value that a built-in or a wording chose — not a lesson's.
  const overrides = before.filled && before.source !== 'lesson';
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

  if (!rememberable(kind, value) || !input.onForm) return {};

  // An answer remembered from a page follows the latest one. A saved detail never does.
  if (before.field && before.learnedField) return { update: before.field };

  const yesNo = YES_NO[normalizeAnswer(value)];
  const create = yesNo ? { kind: 'yesNo' as const, value: yesNo } : { kind: 'text' as const, value: value.trim() };
  return overrides ? { create, narrow: true } : { create };
}
