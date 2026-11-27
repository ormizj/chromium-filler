/**
 * Heuristic keyword tables for mapping a form control to a FieldKey.
 *
 * Regexes are tested against a *normalized* string: lower-cased, with
 * camelCase and separators (`_`, `-`, `.`) turned into spaces (see
 * `normalizeAttr`). Keep patterns space-based accordingly.
 */

import type { FieldKey, InputKind } from './types';

export const TEXT_FIELDS: FieldKey[] = [
  // The Latin spellings come before the names: a `given-name` box that says
  // "English" scores for both at the autocomplete weight, and this order is the
  // tie-break. The full name after the first and last: "First name in English"
  // says "name in English" too.
  'firstNameLatin', 'lastNameLatin', 'fullNameLatin',
  'firstName', 'lastName', 'fullName', 'email',
  // The parts of a number come before the whole: a box saying "Phone country code"
  // scores for both at the same weight, and this order is the tie-break.
  'phoneCountryCode', 'phonePrefix',
  'phone', 'linkedin',
  'github', 'website', 'portfolio', 'address', 'city', 'state', 'zip',
  'country', 'coverLetter', 'additionalInfo',
  // Last on purpose: this order is the tie-break between two fields scoring alike on
  // one box, and a box that only says "Phone" must stay the international number's.
  'phoneLocal',
];

/** The built-ins that are prose, not a value: edited as a text area in Options. */
export const LONG_TEXT_FIELDS: ReadonlySet<FieldKey> = new Set(['additionalInfo']);

/**
 * The only kinds of control a built-in may be matched to by the heuristics, where
 * that is narrower than "any text-like box". Nothing is restricted today: forms ask
 * for "Comments" in a one-line box as often as in a text area. The user's own
 * wordings and lessons are never restricted: they are the user's word.
 */
export const FIELD_KINDS: Partial<Record<FieldKey, readonly InputKind[]>> = {};

/**
 * The words that say a name is wanted in Latin letters: "First name (in English)",
 * "Name in Latin characters", "Romanized surname".
 */
export const LATIN_MARK = /\b(latin|english|roman(i[sz]ed|i[sz]ation)?|transliterat\w*)\b/;

/**
 * Words a box must say somewhere before a field is in the running at all — the
 * mirror of `FIELD_EXCLUDES`, and like it read across every source. It gates the
 * autocomplete token too: a `given-name` box is the Latin first name only when it
 * says Latin.
 */
export const FIELD_REQUIRES: Partial<Record<FieldKey, RegExp[]>> = {
  firstNameLatin: [LATIN_MARK],
  lastNameLatin: [LATIN_MARK],
  fullNameLatin: [LATIN_MARK],
};

/**
 * Words that take a box away from a field even when its own keywords match. "Local
 * phone number" says "phone", and is the local number's box, not the international
 * one's. (`\bnational\b` does not match inside "international".)
 */
export const FIELD_EXCLUDES: Partial<Record<FieldKey, RegExp[]>> = {
  // "First name (in English)" is the Latin spelling's box, not the name's.
  firstName: [LATIN_MARK],
  lastName: [LATIN_MARK],
  fullName: [LATIN_MARK],
  phone: [/\blocal\b/, /\bnational\b/],
  // "Phone number (include area code)" asks for the whole number, area code and all.
  phoneCountryCode: [/\b(with|include|including|incl|plus)\b/],
  phonePrefix: [/\b(with|include|including|incl|plus)\b/],
};

/**
 * Positive keyword patterns per field (normalized strings).
 *
 * Compound words take an optional separator (`first ?name`) because
 * `normalizeAttr` can only split what the markup separated: `firstName` and
 * `first_name` both become "first name", but `name="firstname"` — an ordinary
 * spelling on hand-written application forms — stays one word, and `\bfirst\b`
 * does not match inside it.
 */
const FIRST_NAME = [/\bfirst ?name\b/, /\bgiven ?name\b/, /\bforename\b/, /\bfname\b/, /\bfirst\b/];
const LAST_NAME = [/\blast ?name\b/, /\bfamily ?name\b/, /\bsurname\b/, /\blname\b/, /\blast\b/];
const FULL_NAME = [
  /\bfull ?name\b/, /\byour ?name\b/, /^name$/,
  /\bcandidate ?name\b/, /\bapplicant ?name\b/,
];

export const FIELD_KEYWORDS: Record<FieldKey, RegExp[]> = {
  firstName: FIRST_NAME,
  lastName: LAST_NAME,
  fullName: FULL_NAME,
  // The same words, and `FIELD_REQUIRES` asks for a Latin mark beside them.
  firstNameLatin: FIRST_NAME,
  lastNameLatin: LAST_NAME,
  // "Name in English", "English name": a bare "name" says the whole of it.
  fullNameLatin: [...FULL_NAME, /^name\b/, /\b(english|latin) name\b/],
  email: [/\be ?mail\b/, /\be ?mail ?address\b/],
  // The international number: a box that only says "Phone" takes this one.
  phone: [
    /\bphone\b/, /\bphone ?number\b/, /\btelephone\b/, /\bmobile\b/, /\btel\b/, /\bcell\b/,
  ],
  phoneLocal: [
    /\blocal ?(phone|mobile|tel|telephone|number)\b/, /\bnational ?(phone|mobile|number)\b/,
    /\b(phone|mobile|tel|telephone|cell)\b.*\b(local|national)\b/,
  ],
  // The parts of a number (`shared/phoneParts.ts`). Only words that say *phone*:
  // "Name prefix" is Mr/Ms, and a bare "Country code" is as often an ISO "IL". A
  // dial-code list or a short box beside the number is found by its shape instead
  // (`phoneGroups` in `content/fieldDetect.ts`), and the parts after a code or a
  // prefix have no words of their own at all.
  phoneCountryCode: [
    /\b(phone|tel|telephone|mobile|cell|dial(ing)?|calling) ?(country ?)?code\b/,
    /\bcountry ?(phone|calling|dial(ing)?) ?code\b/,
  ],
  phoneAfterCode: [],
  phonePrefix: [/\barea ?code\b/, /\b(phone|mobile|tel|telephone|cell) ?prefix\b/],
  phoneAfterPrefix: [],
  phoneLocalPrefix: [],
  phoneLocalSuffix: [],
  linkedin: [/\blinked ?in\b/],
  github: [/\bgit ?hub\b/],
  website: [/\bwebsite\b/, /\bweb site\b/, /\bpersonal site\b/, /\bhomepage\b/],
  portfolio: [/\bportfolio\b/],
  address: [/\baddress\b/, /\bstreet\b/],
  city: [/\bcity\b/, /\btown\b/],
  state: [/\bstate\b/, /\bprovince\b/, /\bregion\b/],
  zip: [/\bzip\b/, /\bzip ?code\b/, /\bpostal\b/, /\bpostal ?code\b/, /\bpost ?code\b/],
  country: [/\bcountry\b/],
  coverLetter: [/\bcover ?letter\b/, /\bwhy do you\b/, /\bmotivation\b/],
  // The box most forms end on. Lever's is `name="comments"`, labelled "Additional
  // information". Deliberately not the singular "comment" — a WordPress comment box
  // is `name="comment"` — and not "message", which every contact form uses.
  additionalInfo: [
    /\badditional ?info(rmation)?\b/, /\badditional ?(comments?|notes?|details)\b/,
    /\bcomments\b/, /\banything else\b/, /\bother ?information\b/,
  ],
  resume: [/\bresume\b/, /\bcv\b/, /\bcurriculum vitae\b/, /\bre ?sume\b/],
};

/**
 * The order fields are *shown* in, most consequential first.
 *
 * Deliberately not `TEXT_FIELDS`. That list is what detection is asked to find,
 * and `detectFields` uses its order twice — for the rows it returns *and* as the
 * tie-break between two fields that score equally on the same control — so
 * reordering it would quietly change which control a field claims. This one is
 * for display, and is applied to the *output* of detection.
 *
 * The CV leads because it is the field an application is actually judged on; a
 * report that opened on "Country ✓" and buried an unattached CV at the bottom
 * was ordered by nothing more than the order the profile happened to be typed in.
 */
export const FIELD_ORDER: FieldKey[] = [
  'resume', 'coverLetter',
  'email', 'phone', 'phoneLocal',
  'phoneCountryCode', 'phoneAfterCode', 'phonePrefix', 'phoneAfterPrefix',
  'phoneLocalPrefix', 'phoneLocalSuffix',
  'fullName', 'firstName', 'lastName',
  'fullNameLatin', 'firstNameLatin', 'lastNameLatin',
  'linkedin', 'github', 'website', 'portfolio',
  'address', 'city', 'state', 'zip', 'country',
  'additionalInfo',
];

const ORDER_INDEX = new Map(FIELD_ORDER.map((f, i) => [f, i]));

/**
 * Sort rows into reading order: everything the user has actually provided in
 * their profile first, then everything they have not, `FIELD_ORDER` within each.
 *
 * The two groups matter because the setup wizard lists every field the extension
 * knows, filled or not. Without the split, a site's one unmatched control could
 * sit below eleven rows for fields that will never be filled because there is
 * nothing to fill them with — which is the opposite of "a healthy site reports no
 * work". `filled` is about the *profile*, never about the page.
 */
export function orderFields<T>(
  rows: readonly T[],
  key: (row: T) => FieldKey,
  filled: (row: T) => boolean,
): T[] {
  return orderFieldsBy(rows, key, (row) => (filled(row) ? 0 : 1));
}

/**
 * The same sort with an arbitrary number of groups: `group` returns the band a
 * row belongs in (lowest first), `FIELD_ORDER` decides the order within it.
 *
 * Two groups is what the wizard needs — provided / not provided — and the review
 * modal needs three, because there what a row *needs from the user* outranks
 * which field it is: unmatched, then to check, then filled. Both sorts have to
 * share this tie-break or the two surfaces would disagree about the reading
 * order of rows that are level on status, which is most of them.
 */
export function orderFieldsBy<T>(
  rows: readonly T[],
  key: (row: T) => FieldKey,
  group: (row: T) => number,
): T[] {
  const rank = (row: T) => ORDER_INDEX.get(key(row)) ?? FIELD_ORDER.length;
  return [...rows].sort((a, b) => group(a) - group(b) || rank(a) - rank(b));
}

/** autocomplete attribute token(s) that strongly indicate a field. */
export const AUTOCOMPLETE_MAP: Partial<Record<FieldKey, string[]>> = {
  firstName: ['given-name'],
  lastName: ['family-name'],
  fullName: ['name'],
  firstNameLatin: ['given-name'],
  lastNameLatin: ['family-name'],
  fullNameLatin: ['name'],
  email: ['email'],
  phone: ['tel'],
  phoneLocal: ['tel-national'],
  phoneCountryCode: ['tel-country-code'],
  phonePrefix: ['tel-area-code'],
  // `tel-local` is the number without its country *and* area code.
  phoneAfterPrefix: ['tel-local'],
  phoneLocalPrefix: ['tel-local-prefix'],
  phoneLocalSuffix: ['tel-local-suffix'],
  address: ['street-address', 'address-line1'],
  city: ['address-level2'],
  state: ['address-level1'],
  zip: ['postal-code'],
  country: ['country', 'country-name'],
};

/** Field labels shown in the UI. */
export const FIELD_LABELS: Record<FieldKey, string> = {
  firstName: 'First name',
  lastName: 'Last name',
  fullName: 'Full name',
  firstNameLatin: 'First name (Latin)',
  lastNameLatin: 'Last name (Latin)',
  fullNameLatin: 'Full name (Latin)',
  email: 'Email',
  phone: 'Phone (international)',
  phoneLocal: 'Phone (local)',
  phoneCountryCode: 'Phone country code',
  phoneAfterCode: 'Phone without country code',
  phonePrefix: 'Phone prefix',
  phoneAfterPrefix: 'Phone without prefix',
  phoneLocalPrefix: 'Phone middle digits',
  phoneLocalSuffix: 'Phone last digits',
  linkedin: 'LinkedIn',
  github: 'GitHub',
  website: 'Website',
  portfolio: 'Portfolio',
  address: 'Address',
  city: 'City',
  state: 'State',
  zip: 'ZIP / Postal',
  country: 'Country',
  coverLetter: 'Cover letter',
  additionalInfo: 'Additional information',
  resume: 'Résumé / CV',
};

/** Turn an attribute value into a normalized, space-separated lower-case string. */
export function normalizeAttr(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // strip diacritics: résumé -> resume
    .replace(/([a-z])([A-Z])/g, '$1 $2') // camelCase -> camel Case
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}
