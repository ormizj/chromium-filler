import { describe, it, expect } from 'vitest';
import type { Profile } from './types';
import { bindChoices, previewOf } from './binding';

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
      { id: 'resume', label: 'Résumé / CV', preview: 'cv.pdf', target: { field: 'resume' } },
      { id: 'coverLetter', label: 'Cover letter', preview: 'cover.pdf', target: { field: 'coverLetter' } },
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

  it('puts the fields you chose most recently first, the rest in reading order', () => {
    const recency = new Map<string, number>([['c_notice', 9], ['country', 4]]);
    expect(ids(bindChoices(PROFILE, 'text', DOCS, undefined, { recency }))).toEqual([
      'c_notice', 'country', 'email', 'phone', 'phoneLocal', 'firstName', 'additionalInfo', 'c_relocate',
    ]);
  });

  it('orders the documents by recent choice too', () => {
    const recency = new Map<string, number>([['coverLetter', 2]]);
    expect(ids(bindChoices(PROFILE, 'file', DOCS, undefined, { recency }))).toEqual(['coverLetter', 'resume']);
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

describe('previewOf', () => {
  it('collapses whitespace and cuts long values', () => {
    expect(previewOf('  a \n b  ')).toBe('a b');
    expect(previewOf('x'.repeat(50), 10)).toBe(`${'x'.repeat(9)}…`);
  });
});
