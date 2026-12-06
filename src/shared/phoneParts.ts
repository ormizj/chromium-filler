/**
 * A phone number in parts — for the forms that ask for one in two or three boxes:
 * a dial-code list and the rest, a prefix and the rest, or a US area code, exchange
 * and line.
 *
 * The parts are **derived**, never stored: they are read off the two numbers the
 * user keeps (`phone`, the international one, and `phoneLocal`), split where the
 * user's own spaces and dashes split them. Nothing here can go stale, and nothing
 * new syncs. A number with no separators is split only by a numbering plan whose
 * lengths are fixed (`PLANS`); anything else is left undefined — a part that is
 * not known is never filled, because a wrong digit in an employer's form is worse
 * than an empty box.
 */

import type { FieldId, PhonePartKey } from './types';
import { splitDialCode } from './countries';

export const PHONE_PART_KEYS: readonly PhonePartKey[] = [
  'phoneCountryCode', 'phoneAfterCode', 'phonePrefix', 'phoneAfterPrefix',
  'phoneLocalPrefix', 'phoneLocalSuffix',
];

const PART_SET: ReadonlySet<string> = new Set(PHONE_PART_KEYS);

export function isPhonePart(id: FieldId): id is PhonePartKey {
  return PART_SET.has(id);
}

export type PhoneParts = Partial<Record<PhonePartKey, string>>;

/** Digits and the punctuation people write a phone number with — nothing else. */
const PHONE_SHAPED = /^[\d\s+().\-/]+$/;
const MIN_DIGITS = 7;

const digitsOf = (s: string) => s.replace(/\D+/g, '');

/**
 * A country code as the user wrote it: `+972 …`, `00972 …`, `(+1) …` — followed by
 * a separator, or there is no telling where the code ends. E.164 codes are 1–3 digits.
 */
const SPACED_CODE = /^\(?(?:\+|00)\s?(\d{1,3})\)?(?=[\s\-.(/])/;

function phoneShaped(s: string | undefined): s is string {
  return !!s && PHONE_SHAPED.test(s.trim()) && digitsOf(s).length >= MIN_DIGITS;
}

/** The local number's digits without a trunk 0 — what follows the country code. */
const nationalDigits = (local: string) => digitsOf(local).replace(/^0/, '');

function countryCode(phone: string, local: string | undefined): { code: string; after: string } | undefined {
  const p = phone.trim();
  if (!/^\(?(\+|00)/.test(p)) return undefined;
  const nat = phoneShaped(local) ? nationalDigits(local) : undefined;

  const d = digitsOf(p);
  const intl = /^\(?00/.test(p) ? d.slice(2) : d;
  // The local number is this same number when the international one ends with it.
  const len = nat ? intl.length - nat.length : 0;
  const sameNumber = !!nat && len >= 1 && len <= 3 && intl.endsWith(nat);

  const m = SPACED_CODE.exec(p);
  if (m) {
    const after = p.slice(m[0].length).replace(/^[\s\-./]+/, '').trim();
    // Written with a space, the code is the user's word — unless their own local
    // number, the same number, says the split is somewhere else.
    if (!sameNumber || digitsOf(after) === nat) return { code: m[1], after };
  }
  if (sameNumber) return { code: intl.slice(0, len), after: nat! };
  // One run of digits: E.164 codes are prefix-free, so the first known one is it.
  const split = m ? undefined : splitDialCode(intl);
  return split && { code: split.code, after: split.rest };
}

/**
 * Numbering plans whose lengths are fixed, for a number written as one run of
 * digits. Groups of digits, prefix first. Only plans that leave no doubt.
 */
function planSplit(code: string | undefined, d: string): string[] | undefined {
  if (code === '1') {
    const n = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
    return n.length === 10 ? [n.slice(0, 3), n.slice(3, 6), n.slice(6)] : undefined;
  }
  if (code === '972') {
    const trunk = d.startsWith('0') ? '0' : '';
    const n = d.slice(trunk.length);
    if (/^[57]\d{8}$/.test(n)) return [trunk + n.slice(0, 2), n.slice(2)];
    if (/^[23489]\d{7}$/.test(n)) return [trunk + n.slice(0, 1), n.slice(1)];
  }
  return undefined;
}

/** Every part of the user's number that can be told for certain. */
export function derivePhoneParts(phone: string | undefined, local?: string): PhoneParts {
  const out: PhoneParts = {};
  const intl = phoneShaped(phone) ? countryCode(phone, local) : undefined;
  if (intl) {
    out.phoneCountryCode = `+${intl.code}`;
    out.phoneAfterCode = intl.after;
  }

  const source = phoneShaped(local) ? local : intl?.after;
  if (!source) return out;
  const groups = source.match(/\d+/g) ?? [];
  const split = groups.length >= 2 ? groups : planSplit(intl?.code, groups.join(''));
  if (!split) return out;

  const [prefix, ...rest] = split;
  out.phonePrefix = prefix;
  out.phoneAfterPrefix = rest.join('');
  let local2 = rest.length === 2 ? rest : undefined;
  if (!local2 && intl?.code === '1' && out.phoneAfterPrefix.length === 7) {
    local2 = [out.phoneAfterPrefix.slice(0, 3), out.phoneAfterPrefix.slice(3)];
  }
  if (local2) [out.phoneLocalPrefix, out.phoneLocalSuffix] = local2;
  return out;
}

/**
 * The dial code an option's words carry — "Israel (+972)", "IL +972", "+1" — as
 * digits. All of them: "Jersey (+44 1534)" is 441534, not the UK's 44, and
 * "+1-684" is American Samoa, not the US.
 */
export function dialCodeOf(text: string): string | undefined {
  const m = /\+\s?(\d+(?:[\s-]\d+)*)/.exec(text);
  return m ? digitsOf(m[1]) : undefined;
}

/** A phone number or any part of one — the fields a digits-only fallback suits. */
export function isPhoneField(id: FieldId | undefined): boolean {
  return id === 'phone' || id === 'phoneLocal' || (!!id && isPhonePart(id));
}

/**
 * Two writings of one part of a phone number: the same digits, leading zeros aside —
 * "972" is "+972", "54" is "054", "123-4567" is "1234567".
 */
export function samePhonePart(a: string, b: string): boolean {
  const x = a.trim();
  const y = b.trim();
  if (!PHONE_SHAPED.test(x) || !PHONE_SHAPED.test(y)) return false;
  const dx = digitsOf(x).replace(/^0+/, '');
  return dx.length > 0 && dx === digitsOf(y).replace(/^0+/, '');
}
