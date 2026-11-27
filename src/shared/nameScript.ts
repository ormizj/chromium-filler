/**
 * Names in two scripts. A user whose name is written in Hebrew (or Cyrillic, or
 * Arabic) keeps a second spelling in Latin letters, and a form wants one or the
 * other: an English form the Latin one, a local form the name as written.
 *
 * A box that says so ("First name (in English)") is the Latin field's outright —
 * that is `FIELD_REQUIRES`/`FIELD_EXCLUDES` in `fieldKeys.ts`. A box that just
 * says "First name" is decided by the script it asks in (`isLatinScript`), in
 * `classify` — and only towards the Latin name, never away from it: a local form
 * whose name is empty is left for the user, whose answer is then saved as a first
 * answer, rather than filled with an English name they would type over.
 */

import type { TextFieldKey } from './types';

export type NameKey = 'firstName' | 'lastName' | 'fullName';

/** Each name and its spelling in Latin letters. */
export const LATIN_NAME: Record<NameKey, TextFieldKey> = {
  firstName: 'firstNameLatin',
  lastName: 'lastNameLatin',
  fullName: 'fullNameLatin',
};

export function isNameKey(id: string): id is NameKey {
  return id in LATIN_NAME;
}

/**
 * Whether a question is asked in Latin letters. Any letter of another script makes
 * it not — "שם פרטי / First name" is a local form that also speaks English. Text
 * with no letters says nothing, and counts as Latin: most forms are.
 */
export function isLatinScript(text: string): boolean {
  for (const ch of text) {
    if (/\p{L}/u.test(ch) && !/\p{Script=Latin}/u.test(ch)) return false;
  }
  return true;
}

/** Whether a text has any letters at all, in any script. */
export function hasLetters(text: string): boolean {
  return /\p{L}/u.test(text);
}
