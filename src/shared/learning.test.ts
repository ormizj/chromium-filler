import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS } from './defaults';
import {
  answerName, decideLearning, isDistinctive, learningPolicy, normalizeAnswer, samePhone,
  MAX_LONG_ANSWER, MAX_REMEMBERED_LENGTH, type LearnInput, type LearningPolicy,
} from './learning';

const ON: LearningPolicy = { on: true, tickBoxes: true, longAnswers: true };
/** The two kinds of answer this build began remembering, switched off. */
const PLAIN: LearningPolicy = { on: true, tickBoxes: false, longAnswers: false };

const input = (over: Partial<LearnInput> = {}): LearnInput => ({
  kind: 'text',
  value: 'ada@example.test',
  matches: [],
  onForm: true,
  ...over,
  before: { confidence: 'none', filled: false, ...over.before },
});

/** We filled it from a built-in's knowledge of the question. */
const ourFill = (field: string, filledValue: string) =>
  ({ field, confidence: 'high' as const, source: 'heuristic' as const, filled: true, filledValue });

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

describe('answerName', () => {
  it('is the question as the page asked it, without its furniture', () => {
    expect(answerName('Notice period *')).toBe('Notice period');
    expect(answerName('  What is your notice period?  (optional) ')).toBe('What is your notice period?');
    expect(answerName('Salary expectation:')).toBe('Salary expectation');
  });

  it('a very long question is shortened', () => {
    const name = answerName(`Please describe ${'very '.repeat(30)}carefully`);
    expect(name.length).toBeLessThanOrEqual(80);
    expect(name.endsWith('…')).toBe(true);
  });

  it('a box with no words has no name of its own', () => {
    expect(answerName('   ')).toBe('');
  });
});

describe('decideLearning — one rule: next time, the question gets what you left in it', () => {
  /* ---------- linking to a value the user keeps ---------- */

  it('an answer equal to exactly one saved value links the question to it', () => {
    expect(decideLearning(input({ matches: ['email'] }), ON)).toEqual({ link: 'email' });
  });

  it('a low guess the user answered with the same field is promoted', () => {
    const d = decideLearning(input({ matches: ['email'], before: { field: 'email', confidence: 'low', filled: false } }), ON);
    expect(d).toEqual({ link: 'email' });
  });

  it('a confident match the user agrees with teaches nothing new', () => {
    const d = decideLearning(input({ matches: ['email'], before: { field: 'email', confidence: 'high', filled: false } }), ON);
    expect(d).toEqual({});
  });

  it('a short answer links only when it agrees with our guess — "Yes" fits too many questions', () => {
    expect(decideLearning(input({
      kind: 'radio', value: 'Yes', matches: ['c_relocate'], before: { field: 'c_relocate', confidence: 'low', filled: false },
    }), ON)).toEqual({ link: 'c_relocate' });
    // Not our guess: it is this question's own answer instead.
    expect(decideLearning(input({ kind: 'radio', value: 'Yes', matches: ['c_relocate'] }), ON))
      .toEqual({ create: { kind: 'yesNo', value: 'Yes' } });
  });

  it('a fill overwritten with another saved value moves the question to that field', () => {
    const d = decideLearning(input({ value: 'Ada', matches: ['firstName'], before: ourFill('lastName', 'Lovelace') }), ON);
    expect(d).toEqual({ link: 'firstName' });
  });

  it('the international number typed over our local one moves the question — globally, not narrowly', () => {
    const d = decideLearning(input({
      kind: 'tel', value: '+972 54-123-4567', matches: ['phone'], before: ourFill('phoneLocal', '054-1234567'),
    }), ON);
    expect(d).toEqual({ link: 'phone' });
  });

  it('two fields holding the answer link to the one we guessed', () => {
    expect(decideLearning(input({
      value: 'Haifa', matches: ['city', 'state'], before: { field: 'city', confidence: 'low', filled: false },
    }), ON)).toEqual({ link: 'city' });
  });

  it('two fields holding the answer, and no guess between them: the question keeps its own answer', () => {
    expect(decideLearning(input({ value: 'Haifa', matches: ['city', 'state'] }), ON))
      .toEqual({ create: { kind: 'text', value: 'Haifa' } });
  });

  it('long text equal to a saved value still links', () => {
    expect(decideLearning(input({ kind: 'textarea', value: 'My cover note', matches: ['additionalInfo'] }), ON))
      .toEqual({ link: 'additionalInfo' });
  });

  /* ---------- a new answer is remembered ---------- */

  it('an answer no field holds is remembered for that question', () => {
    expect(decideLearning(input({ value: '1 month' }), ON)).toEqual({ create: { kind: 'text', value: '1 month' } });
  });

  it('a yes or no is remembered as a yes/no answer', () => {
    expect(decideLearning(input({ kind: 'select', value: 'no' }), ON)).toEqual({ create: { kind: 'yesNo', value: 'No' } });
    expect(decideLearning(input({ kind: 'radio', value: 'Yes' }), ON)).toEqual({ create: { kind: 'yesNo', value: 'Yes' } });
  });

  it('a short or numeric answer is remembered too — the question is the key, not the value', () => {
    expect(decideLearning(input({ kind: 'number', value: '7' }), ON)).toEqual({ create: { kind: 'text', value: '7' } });
  });

  it('a value typed over a built-in fill is remembered for that question — narrowly; the detail is untouched', () => {
    const d = decideLearning(input({ value: 'Jane Doe', before: ourFill('fullName', 'Ada Lovelace') }), ON);
    expect(d).toEqual({ create: { kind: 'text', value: 'Jane Doe' }, narrow: true });
    expect(d).not.toHaveProperty('save');
    expect(d).not.toHaveProperty('update');
  });

  it('a value typed over a fill a lesson made is remembered under that lesson — no narrowing needed', () => {
    const d = decideLearning(input({
      value: 'Jane Doe', before: { field: 'fullName', confidence: 'high', source: 'lesson', filled: true, filledValue: 'Ada Lovelace' },
    }), ON);
    expect(d).toEqual({ create: { kind: 'text', value: 'Jane Doe' } });
  });

  it('a reformatted fill is the user\'s answer for that question from now on', () => {
    const d = decideLearning(input({ kind: 'tel', value: '050 1234567', before: ourFill('phone', '+972 50-123-4567') }), ON);
    expect(d).toEqual({ create: { kind: 'text', value: '050 1234567' }, narrow: true });
  });

  it('an answer it remembered follows the latest one', () => {
    const d = decideLearning(input({
      value: '2 weeks',
      before: { field: 'c_notice', confidence: 'high', source: 'lesson', filled: true, filledValue: '1 month', learnedField: true },
    }), ON);
    expect(d).toEqual({ update: 'c_notice' });
  });

  it('a field the user made is never updated from a page — the question gets its own answer', () => {
    const d = decideLearning(input({
      value: '2 weeks', before: { field: 'c_notice', confidence: 'high', source: 'keyword', filled: true, filledValue: '1 month' },
    }), ON);
    expect(d).toEqual({ create: { kind: 'text', value: '2 weeks' }, narrow: true });
  });

  /* ---------- the first answer for an empty detail ---------- */

  it('an empty detail takes the first answer typed into its box', () => {
    const d = decideLearning(input({
      value: 'linkedin.com/in/ada', fieldEmpty: true, before: { field: 'linkedin', confidence: 'high', filled: false },
    }), ON);
    expect(d).toEqual({ save: 'linkedin' });
  });

  it('an empty detail takes a choice too, and a long answer, and a yes or no', () => {
    expect(decideLearning(input({
      kind: 'select', value: 'Israel', fieldEmpty: true, before: { field: 'country', confidence: 'high', filled: false },
    }), ON)).toEqual({ save: 'country' });
    expect(decideLearning(input({
      kind: 'textarea', value: 'Available from March.', fieldEmpty: true,
      before: { field: 'additionalInfo', confidence: 'high', filled: false },
    }), ON)).toEqual({ save: 'additionalInfo' });
    expect(decideLearning(input({
      kind: 'radio', value: 'No', fieldEmpty: true, before: { field: 'c_relocate', confidence: 'high', filled: false },
    }), ON)).toEqual({ save: 'c_relocate' });
  });

  it('an answer that is another detail links, rather than saving', () => {
    const d = decideLearning(input({
      value: 'ada@example.test', matches: ['email'], fieldEmpty: true,
      before: { field: 'linkedin', confidence: 'high', filled: false },
    }), ON);
    expect(d).toEqual({ link: 'email' });
  });

  it('a detail that already holds a value is never saved over — the question gets its own answer', () => {
    const d = decideLearning(input({
      value: 'linkedin.com/in/someone', fieldEmpty: false, before: { field: 'linkedin', confidence: 'high', filled: false },
    }), ON);
    expect(d).toEqual({ create: { kind: 'text', value: 'linkedin.com/in/someone' } });
  });

  it('a guess never saves into an empty detail', () => {
    expect(decideLearning(input({
      value: 'London', fieldEmpty: true, before: { field: 'city', confidence: 'low', filled: false },
    }), ON)).toEqual({ create: { kind: 'text', value: 'London' } });
  });

  /* ---------- emptied, set aside, and never kept ---------- */

  it('emptying a built-in fill stops it there, narrowly; emptying anything else means nothing', () => {
    expect(decideLearning(input({ value: '', before: ourFill('city', 'Haifa') }), ON)).toEqual({ ignore: true, narrow: true });
    expect(decideLearning(input({
      value: '', before: { field: 'city', confidence: 'high', source: 'lesson', filled: true, filledValue: 'Haifa' },
    }), ON)).toEqual({ ignore: true });
    expect(decideLearning(input({ value: '' }), ON)).toEqual({});
  });

  it('a question set aside on an earlier page learns nothing until the user says otherwise', () => {
    expect(decideLearning(input({ value: 'ada@example.test', matches: ['email'], before: { confidence: 'none', filled: false, setAside: true } }), ON))
      .toEqual({});
    expect(decideLearning(input({ value: '1 month', before: { confidence: 'none', filled: false, setAside: true } }), ON))
      .toEqual({});
  });

  it('with tick boxes off, a tick box teaches nothing', () => {
    expect(decideLearning(input({ kind: 'checkbox', value: 'Yes', matches: ['c_x'] }), PLAIN)).toEqual({});
    expect(decideLearning(input({ kind: 'checkbox', value: 'No', before: ourFill('c_x', 'Yes') }), PLAIN)).toEqual({});
    expect(decideLearning(input({ kind: 'checkboxes', value: 'English' }), PLAIN)).toEqual({});
  });

  it('a tick box ticked is kept for its own question — never linked to another Yes', () => {
    expect(decideLearning(input({ kind: 'checkbox', value: 'Yes', matches: ['c_x'] }), ON))
      .toEqual({ create: { kind: 'yesNo', value: 'Yes' } });
    expect(decideLearning(input({
      kind: 'checkbox', value: 'Yes', before: { field: 'c_t', confidence: 'high', filled: false, learnedField: true },
    }), ON)).toEqual({ update: 'c_t' });
    expect(decideLearning(input({ kind: 'checkbox', value: 'Yes', onForm: false }), ON)).toEqual({});
  });

  it('a tick box unticked: our tick is left off next time; one never ticked teaches nothing', () => {
    expect(decideLearning(input({ kind: 'checkbox', value: 'No', before: ourFill('c_x', 'Yes') }), ON))
      .toEqual({ ignore: true, narrow: true });
    expect(decideLearning(input({
      kind: 'checkbox', value: 'No', before: { field: 'c_t', confidence: 'high', source: 'lesson', filled: true, filledValue: 'Yes', learnedField: true },
    }), ON)).toEqual({ update: 'c_t' });
    // Ticked and unticked again on this page: the answer kept follows.
    expect(decideLearning(input({
      kind: 'checkbox', value: 'No', before: { field: 'c_t', confidence: 'high', filled: false, learnedField: true },
    }), ON)).toEqual({ update: 'c_t' });
    expect(decideLearning(input({ kind: 'checkbox', value: 'No' }), ON)).toEqual({});
  });

  it('a group of tick boxes keeps the boxes ticked, as one answer', () => {
    expect(decideLearning(input({ kind: 'checkboxes', value: 'English\nHebrew' }), ON))
      .toEqual({ create: { kind: 'choices', value: 'English\nHebrew' } });
    expect(decideLearning(input({
      kind: 'checkboxes', value: 'English', before: { field: 'c_l', confidence: 'high', filled: false, learnedField: true },
    }), ON)).toEqual({ update: 'c_l' });
    expect(decideLearning(input({ kind: 'checkboxes', value: '', before: ourFill('c_l', 'English') }), ON))
      .toEqual({ ignore: true, narrow: true });
  });

  it('with long answers off, long text and rich text are never kept', () => {
    expect(decideLearning(input({ kind: 'textarea', value: 'Dear team, I am writing…' }), PLAIN)).toEqual({});
    expect(decideLearning(input({ kind: 'editable', value: 'hello there' }), PLAIN)).toEqual({});
    expect(decideLearning(input({ value: 'x'.repeat(MAX_REMEMBERED_LENGTH + 1) }), PLAIN)).toEqual({});
  });

  it('a long answer is kept for its question, up to a limit', () => {
    expect(decideLearning(input({ kind: 'textarea', value: 'Dear team, I am writing…' }), ON))
      .toEqual({ create: { kind: 'longText', value: 'Dear team, I am writing…' } });
    expect(decideLearning(input({ kind: 'editable', value: 'hello there' }), ON))
      .toEqual({ create: { kind: 'longText', value: 'hello there' } });
    const long = 'x'.repeat(MAX_REMEMBERED_LENGTH + 1);
    expect(decideLearning(input({ value: long }), ON)).toEqual({ create: { kind: 'longText', value: long } });
    expect(decideLearning(input({ kind: 'textarea', value: 'x'.repeat(MAX_LONG_ANSWER + 1) }), ON)).toEqual({});
    expect(decideLearning(input({
      kind: 'textarea', value: 'A new note', before: { field: 'c_n', confidence: 'high', source: 'lesson', filled: true, filledValue: 'Old note', learnedField: true },
    }), ON)).toEqual({ update: 'c_n' });
  });

  it('editing our fill of a saved long detail is tailoring for one employer — nothing is kept', () => {
    expect(decideLearning(input({
      kind: 'textarea', value: 'Why I want this job…', before: { ...ourFill('additionalInfo', 'Available from March.'), longDetail: true },
    }), ON)).toEqual({});
    expect(decideLearning(input({
      kind: 'textarea', value: 'Why I want this job…', before: ourFill('additionalInfo', 'Available from March.'),
    }), PLAIN)).toEqual({});
  });

  it('a page where nothing was recognised keeps no new answer — it still links a saved value', () => {
    expect(decideLearning(input({ value: 'Question about my order', onForm: false }), ON)).toEqual({});
    expect(decideLearning(input({ matches: ['email'], onForm: false }), ON)).toEqual({ link: 'email' });
  });

  it('an uploaded file named like a stored document is linked to it', () => {
    expect(decideLearning(input({ kind: 'file', value: 'cv.pdf', matches: ['resume'] }), ON)).toEqual({ link: 'resume' });
    expect(decideLearning(input({
      kind: 'file', value: 'cv.pdf', matches: ['resume'], before: { field: 'resume', confidence: 'high', filled: false },
    }), ON)).toEqual({});
    expect(decideLearning(input({ kind: 'file', value: 'other.pdf' }), ON)).toEqual({});
    expect(decideLearning(input({ kind: 'file', value: 'other.pdf', before: ourFill('resume', 'cv.pdf') }), ON)).toEqual({});
  });

  it('learns nothing with the switch off', () => {
    const OFF: LearningPolicy = { on: false, tickBoxes: true, longAnswers: true };
    expect(decideLearning(input({ matches: ['email'] }), OFF)).toEqual({});
    expect(decideLearning(input({ value: '1 month' }), OFF)).toEqual({});
    expect(decideLearning(input({ value: '', before: ourFill('city', 'Haifa') }), OFF)).toEqual({});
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
  it('reads the one switch', () => {
    expect(learningPolicy(DEFAULT_SETTINGS)).toEqual({ on: true, tickBoxes: true, longAnswers: true });
    expect(learningPolicy({ ...DEFAULT_SETTINGS, learnFromTyping: false })).toMatchObject({ on: false });
    expect(learningPolicy({ ...DEFAULT_SETTINGS, learnTickBoxes: false, learnLongAnswers: false }))
      .toEqual({ on: true, tickBoxes: false, longAnswers: false });
  });
});
