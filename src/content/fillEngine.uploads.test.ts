/**
 * Uploads, on their own: jsdom has no `DataTransfer`, so the one write a file input
 * takes is stood in for here — it records the attach, and gives the input a file
 * list the way the browser's own would.
 *
 * The bug these hold: an upload widget that re-draws a *new* `<input type=file>`
 * after taking the file (and again when the user presses its Remove) used to be
 * filled again each time — the site uploading the CV again, and again, and the user
 * unable to remove it with the extension on.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Lesson, Profile } from '../shared/types';
import { isDisplayed } from '../shared/visible';
import { FillEngine, type EngineDeps } from './fillEngine';

const attaches: Array<{ id: string; name: string }> = [];

vi.mock('./fill', async (importOriginal) => {
  const real = await importOriginal<typeof import('./fill')>();
  return {
    ...real,
    fillFileInput: (input: HTMLInputElement, file: File) => {
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      attaches.push({ id: input.id, name: file.name });
      return true;
    },
  };
});

let profile: Profile;
let lessons: Lesson[];
let pageChanged: () => void;

const CV = new File(['%PDF'], 'cv.pdf', { type: 'application/pdf' });

function engine(over: Partial<EngineDeps> = {}): FillEngine {
  return new FillEngine({
    profile: () => profile,
    lessons: () => lessons,
    docs: () => ({ cv: CV, cover: null }),
    onReport: () => {},
    visible: isDisplayed,
    watch: (cb) => { pageChanged = cb; return () => {}; },
    host: 'jobs.test',
    isUserEvent: (e) => (e as Event & { user?: boolean }).user === true,
    ...over,
  });
}

/** The widget swaps its input for a fresh one — what React does after an upload, and on Remove. */
function redraw(id: string): void {
  document.getElementById('w')!.innerHTML = `<label for="${id}">Résumé</label><input id="${id}" type="file" name="resume">`;
}

beforeEach(() => {
  profile = { values: { firstName: 'Ada' }, keywords: {}, customFields: [] };
  lessons = [];
  attaches.length = 0;
  document.body.innerHTML = '<div id="w"><label for="cv1">Résumé</label><input id="cv1" type="file" name="resume"></div>';
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('FillEngine — each document is attached once per page', () => {
  it('attaches the CV once, and not again when the site re-draws its upload box', () => {
    const e = engine();
    e.start();
    e.sweep();
    expect(attaches).toEqual([{ id: 'cv1', name: 'cv.pdf' }]);

    redraw('cv2');
    pageChanged();
    redraw('cv3');
    pageChanged();
    expect(attaches).toHaveLength(1);
    expect((document.getElementById('cv3') as HTMLInputElement).files?.length ?? 0).toBe(0);
    e.stop();
  });

  it('a re-drawn upload box is the same row, not a new one', () => {
    const e = engine();
    e.sweep();
    redraw('cv2');
    e.sweep();
    expect(e.rows).toHaveLength(1);
    expect(e.rows[0]).toMatchObject({ field: 'resume', filled: true });
  });

  it('an upload learned as the CV is not attached twice either', () => {
    lessons = [{
      id: 'l1', signature: { question: 'resume', kind: 'file' }, target: { field: 'resume' },
      label: 'Résumé', createdAt: 0, hits: 0,
    }];
    const e = engine();
    e.sweep();
    redraw('cv2');
    e.sweep();
    expect(attaches).toHaveLength(1);
  });

  it('a second upload for the same document, on the page at once, is left empty and says why', () => {
    lessons = [
      { id: 'l1', signature: { question: 'resume', kind: 'file' }, target: { field: 'resume' }, label: 'Résumé', createdAt: 0, hits: 0 },
      { id: 'l2', signature: { question: 'upload your cv', kind: 'file' }, target: { field: 'resume' }, label: 'Upload your CV', createdAt: 0, hits: 0 },
    ];
    document.body.insertAdjacentHTML('beforeend', '<label for="again">Upload your CV</label><input id="again" type="file">');
    const e = engine();
    e.sweep();
    expect(attaches).toHaveLength(1);
    const again = e.rows.find((r) => r.question === 'Upload your CV');
    expect(again).toMatchObject({ field: 'resume', filled: false, attachedOnce: true });
  });

  it('Reset this page starts over, and attaches it again', () => {
    const e = engine();
    e.sweep();
    e.reset();
    redraw('cv2');
    e.sweep();
    expect(attaches.map((a) => a.id)).toEqual(['cv1', 'cv2']);
  });

  it('choosing the CV for a box from the field menu attaches it, even after it was attached once', () => {
    const e = engine();
    e.sweep();
    document.body.insertAdjacentHTML('beforeend', '<label for="other">Portfolio file</label><input id="other" type="file">');
    e.sweep();
    expect(attaches).toHaveLength(1);
    e.bind(document.getElementById('other')!, { field: 'resume' }, 'l9');
    expect(attaches.map((a) => a.id)).toEqual(['cv1', 'other']);
  });
});
