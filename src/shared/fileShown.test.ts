import { describe, it, expect } from 'vitest';
import { showsFileName } from './fileShown';

describe('showsFileName', () => {
  it('finds the whole file name, as a site lists it after taking the file', () => {
    expect(showsFileName('Résumé cv.pdf Remove', 'cv.pdf')).toBe(true);
    expect(showsFileName('cv.pdf (120 KB)', 'cv.pdf')).toBe(true);
    expect(showsFileName('cv.pdf✕', 'cv.pdf')).toBe(true);
    expect(showsFileName('Remove cv.pdf', 'cv.pdf')).toBe(true);
    expect(showsFileName('Uploaded cv.pdf.', 'cv.pdf')).toBe(true);
  });

  it('ignores case and spacing', () => {
    expect(showsFileName('Uploaded: CV.PDF', 'cv.pdf')).toBe(true);
    expect(showsFileName('Ada  Lovelace\n CV.pdf', 'Ada Lovelace CV.pdf')).toBe(true);
  });

  it('does not take another file whose name contains this one', () => {
    expect(showsFileName('my_cv.pdf', 'cv.pdf')).toBe(false);
    expect(showsFileName('old-cv.pdf', 'cv.pdf')).toBe(false);
    expect(showsFileName('cv.pdf.bak', 'cv.pdf')).toBe(false);
    expect(showsFileName('cv.pdfx', 'cv.pdf')).toBe(false);
    expect(showsFileName('2cv.pdf', 'cv.pdf')).toBe(false);
  });

  it('needs the extension: the word alone is not the file', () => {
    expect(showsFileName('Upload your CV (pdf)', 'cv.pdf')).toBe(false);
    expect(showsFileName('Attach your cv', 'cv.pdf')).toBe(false);
  });

  it('finds the name a second time when the first is part of another', () => {
    expect(showsFileName('my_cv.pdf and cv.pdf', 'cv.pdf')).toBe(true);
  });

  it('an empty name is never shown', () => {
    expect(showsFileName('anything', '')).toBe(false);
    expect(showsFileName('anything', '   ')).toBe(false);
  });
});
