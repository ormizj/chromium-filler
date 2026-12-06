import { describe, it, expect } from 'vitest';
import { cvFileToFile, fileToCvFile, getDoc, setDoc } from './cvStore';

describe('the stored documents\' type', () => {
  it('a file rebuilt for a site carries the type its name says, never a blank or generic one', () => {
    const data = new TextEncoder().encode('%PDF-1.4').buffer;
    expect(cvFileToFile({ name: 'cv.pdf', type: '', data }).type).toBe('application/pdf');
    expect(cvFileToFile({ name: 'cv.pdf', type: 'application/octet-stream', data }).type).toBe('application/pdf');
    expect(cvFileToFile({ name: 'notes', type: '', data }).type).toBe('application/octet-stream');
  });

  it('is stored as the name says, so it syncs that way too', async () => {
    const picked = new File(['%PDF-1.4'], 'cv.pdf', { type: '' });
    expect((await fileToCvFile(picked)).type).toBe('application/pdf');
    await setDoc('resume', picked);
    expect((await getDoc('resume'))?.type).toBe('application/pdf');
  });
});
