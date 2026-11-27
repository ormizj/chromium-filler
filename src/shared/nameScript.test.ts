import { describe, it, expect } from 'vitest';
import { isLatinScript, LATIN_NAME } from './nameScript';

describe('isLatinScript', () => {
  it('Latin letters, accented or not, are Latin', () => {
    expect(isLatinScript('First name')).toBe(true);
    expect(isLatinScript('Prénom')).toBe(true);
    expect(isLatinScript('Résumé *')).toBe(true);
  });

  it('another script is not', () => {
    expect(isLatinScript('שם פרטי')).toBe(false);
    expect(isLatinScript('Имя')).toBe(false);
  });

  it('a label in two scripts is not: the form is a local one', () => {
    expect(isLatinScript('שם פרטי / First name')).toBe(false);
  });

  it('no letters at all says nothing, and counts as Latin', () => {
    expect(isLatinScript('')).toBe(true);
    expect(isLatinScript('123 *')).toBe(true);
  });
});

describe('LATIN_NAME', () => {
  it('pairs each name with its Latin spelling', () => {
    expect(LATIN_NAME).toEqual({ firstName: 'firstNameLatin', lastName: 'lastNameLatin', fullName: 'fullNameLatin' });
  });
});
