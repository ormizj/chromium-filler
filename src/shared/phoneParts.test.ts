import { describe, expect, it } from 'vitest';
import { derivePhoneParts, dialCodeOf, isPhonePart, samePhonePart } from './phoneParts';

describe('derivePhoneParts', () => {
  it('splits an Israeli number at the separators the user wrote', () => {
    expect(derivePhoneParts('+972 54-123-4567', '054-123-4567')).toEqual({
      phoneCountryCode: '+972',
      phoneAfterCode: '54-123-4567',
      phonePrefix: '054',
      phoneAfterPrefix: '1234567',
      phoneLocalPrefix: '123',
      phoneLocalSuffix: '4567',
    });
  });

  it('takes the prefix from the local number, with its trunk 0', () => {
    const p = derivePhoneParts('+972 54 1234567', '054-1234567');
    expect(p.phonePrefix).toBe('054');
    expect(p.phoneAfterPrefix).toBe('1234567');
    // One group after the prefix: there is nothing to split it into two.
    expect(p.phoneLocalPrefix).toBeUndefined();
    expect(p.phoneLocalSuffix).toBeUndefined();
  });

  it('splits a US number into area code, exchange and line', () => {
    expect(derivePhoneParts('+1 (555) 123-4567')).toEqual({
      phoneCountryCode: '+1',
      phoneAfterCode: '(555) 123-4567',
      phonePrefix: '555',
      phoneAfterPrefix: '1234567',
      phoneLocalPrefix: '123',
      phoneLocalSuffix: '4567',
    });
  });

  it('splits a US number written as one run of digits by the fixed 3-3-4 plan', () => {
    const p = derivePhoneParts('+1 5551234567');
    expect(p.phonePrefix).toBe('555');
    expect(p.phoneLocalPrefix).toBe('123');
    expect(p.phoneLocalSuffix).toBe('4567');
  });

  it('splits an Israeli local number with no separators by the numbering plan', () => {
    const mobile = derivePhoneParts('+972 541234567', '0541234567');
    expect(mobile.phonePrefix).toBe('054');
    expect(mobile.phoneAfterPrefix).toBe('1234567');
    const landline = derivePhoneParts('+972 31234567', '031234567');
    expect(landline.phonePrefix).toBe('03');
    expect(landline.phoneAfterPrefix).toBe('1234567');
  });

  it('finds the country code of an unspaced number from the local one', () => {
    const p = derivePhoneParts('+972541234567', '054-123-4567');
    expect(p.phoneCountryCode).toBe('+972');
    expect(p.phoneAfterCode).toBe('541234567');
  });

  it('trusts the spacing over a local number that is another number altogether', () => {
    const p = derivePhoneParts('+1 555 123 4567', '020 7946 0958');
    expect(p.phoneCountryCode).toBe('+1');
    expect(p.phoneAfterCode).toBe('555 123 4567');
    // The prefix is the local number's: that is the number a local form asks for.
    expect(p.phonePrefix).toBe('020');
  });

  it('moves a misplaced space when the local number is the same number', () => {
    const p = derivePhoneParts('+97254 1234567', '054-1234567');
    expect(p.phoneCountryCode).toBe('+972');
    expect(p.phoneAfterCode).toBe('541234567');
  });

  it('accepts 00 for +', () => {
    expect(derivePhoneParts('00972 54-123-4567').phoneCountryCode).toBe('+972');
  });

  it('splits the code off an unspaced international number — country codes are prefix-free', () => {
    const p = derivePhoneParts('+972541234567');
    expect(p.phoneCountryCode).toBe('+972');
    expect(p.phoneAfterCode).toBe('541234567');
    expect(derivePhoneParts('+15551234567').phoneCountryCode).toBe('+1');
    expect(derivePhoneParts('0044 7946095800').phoneCountryCode).toBe('+44');
  });

  it('fails closed on an unspaced number whose code is no country\'s', () => {
    const p = derivePhoneParts('+999541234567');
    expect(p.phoneCountryCode).toBeUndefined();
    expect(p.phoneAfterCode).toBeUndefined();
  });

  it('fails closed on a run of digits in a plan it does not know', () => {
    const p = derivePhoneParts('+44 2071234567', '02071234567');
    expect(p.phoneCountryCode).toBe('+44');
    expect(p.phonePrefix).toBeUndefined();
    expect(p.phoneAfterPrefix).toBeUndefined();
  });

  it('derives nothing from something that is not a phone number', () => {
    expect(derivePhoneParts('call me', 'ask')).toEqual({});
    expect(derivePhoneParts(undefined, undefined)).toEqual({});
  });

  it('splits a local number alone, without a country code', () => {
    const p = derivePhoneParts(undefined, '054-123-4567');
    expect(p.phoneCountryCode).toBeUndefined();
    expect(p.phonePrefix).toBe('054');
    expect(p.phoneAfterPrefix).toBe('1234567');
  });
});

describe('dialCodeOf', () => {
  it('reads a dial code written in an option', () => {
    expect(dialCodeOf('Israel (+972)')).toBe('972');
    expect(dialCodeOf('+1')).toBe('1');
    expect(dialCodeOf('IL +972')).toBe('972');
    expect(dialCodeOf('Israel')).toBeUndefined();
    expect(dialCodeOf('054')).toBeUndefined();
  });
});

describe('samePhonePart', () => {
  it('compares a part by its digits', () => {
    expect(samePhonePart('972', '+972')).toBe(true);
    expect(samePhonePart('123-4567', '1234567')).toBe(true);
    expect(samePhonePart('54', '054')).toBe(true);
    expect(samePhonePart('+1', '+972')).toBe(false);
    expect(samePhonePart('abc', 'abc')).toBe(false);
  });
});

describe('isPhonePart', () => {
  it('names the derived fields', () => {
    expect(isPhonePart('phonePrefix')).toBe(true);
    expect(isPhonePart('phone')).toBe(false);
    expect(isPhonePart('c_123')).toBe(false);
  });
});
