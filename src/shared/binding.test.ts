import { describe, it, expect } from 'vitest';
import type { Profile } from './types';
import { ALL_SHOWN_UP_TO, RECENT_SHOWN, RESULTS_SHOWN, bindChoices, menuView, previewOf, type BindChoice } from './binding';

const PROFILE: Profile = {
  values: {
    email: 'ada@example.test', phone: '+1 555 123 4567', phoneLocal: '020 7946 0958', firstName: 'Ada',
    country: 'Israel', additionalInfo: 'Available from March.\n\nThanks for reading this far, I hope it helps.',
  },
  customFields: [
    { id: 'c_notice', label: 'Notice period', kind: 'text', value: '1 month', keywords: [] },
    { id: 'c_relocate', label: 'Willing to relocate', kind: 'yesNo', value: 'Yes', keywords: [] },
    { id: 'c_empty', label: 'Salary', kind: 'text', value: '', keywords: [] },
  ],
};
const DOCS = { cv: 'cv.pdf', cover: 'cover.pdf' };

const ids = (list: ReturnType<typeof bindChoices>) => list.map((c) => c.id);

describe('bindChoices', () => {
  it('offers every detail that holds a value, built-ins in reading order, then your own', () => {
    expect(ids(bindChoices(PROFILE, 'text', DOCS))).toEqual([
      'email', 'phone', 'phoneLocal', 'firstName', 'country', 'additionalInfo', 'c_notice', 'c_relocate',
    ]);
  });

  it('offers the parts of a phone number only on a phone box, or a list that shows one', () => {
    const p = { ...PROFILE, values: { ...PROFILE.values, phone: '+972 54-123-4567', phoneLocal: '054-123-4567' } };
    expect(ids(bindChoices(p, 'text', DOCS))).not.toContain('phonePrefix');
    expect(ids(bindChoices(p, 'tel', DOCS))).toEqual(expect.arrayContaining(['phoneCountryCode', 'phonePrefix', 'phoneAfterPrefix']));
    expect(ids(bindChoices(p, 'text', DOCS, undefined, { phoneBox: true }))).toContain('phonePrefix');
    const fits = (_v: string, id: string) => id === 'phonePrefix';
    expect(ids(bindChoices(p, 'select', DOCS, fits))).toEqual(['phonePrefix']);
  });

  it('never offers an empty detail or the documents for a text box', () => {
    const list = ids(bindChoices(PROFILE, 'textarea', DOCS));
    expect(list).not.toContain('c_empty');
    expect(list).not.toContain('resume');
    expect(list).not.toContain('coverLetter');
  });

  it('a cover letter kept as text is offered to a text box', () => {
    const p = { ...PROFILE, values: { ...PROFILE.values, coverLetter: 'Dear team' } };
    expect(ids(bindChoices(p, 'textarea', DOCS))).toContain('coverLetter');
  });

  it('an upload is offered the stored documents and nothing else', () => {
    expect(bindChoices(PROFILE, 'file', DOCS)).toEqual([
      { id: 'resume', label: 'Résumé / CV', preview: 'cv.pdf', text: 'cv.pdf', target: { field: 'resume' } },
      { id: 'coverLetter', label: 'Cover letter', preview: 'cover.pdf', text: 'cover.pdf', target: { field: 'coverLetter' } },
    ]);
    expect(bindChoices(PROFILE, 'file', {})).toEqual([]);
  });

  it('a tick box is offered your yes/no fields only', () => {
    expect(ids(bindChoices(PROFILE, 'checkbox', DOCS))).toEqual(['c_relocate']);
  });

  it('a drop-down or a choice is offered only the answers it can show', () => {
    const fits = (v: string) => v === 'Israel' || v === 'Yes';
    expect(ids(bindChoices(PROFILE, 'select', DOCS, fits))).toEqual(['country', 'c_relocate']);
    expect(ids(bindChoices(PROFILE, 'radio', DOCS, fits))).toEqual(['country', 'c_relocate']);
  });


  it('each choice says what it would put in, on one short line', () => {
    const info = bindChoices(PROFILE, 'textarea', DOCS).find((c) => c.id === 'additionalInfo')!;
    expect(info.preview).not.toContain('\n');
    expect(info.preview.length).toBeLessThanOrEqual(40);
    expect(info.preview.endsWith('…')).toBe(true);
    expect(bindChoices(PROFILE, 'text', DOCS).find((c) => c.id === 'c_notice')).toMatchObject({
      label: 'Notice period', preview: '1 month', target: { field: 'c_notice' },
    });
  });
});

describe('menuView', () => {
  const many: BindChoice[] = Array.from({ length: 20 }, (_, i) => ({
    id: `c_${i}`, label: `Detail ${i}`, preview: `value ${i}`, text: `value ${i}`, target: { field: `c_${i}` },
  }));
  many[7] = { ...many[7], label: 'Notice period', preview: '1 month', text: '1 month' };
  many[12] = { ...many[12], label: 'Address', preview: '12 Rue de Rivoli, Paris…', text: '12 Rue de Rivoli, Paris, 75001' };
  const vids = (v: ReturnType<typeof menuView>) => v.items.map((c) => c.id);

  it('a few values are all shown: what fills the box first, then your recent picks, then reading order', () => {
    const few = many.slice(0, ALL_SHOWN_UP_TO);
    const v = menuView(few, { recent: ['c_4', 'c_2'], current: 'c_3' });
    expect(vids(v)).toEqual(['c_3', 'c_4', 'c_2', 'c_0', 'c_1', 'c_5']);
    expect(v.hidden).toBe(0);
  });

  it('many values: only what fills the box and your recent picks, the rest behind the search', () => {
    const v = menuView(many, { recent: ['c_9', 'c_1', 'c_3', 'c_4', 'c_5', 'c_6', 'c_8'], current: 'c_1' });
    expect(vids(v)).toEqual(['c_1', 'c_9', 'c_3', 'c_4', 'c_5', 'c_6']);
    expect(v.items.length).toBe(1 + RECENT_SHOWN);
    expect(v.hidden).toBe(20 - v.items.length);
    expect(v.searched).toBe(false);
  });

  it('many values and no picks yet: nothing but the search', () => {
    const v = menuView(many, { recent: [] });
    expect(v.items).toEqual([]);
    expect(v.hidden).toBe(20);
  });

  it('a pick no longer on offer is skipped', () => {
    expect(vids(menuView(many, { recent: ['c_gone', 'c_2'] }))).toEqual(['c_2']);
  });

  it('a search finds a detail by its name or by any part of its whole value', () => {
    expect(vids(menuView(many, { query: 'notice', recent: [] }))).toEqual(['c_7']);
    expect(vids(menuView(many, { query: '75001', recent: [] }))).toEqual(['c_12']);
    expect(vids(menuView(many, { query: 'rivoli paris', recent: [] }))).toEqual(['c_12']);
    expect(menuView(many, { query: 'nothing like it', recent: [] })).toMatchObject({ items: [], hidden: 0, searched: true });
  });

  it('a broad search shows the first few, recent picks first, and says how many more match', () => {
    const v = menuView(many, { query: 'detail', recent: ['c_15'] });
    expect(v.items[0].id).toBe('c_15');
    expect(v.items.length).toBe(RESULTS_SHOWN);
    expect(v.hidden).toBe(18 - RESULTS_SHOWN);
  });
});

describe('previewOf', () => {
  it('collapses whitespace and cuts long values', () => {
    expect(previewOf('  a \n b  ')).toBe('a b');
    expect(previewOf('x'.repeat(50), 10)).toBe(`${'x'.repeat(9)}…`);
  });
});
