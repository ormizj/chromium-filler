/**
 * What the field menu offers for one box — pure.
 *
 * The menu beside the box the user is in (`content/bindChip.ts`) says what fills that
 * box, and it only ever offers values the user already keeps: a detail that holds
 * something, or a stored document for an upload. It is the explicit half of the rule
 * learning follows — a lesson links a question to a profile value, never to text.
 *
 *   an upload        the stored CV and cover letter, by file name
 *   a tick box       the user's own yes/no fields
 *   a drop-down,     every detail with a value the control can actually show — the
 *   a choice         caller's `fits`, by the fill's own matching rule
 *   anything else    every detail with a value
 *
 * Whatever the control, the fields the user chose most recently come first (`recency`,
 * from `lessons.fieldRecency`: the picks made here and the answers learned from typing),
 * then the rest in reading order — the value reached for last is the one reached for next.
 *
 * The parts of a phone number (`phoneParts.ts`) are offered only where a part could
 * be meant — a phone box, or a list that shows one — or every text box's menu would
 * carry six more lines of the same number.
 */

import type { FieldId, InputKind, LessonTarget, Profile } from './types';
import { fieldChoices, fieldValue, isCustomId } from './profileFields';
import { isPhonePart } from './phoneParts';
import { FIELD_LABELS } from './fieldKeys';

/** How much of a value the menu shows beside its field's name. */
export const PREVIEW_LENGTH = 40;

export interface BindChoice {
  id: FieldId;
  label: string;
  /** What it would put in — the value on one short line, or the document's name. */
  preview: string;
  target: LessonTarget;
}

/** The stored documents' file names, when there are any. */
export interface BindDocs {
  cv?: string;
  cover?: string;
}

export function previewOf(value: string, max = PREVIEW_LENGTH): string {
  const line = value.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

export interface BindContext {
  /** The box is a phone number's, or part of one: its parts are worth offering. */
  phoneBox?: boolean;
  /** When the user last chose each field (`fieldRecency`) — the newest first. */
  recency?: ReadonlyMap<FieldId, number>;
}

/** Newest choice first; a field never chosen keeps its place after them. Stable. */
function byRecency(list: BindChoice[], recency?: ReadonlyMap<FieldId, number>): BindChoice[] {
  if (!recency?.size) return list;
  return list
    .map((c, i) => ({ c, i, at: recency.get(c.id) ?? -Infinity }))
    .sort((a, b) => (b.at - a.at) || (a.i - b.i))
    .map(({ c }) => c);
}

export function bindChoices(
  profile: Profile,
  kind: InputKind,
  docs: BindDocs,
  fits: (value: string, id: FieldId) => boolean = () => true,
  context: BindContext = {},
): BindChoice[] {
  if (kind === 'file') {
    const out: BindChoice[] = [];
    if (docs.cv) out.push({ id: 'resume', label: FIELD_LABELS.resume, preview: docs.cv, target: { field: 'resume' } });
    if (docs.cover) {
      out.push({ id: 'coverLetter', label: FIELD_LABELS.coverLetter, preview: docs.cover, target: { field: 'coverLetter' } });
    }
    return byRecency(out, context.recency);
  }

  const yesNo = new Set((profile.customFields ?? []).filter((f) => f.kind === 'yesNo').map((f) => f.id));
  const several = new Set((profile.customFields ?? []).filter((f) => f.kind === 'choices').map((f) => f.id));
  const out: BindChoice[] = [];
  for (const { id, label } of fieldChoices(profile)) {
    const value = fieldValue(profile, id);
    if (value === undefined) continue;
    if (kind === 'checkbox' && !(isCustomId(id) && yesNo.has(id))) continue;
    if (kind === 'checkboxes' && !(isCustomId(id) && several.has(id))) continue;
    const choice = kind === 'select' || kind === 'radio' || kind === 'checkboxes';
    if ((choice || kind === 'checkbox') && !fits(value, id)) continue;
    if (isPhonePart(id) && !choice && !context.phoneBox && kind !== 'tel') continue;
    out.push({ id, label, preview: previewOf(value), target: { field: id } });
  }
  return byRecency(out, context.recency);
}
