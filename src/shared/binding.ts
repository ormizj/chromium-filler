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
 * What the menu shows of them is `menuView`'s: a few are all shown; many are reduced to
 * what fills the box now and the user's recent picks here (`lessons.chosenRecency` —
 * picks only, never what was learned from typing), with a search over every name and
 * whole value for the rest.
 *
 * The parts of a phone number (`phoneParts.ts`) are offered only where a part could
 * be meant — a phone box, or a list that shows one — or every text box's menu would
 * carry six more lines of the same number.
 */

import type { FieldId, InputKind, LessonTarget, Profile } from './types';
import { fieldChoices, fieldValue, isCustomId } from './profileFields';
import { isPhonePart } from './phoneParts';
import { FIELD_LABELS } from './fieldKeys';
import { matchesQuery } from './listSearch';

/** How much of a value the menu shows beside its field's name. */
export const PREVIEW_LENGTH = 40;

export interface BindChoice {
  id: FieldId;
  label: string;
  /** What it would put in — the value on one short line, or the document's name. */
  preview: string;
  /** The whole value, for the search. */
  text: string;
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
    if (docs.cv) out.push({ id: 'resume', label: FIELD_LABELS.resume, preview: docs.cv, text: docs.cv, target: { field: 'resume' } });
    if (docs.cover) {
      out.push({
        id: 'coverLetter', label: FIELD_LABELS.coverLetter, preview: docs.cover, text: docs.cover, target: { field: 'coverLetter' },
      });
    }
    return out;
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
    out.push({ id, label, preview: previewOf(value), text: value, target: { field: id } });
  }
  return out;
}

/** Up to this many values, the menu shows them all. */
export const ALL_SHOWN_UP_TO = 6;
/** How many recent picks lead a long menu. */
export const RECENT_SHOWN = 5;
/** How many results a search shows. */
export const RESULTS_SHOWN = 8;

export interface MenuView {
  items: BindChoice[];
  /** How many more are on offer (no query) or match (a query) than are shown. */
  hidden: number;
  /** Narrowed by a query. */
  searched: boolean;
}

/**
 * What the menu shows for one query. Without one: every value when there are a few;
 * otherwise only what fills the box now and the user's recent picks, newest first, the
 * rest behind the search. With one: the values whose name or whole value holds every
 * word of it (`matchesQuery`), the same leaders first, then reading order.
 */
export function menuView(
  choices: readonly BindChoice[],
  opts: { query?: string; recent: readonly FieldId[]; current?: FieldId },
): MenuView {
  const lead = [opts.current, ...opts.recent].filter((id): id is FieldId => !!id);
  const rank = (c: BindChoice) => {
    const i = lead.indexOf(c.id);
    return i < 0 ? Infinity : i;
  };
  const ordered = choices
    .map((c, i) => ({ c, i, r: rank(c) }))
    .sort((a, b) => (a.r - b.r) || (a.i - b.i))
    .map(({ c }) => c);
  const query = opts.query?.trim() ?? '';

  if (query) {
    const hits = ordered.filter((c) => matchesQuery([c.label, c.text], query));
    return { items: hits.slice(0, RESULTS_SHOWN), hidden: Math.max(0, hits.length - RESULTS_SHOWN), searched: true };
  }
  if (choices.length <= ALL_SHOWN_UP_TO) return { items: ordered, hidden: 0, searched: false };
  const current = opts.current ? ordered.filter((c) => c.id === opts.current) : [];
  const recent = ordered.filter((c) => c.id !== opts.current && rank(c) < Infinity).slice(0, RECENT_SHOWN);
  const items = [...current, ...recent];
  return { items, hidden: choices.length - items.length, searched: false };
}
