import { describe, it, expect } from 'vitest';
import { countryOf, dialOf, isosForDial, splitDialCode, countryNames } from './countries';

describe('countryOf — which country an option or a profile value names', () => {
  it('reads a name, in English and in the page\'s language', () => {
    expect(countryOf('Israel')).toBe('IL');
    expect(countryOf('ישראל', ['he'])).toBe('IL');
    expect(countryOf('Deutschland', ['de'])).toBe('DE');
    expect(countryOf('United Kingdom')).toBe('GB');
  });

  it('reads a code, two letters or three', () => {
    expect(countryOf('IL')).toBe('IL');
    expect(countryOf('isr')).toBe('IL');
    expect(countryOf('GBR')).toBe('GB');
  });

  it('reads the names people and lists write instead', () => {
    expect(countryOf('USA')).toBe('US');
    expect(countryOf('United States of America')).toBe('US');
    expect(countryOf('UK')).toBe('GB');
    expect(countryOf('Great Britain')).toBe('GB');
    expect(countryOf('Korea, Republic of')).toBe('KR');
    expect(countryOf('Russian Federation')).toBe('RU');
    expect(countryOf('Türkiye')).toBe('TR');
    expect(countryOf('Turkey')).toBe('TR');
    expect(countryOf('Czech Republic')).toBe('CZ');
    expect(countryOf('Holland')).toBe('NL');
    expect(countryOf('Côte d’Ivoire')).toBe('CI');
    expect(countryOf("Cote d'Ivoire")).toBe('CI');
  });

  it('looks past a flag, a dial code and brackets', () => {
    expect(countryOf('🇮🇱 Israel')).toBe('IL');
    expect(countryOf('Israel (+972)')).toBe('IL');
    expect(countryOf('+972 Israel')).toBe('IL');
    expect(countryOf('🇮🇱')).toBe('IL');
  });

  it('names nothing it cannot be sure of', () => {
    expect(countryOf('')).toBeUndefined();
    expect(countryOf('+972')).toBeUndefined();
    expect(countryOf('Select a country')).toBeUndefined();
    expect(countryOf('Tel Aviv')).toBeUndefined();
    expect(countryOf('Korea')).toBeUndefined();
    expect(countryOf('Congo')).toBeUndefined();
  });
});

describe('dial codes', () => {
  it('knows a country\'s code, and the countries sharing one', () => {
    expect(dialOf('IL')).toBe('972');
    expect(dialOf('GB')).toBe('44');
    expect(isosForDial('972')).toEqual(['IL']);
    expect(isosForDial('+1')).toEqual(expect.arrayContaining(['US', 'CA']));
    expect(isosForDial('44')).toEqual(expect.arrayContaining(['GB', 'IM', 'JE', 'GG']));
    expect(isosForDial('999')).toEqual([]);
  });

  it('splits the code off a number written in one run — codes are prefix-free', () => {
    expect(splitDialCode('972541234567')).toEqual({ code: '972', rest: '541234567' });
    expect(splitDialCode('15551234567')).toEqual({ code: '1', rest: '5551234567' });
    expect(splitDialCode('447946095800')).toEqual({ code: '44', rest: '7946095800' });
    expect(splitDialCode('2125551234')).toEqual({ code: '212', rest: '5551234' });
    expect(splitDialCode('999123')).toBeUndefined();
  });
});

describe('countryNames', () => {
  it('names a country in each language asked, English first', () => {
    const names = countryNames('IL', ['he']);
    expect(names[0]).toBe('Israel');
    expect(names).toContain('ישראל');
  });
});
