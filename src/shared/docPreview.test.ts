import { describe, expect, it } from 'vitest';
import { previewType } from './docPreview';

describe('previewType', () => {
  it('previews a PDF by its type', () => {
    expect(previewType({ name: 'cv.pdf', type: 'application/pdf' })).toBe('application/pdf');
  });

  it('infers the type from the name when the stored type says nothing', () => {
    expect(previewType({ name: 'cv.pdf', type: '' })).toBe('application/pdf');
    expect(previewType({ name: 'cv.pdf', type: 'application/octet-stream' })).toBe('application/pdf');
    expect(previewType({ name: 'scan.JPG', type: '' })).toBe('image/jpeg');
    expect(previewType({ name: 'notes.txt', type: '' })).toBe('text/plain');
  });

  it('reads the name case-insensitively', () => {
    expect(previewType({ name: 'CV.PDF', type: '' })).toBe('application/pdf');
  });

  it('takes images and plain text', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/plain']) {
      expect(previewType({ name: 'x', type })).toBe(type);
    }
  });

  it('has no preview for a document the browser cannot show', () => {
    expect(previewType({
      name: 'cv.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    })).toBeNull();
    expect(previewType({ name: 'cv.docx', type: '' })).toBeNull();
    expect(previewType({ name: 'cv.doc', type: 'application/msword' })).toBeNull();
    expect(previewType({ name: 'cv', type: '' })).toBeNull();
  });

  it('never opens a page or an SVG — a preview has the extension origin', () => {
    expect(previewType({ name: 'cv.pdf', type: 'text/html' })).toBeNull();
    expect(previewType({ name: 'cv.html', type: '' })).toBeNull();
    expect(previewType({ name: 'logo.svg', type: 'image/svg+xml' })).toBeNull();
    expect(previewType({ name: 'logo.svg', type: '' })).toBeNull();
  });

  it('ignores MIME parameters and case', () => {
    expect(previewType({ name: 'a.txt', type: 'Text/Plain; charset=utf-8' })).toBe('text/plain');
  });
});
