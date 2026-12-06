import { describe, it, expect } from 'vitest';
import { accepts, acceptList, fileTypeFor, takesDocuments } from './docType';

describe('fileTypeFor', () => {
  it('a blank or generic type is read off the file name, as the browser\'s own picker would', () => {
    expect(fileTypeFor('cv.pdf', '')).toBe('application/pdf');
    expect(fileTypeFor('cv.PDF', 'application/octet-stream')).toBe('application/pdf');
    expect(fileTypeFor('cv.docx', '')).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect(fileTypeFor('cv.doc', 'application/x-download')).toBe('application/msword');
    expect(fileTypeFor('photo.jpeg', '')).toBe('image/jpeg');
  });

  it('a type that disagrees with the name gives way to the name', () => {
    expect(fileTypeFor('cv.pdf', 'application/x-pdf')).toBe('application/pdf');
    expect(fileTypeFor('cv.pdf', 'text/plain')).toBe('application/pdf');
  });

  it('a name it does not know keeps the stored type, or the generic one', () => {
    expect(fileTypeFor('cv.pages', 'application/vnd.apple.pages')).toBe('application/vnd.apple.pages');
    expect(fileTypeFor('cv', '')).toBe('application/octet-stream');
  });
});

describe('accepts', () => {
  it('no accept takes anything', () => {
    expect(accepts('', 'cv.pdf', 'application/pdf')).toBe(true);
    expect(accepts(null, 'cv.pdf', 'application/pdf')).toBe(true);
  });

  it('by extension, by exact type, by wildcard — any one of them', () => {
    expect(accepts('.pdf,.doc,.docx', 'CV.PDF', 'application/pdf')).toBe(true);
    expect(accepts('application/pdf', 'cv.pdf', 'application/pdf')).toBe(true);
    expect(accepts('image/*', 'cv.pdf', 'application/pdf')).toBe(false);
    expect(accepts('image/*', 'me.png', 'image/png')).toBe(true);
    expect(accepts(' .jpg , .png ', 'cv.pdf', 'application/pdf')).toBe(false);
    expect(accepts('.doc,.docx', 'cv.pdf', 'application/pdf')).toBe(false);
  });

  it('the type is the one we hand over: a blank stored type no longer slips past or trips it', () => {
    expect(accepts('application/pdf', 'cv.pdf', fileTypeFor('cv.pdf', ''))).toBe(true);
  });
});

describe('takesDocuments', () => {
  it('a box that takes a PDF, a Word file or a text file — or anything — takes documents', () => {
    expect(takesDocuments('')).toBe(true);
    expect(takesDocuments('.doc,.docx')).toBe(true);
    expect(takesDocuments('application/pdf')).toBe(true);
    expect(takesDocuments('image/*')).toBe(false);
    expect(takesDocuments('.jpg, .png')).toBe(false);
  });
});

describe('acceptList', () => {
  it('says what a box takes in a few words', () => {
    expect(acceptList('.jpg,.png')).toBe('.jpg, .png');
    expect(acceptList('image/*')).toBe('images');
    expect(acceptList('application/pdf, .doc')).toBe('.pdf, .doc');
    expect(acceptList('application/x-thing')).toBe('application/x-thing');
  });
});
