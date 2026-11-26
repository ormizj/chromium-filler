import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS } from './defaults';
import {
  decideLearning, isDistinctive, learningPolicy, looksLikeEdit, normalizeAnswer, samePhone,
  type LearnInput, type LearningPolicy,
} from './learning';

const ON: LearningPolicy = { lessons: true, records: true, firstAnswers: true };

const input = (over: Partial<LearnInput> = {}): LearnInput => ({
  kind: 'text',
  value: 'ada@example.test',
  matches: [],
  before: { confidence: 'none', filled: false },
  ...over,
});

describe('normalizeAnswer', () => {
  it('trims, collapses whitespace and ignores case', () => {
    expect(normalizeAnswer('  Software   Developer ')).toBe('software developer');
  });
});

describe('isDistinctive', () => {
  it('refuses the answers that would match too many questions', () => {
    for (const v of ['Yes', 'no', 'N/A', 'none', 'Other', '3', '12', 'CA', '']) {
      expect(isDistinctive(v), v).toBe(false);
    }
  });

  it('accepts a real answer', () => {
    for (const v of ['Israel', 'ada@example.test', '123', 'Tel Aviv']) {
      expect(isDistinctive(v), v).toBe(true);
    }
  });
});

describe('looksLikeEdit', () => {
  it('a reformatted phone number is an edit of the same value', () => {
    expect(looksLikeEdit('+972 50-123-4567', '050 1234567')).toBe(true);
  });

  it('adding to or trimming our value is an edit', () => {
    expect(looksLikeEdit('Tel Aviv', 'Tel Aviv-Yafo')).toBe(true);
    expect(looksLikeEdit('Ada Lovelace', 'ada lovelace')).toBe(true);
  });

  it('an unrelated value is not', () => {
    expect(looksLikeEdit('Lovelace', 'Acme Corp')).toBe(false);
    expect(looksLikeEdit('Lovelace', 'Lo')).toBe(false);
  });
});

describe('decideLearning', () => {
  it('an answer equal to exactly one profile value is learned as that field', () => {
    expect(decideLearning(input({ matches: ['email'] }), ON)).toEqual({ lesson: { field: 'email' } });
  });

  it('a low guess the user answered with the same field is promoted to a lesson', () => {
    const d = decideLearning(input({ matches: ['email'], before: { field: 'email', confidence: 'low', filled: false } }), ON);
    expect(d).toEqual({ lesson: { field: 'email' } });
  });

  it('a confident match the user agrees with teaches nothing new', () => {
    const d = decideLearning(input({ matches: ['email'], before: { field: 'email', confidence: 'high', filled: false } }), ON);
    expect(d).toEqual({});
  });

  it('a fill overwritten with another profile value moves the question to that field', () => {
    const d = decideLearning(input({
      value: 'Ada', matches: ['firstName'],
      before: { field: 'lastName', confidence: 'high', filled: true, filledValue: 'Lovelace' },
    }), ON);
    expect(d).toEqual({ lesson: { field: 'firstName' } });
  });

  it('two fields with the same value decide nothing — it fails closed', () => {
    expect(decideLearning(input({ value: 'New York', matches: ['city', 'state'] }), ON)).toEqual({});
  });

  it('an answer no field holds is recorded, never learned', () => {
    expect(decideLearning(input({ value: 'Software developer' }), ON)).toEqual({ record: {} });
  });

  it('a value typed over our fill never changes the profile — it stops that fill', () => {
    const d = decideLearning(input({
      value: 'John',
      before: { field: 'firstName', confidence: 'high', filled: true, filledValue: 'Joe' },
    }), ON);
    expect(d).toEqual({ lesson: { ignore: true }, record: { field: 'firstName' } });
    expect(d).not.toHaveProperty('save');
  });

  it('a reformatted fill keeps the fill and changes nothing', () => {
    const d = decideLearning(input({
      kind: 'tel', value: '+972 50 123 4567', matches: ['phone'],
      before: { field: 'phone', confidence: 'high', filled: true, filledValue: '+972501234567' },
    }), ON);
    expect(d).toEqual({});
  });

  it('the international number typed over our local one moves the question to the international field', () => {
    const d = decideLearning(input({
      kind: 'tel', value: '+972 54-123-4567', matches: ['phone'],
      before: { field: 'phoneLocal', confidence: 'high', filled: true, filledValue: '054-1234567' },
    }), ON);
    expect(d).toEqual({ lesson: { field: 'phone' } });
  });

  it('a yes/no choice changed over our fill never changes the profile, even when another field says the same', () => {
    const d = decideLearning(input({
      kind: 'radio', value: 'No', matches: ['c_sponsor'],
      before: { field: 'c_relocate', confidence: 'high', filled: true, filledValue: 'Yes' },
    }), ON);
    expect(d).toEqual({});
  });

  it('typing over our fill with what two other fields hold decides nothing', () => {
    const d = decideLearning(input({
      value: 'Haifa', matches: ['city', 'state'],
      before: { field: 'address', confidence: 'high', filled: true, filledValue: 'Herzl 1' },
    }), ON);
    expect(d).toEqual({});
  });

  it('a file or a checkbox never changes the profile', () => {
    expect(decideLearning(input({
      kind: 'file', value: 'other.pdf', before: { field: 'resume', confidence: 'high', filled: true, filledValue: 'cv.pdf' },
    }), ON)).toEqual({});
    expect(decideLearning(input({
      kind: 'checkbox', value: 'No', before: { field: 'c_x', confidence: 'high', filled: true, filledValue: 'Yes' },
    }), ON)).toEqual({});
  });

  it('an unrelated value typed over our fill stops that fill', () => {
    const d = decideLearning(input({
      value: 'Acme Corp',
      before: { field: 'lastName', confidence: 'high', filled: true, filledValue: 'Lovelace' },
    }), ON);
    expect(d).toEqual({ lesson: { ignore: true }, record: { field: 'lastName' } });
  });

  it('a tweak of our fill keeps the fill, and is recorded against the field it edits', () => {
    const d = decideLearning(input({
      kind: 'tel', value: '050 1234567',
      before: { field: 'phone', confidence: 'high', filled: true, filledValue: '+972 50-123-4567' },
    }), ON);
    expect(d).toEqual({ record: { field: 'phone' } });
  });

  it('an empty detail takes the first answer typed into its box', () => {
    const d = decideLearning(input({
      value: 'linkedin.com/in/ada', fieldEmpty: true,
      before: { field: 'linkedin', confidence: 'high', filled: false },
    }), ON);
    expect(d).toEqual({ save: { field: 'linkedin' } });
  });

  it('an empty detail takes a choice too, and a long answer, and a yes or no', () => {
    const before = { field: 'country', confidence: 'high' as const, filled: false };
    expect(decideLearning(input({ kind: 'select', value: 'Israel', fieldEmpty: true, before }), ON))
      .toEqual({ save: { field: 'country' } });
    expect(decideLearning(input({
      kind: 'textarea', value: 'Available from March.', fieldEmpty: true,
      before: { field: 'additionalInfo', confidence: 'high', filled: false },
    }), ON)).toEqual({ save: { field: 'additionalInfo' } });
    expect(decideLearning(input({
      kind: 'radio', value: 'No', fieldEmpty: true,
      before: { field: 'c_relocate', confidence: 'high', filled: false },
    }), ON)).toEqual({ save: { field: 'c_relocate' } });
  });

  it('an answer that is another detail is a lesson, not a save', () => {
    const d = decideLearning(input({
      value: 'ada@example.test', matches: ['email'], fieldEmpty: true,
      before: { field: 'linkedin', confidence: 'high', filled: false },
    }), ON);
    expect(d).toEqual({ lesson: { field: 'email' } });
  });

  it('a detail that already holds a value is never saved over', () => {
    const d = decideLearning(input({
      value: 'linkedin.com/in/ada', fieldEmpty: false,
      before: { field: 'linkedin', confidence: 'high', filled: false },
    }), ON);
    expect(d).toEqual({ record: {} });
  });

  it('a guess, a checkbox or an upload never saves into an empty detail', () => {
    expect(decideLearning(input({
      value: 'London', fieldEmpty: true, before: { field: 'city', confidence: 'low', filled: false },
    }), ON)).toEqual({ record: {} });
    expect(decideLearning(input({
      kind: 'checkbox', value: 'Yes', fieldEmpty: true, before: { field: 'c_x', confidence: 'high', filled: false },
    }), ON)).toEqual({});
    expect(decideLearning(input({
      kind: 'file', value: 'cv.pdf', fieldEmpty: true, before: { field: 'resume', confidence: 'high', filled: false },
    }), ON)).toEqual({});
  });

  it('with first answers off, an empty detail is only recorded', () => {
    const d = decideLearning(input({
      value: 'linkedin.com/in/ada', fieldEmpty: true,
      before: { field: 'linkedin', confidence: 'high', filled: false },
    }), { ...ON, firstAnswers: false });
    expect(d).toEqual({ record: {} });
  });

  it('an answer typed into a recognised box we had nothing to fill with is only recorded', () => {
    const d = decideLearning(input({
      value: 'linkedin.com/in/ada', before: { field: 'linkedin', confidence: 'high', filled: false },
    }), ON);
    expect(d).toEqual({ record: {} });
  });

  it('clearing our fill stops it; clearing anything else means nothing', () => {
    expect(decideLearning(input({
      value: '', before: { field: 'city', confidence: 'high', filled: true, filledValue: 'Haifa' },
    }), ON)).toEqual({ lesson: { ignore: true } });
    expect(decideLearning(input({ value: '' }), ON)).toEqual({});
  });

  it('a yes or no never becomes a lesson, even when one field holds it', () => {
    expect(decideLearning(input({ kind: 'radio', value: 'Yes', matches: ['c_relocate'] }), ON)).toEqual({});
    expect(decideLearning(input({ kind: 'radio', value: 'Yes' }), ON)).toEqual({ record: {} });
  });

  it('a checkbox teaches nothing — one "Yes" field would tick every consent box', () => {
    expect(decideLearning(input({ kind: 'checkbox', value: 'Yes', matches: ['c_x'] }), ON)).toEqual({});
  });

  it('long text and rich text are never recorded', () => {
    expect(decideLearning(input({ kind: 'textarea', value: 'Dear team, I am writing…' }), ON)).toEqual({});
    expect(decideLearning(input({ kind: 'editable', value: 'hello there' }), ON)).toEqual({});
    expect(decideLearning(input({ value: 'x'.repeat(121) }), ON)).toEqual({});
  });

  it('long text that equals a profile value is still learned', () => {
    expect(decideLearning(input({ kind: 'textarea', value: 'My cover note', matches: ['additionalInfo'] }), ON))
      .toEqual({ lesson: { field: 'additionalInfo' } });
  });

  it('an uploaded file named like a stored document is learned as it', () => {
    expect(decideLearning(input({ kind: 'file', value: 'cv.pdf', matches: ['resume'] }), ON)).toEqual({ lesson: { field: 'resume' } });
    expect(decideLearning(input({ kind: 'file', value: 'other.pdf' }), ON)).toEqual({});
  });

  it('follows the policy: no lessons, no records', () => {
    expect(decideLearning(input({ matches: ['email'] }), { ...ON, lessons: false })).toEqual({});
    expect(decideLearning(input({ value: 'Software developer' }), { ...ON, records: false })).toEqual({});
  });
});

describe('samePhone', () => {
  it('one number written two ways is the same number', () => {
    expect(samePhone('+1 (555) 123-4567', '+1 555 123 4567')).toBe(true);
    expect(samePhone('054-123-4567', '0541234567')).toBe(true);
  });

  it('the local and the international number are not the same', () => {
    expect(samePhone('+972 54-123-4567', '054-123-4567')).toBe(false);
  });

  it('only phone-shaped text, with enough digits, is compared this way', () => {
    expect(samePhone('12 Main St', '12')).toBe(false);
    expect(samePhone('123-45', '12345')).toBe(false);
    expect(samePhone('Flat 1234567', '1234567')).toBe(false);
  });
});

describe('learningPolicy', () => {
  it('reads the three settings', () => {
    expect(learningPolicy(DEFAULT_SETTINGS)).toEqual({ lessons: true, records: true, firstAnswers: true });
    expect(learningPolicy({ ...DEFAULT_SETTINGS, rememberTypedAnswers: false })).toMatchObject({ records: false });
    expect(learningPolicy({ ...DEFAULT_SETTINGS, learnFromTyping: false })).toMatchObject({ lessons: false });
    expect(learningPolicy({ ...DEFAULT_SETTINGS, fillEmptyDetails: false })).toMatchObject({ firstAnswers: false });
  });
});
