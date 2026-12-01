import { describe, it, expect } from 'vitest';
import { emailMismatch, profileEmail } from './syncIdentity';
import { emptySnapshot, type Snapshot } from './syncState';

function withEmail(value: unknown, at = 1): Snapshot {
  return { ...emptySnapshot(), state: { 'profile.values.email': { at, value } } };
}

describe('profileEmail', () => {
  it('reads the profile email unit, trimmed and lower-cased', () => {
    expect(profileEmail(withEmail('  Ada@Example.COM '))).toBe('ada@example.com');
  });

  it('is undefined when the unit is absent, removed or blank', () => {
    expect(profileEmail(emptySnapshot())).toBeUndefined();
    expect(profileEmail(withEmail(null))).toBeUndefined();
    expect(profileEmail(withEmail('   '))).toBeUndefined();
    expect(profileEmail(withEmail(42))).toBeUndefined();
  });
});

describe('emailMismatch', () => {
  it('lets two sides with the same email merge, whatever the case or spacing', () => {
    expect(emailMismatch(withEmail('ada@example.com'), withEmail(' ADA@example.com'))).toBeUndefined();
  });

  it('lets a side with no email merge with anything — a fresh browser, a fresh file', () => {
    expect(emailMismatch(emptySnapshot(), withEmail('ada@example.com'))).toBeUndefined();
    expect(emailMismatch(withEmail('ada@example.com'), emptySnapshot())).toBeUndefined();
    expect(emailMismatch(withEmail(null), withEmail('ada@example.com'))).toBeUndefined();
    expect(emailMismatch(emptySnapshot(), emptySnapshot())).toBeUndefined();
  });

  it('names both emails when each side holds a different one', () => {
    expect(emailMismatch(withEmail('ada@example.com'), withEmail('Grace@example.com'))).toEqual({
      local: 'ada@example.com',
      remote: 'grace@example.com',
    });
  });
});
