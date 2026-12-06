/**
 * Reading an answer back out of an input, and asking which profile fields hold it —
 * the other direction from `fill.ts`, for learning from what the user typed.
 *
 * Text is compared normalized — and a phone number by its digits (`samePhone`), so
 * "+1 (555) 123-4567" is the stored "+1 555 123 4567"; a part of one by its digits
 * leading zeros aside (`samePhonePart`), so "972" is the derived "+972".
 *
 * A select and a radio group are compared by the rule the fill itself uses
 * (`optionFor`, `radioFor`): "Israel" is the country field's answer to a list
 * because filling the country field would have chosen that same option, not
 * because two strings happen to look alike.
 */

import type { FieldId, Profile } from '../shared/types';
import { fieldChoices, fieldValue } from '../shared/profileFields';
import { normalizeAnswer, samePhone } from '../shared/learning';
import { isPhonePart, samePhonePart } from '../shared/phoneParts';
import type { Candidate } from './fieldDetect';
import { choiceFor, hasValue, optionFor, radioFor } from './fill';
import { isCombobox, widgetValue } from '../shared/widgets';

export interface Docs {
  cv: File | null;
  cover: File | null;
}

/** A radio's label as the page wrote it, for the record — `radioText` is lower-cased. */
function radioLabel(r: HTMLInputElement): string {
  const own = r.labels?.length ? Array.from(r.labels).map((l) => l.textContent ?? '').join(' ') : '';
  return (own || r.value).replace(/\s+/g, ' ').trim();
}

/** What the input holds now, as text. Empty when it holds nothing. */
export function readAnswer(cand: Candidate): string {
  const el = cand.el;
  // A tick box always answers: unticked is "No".
  if (cand.kind === 'checkbox') return (el as HTMLInputElement).checked ? 'Yes' : 'No';
  if (!hasValue(el, cand.group)) return '';
  if (cand.kind === 'checkboxes') {
    return (cand.group ?? []).filter((b) => b.checked).map(radioLabel).join('\n');
  }
  if (cand.kind === 'radio') {
    const checked = (cand.group ?? [el as HTMLInputElement]).find((r) => r.checked);
    return checked ? radioLabel(checked) : '';
  }
  if (cand.kind === 'file') return (el as HTMLInputElement).files?.[0]?.name ?? '';
  if (el instanceof HTMLSelectElement) return el.selectedOptions[0]?.text.trim() ?? '';
  // A dropdown the site drew: what it shows — a typeahead may empty its box.
  if (cand.kind === 'listbox' || isCombobox(el)) return widgetValue(el);
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value.trim();
  return (el.textContent ?? '').trim();
}

/**
 * Every field whose stored value would have produced what the input holds now.
 * Several is a real answer — the city and the state both "Haifa" — and it is the
 * caller's to refuse (`decideLearning`), not this file's to break the tie.
 */
export function fieldsAnswering(profile: Profile, cand: Candidate, docs: Docs): FieldId[] {
  const el = cand.el;
  if (!hasValue(el, cand.group)) return [];

  if (cand.kind === 'file') {
    const name = (el as HTMLInputElement).files?.[0]?.name;
    if (!name) return [];
    const out: FieldId[] = [];
    if (docs.cv?.name === name) out.push('resume');
    if (docs.cover?.name === name) out.push('coverLetter');
    return out;
  }
  // "Yes" would link every consent box to every yes/no field: tick boxes are kept
  // for their own question only.
  if (cand.kind === 'checkbox' || cand.kind === 'checkboxes') return [];

  const raw = readAnswer(cand);
  const current = normalizeAnswer(raw);
  const country = fieldValue(profile, 'country');
  const out: FieldId[] = [];
  for (const { id } of fieldChoices(profile)) {
    const value = fieldValue(profile, id);
    if (!value) continue;
    const part = isPhonePart(id);
    let same: boolean;
    if (cand.kind === 'radio') {
      const group = cand.group ?? [el as HTMLInputElement];
      const pick = radioFor(group, value);
      same = !!pick && pick.checked;
    } else if (el instanceof HTMLSelectElement) {
      const pick = optionFor(el, value, { field: id, country });
      same = !!pick && pick === el.selectedOptions[0];
    } else if (cand.kind === 'listbox' || cand.dropdown) {
      // A drawn list's choice: its words, or — for a country or a dial code — what
      // its fill would pick: "Israel" is +972. Never a mere prefix: one choice
      // shown is no list to be unambiguous in.
      same = normalizeAnswer(value) === current
        || ((id === 'country' || id === 'phoneCountryCode')
          && !!choiceFor([{ text: raw, value: '' }], value, { field: id, country }));
    } else {
      // A phone number is one answer however it is punctuated: the international
      // number typed over the local one is the user moving the box to that field.
      same = normalizeAnswer(value) === current || samePhone(value, raw) || (part && samePhonePart(value, raw));
    }
    if (same) out.push(id);
  }
  // A part read off a number the user keeps is not a second answer beside it: a US
  // number after its +1 is the local number, and the local number is what was typed.
  const kept = out.filter((id) => !isPhonePart(id));
  return kept.length ? kept : out;
}
