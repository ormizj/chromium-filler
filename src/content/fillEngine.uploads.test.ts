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
import { FillEngine, UPLOAD_MAX_WAIT_MS, UPLOAD_QUIET_MS, type EngineDeps } from './fillEngine';

const attaches: Array<{ id: string; name: string }> = [];

vi.mock('./fill', async (importOriginal) => {
  const real = await importOriginal<typeof import('./fill')>();
  return {
    ...real,
    // The real contract (`fill.test.ts`): the file is handed over, the attach is on
    // record, and only then does the site hear of it — whatever it does next.
    fillFileInput: (input: HTMLInputElement, file: File, onHanded?: () => void) => {
      Object.defineProperty(input, 'files', { value: [file], configurable: true, writable: true });
      onHanded?.();
      attaches.push({ id: input.id, name: file.name });
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    },
  };
});

let profile: Profile;
let lessons: Lesson[];
let pageChanged: () => void;

const CV = new File(['%PDF'], 'cv.pdf', { type: 'application/pdf' });
const LETTER = new File(['%PDF'], 'letter.pdf', { type: 'application/pdf' });

function engine(over: Partial<EngineDeps> = {}): FillEngine {
  return new FillEngine({
    profile: () => profile,
    lessons: () => lessons,
    docs: () => ({ cv: CV, cover: LETTER }),
    onReport: () => {},
    visible: isDisplayed,
    watch: (cb) => { pageChanged = cb; return () => {}; },
    host: 'jobs.test',
    isUserEvent: (e) => (e as Event & { user?: boolean }).user === true,
    // The wait for the page has its own block below; the rest attach in the sweep.
    waitBeforeUploads: () => false,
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

  it('a site that empties its box after taking the file is not sent it again', () => {
    // What many widgets do: take the file, show its name, empty the box for the next one.
    document.getElementById('cv1')!.addEventListener('change', (ev) => {
      Object.defineProperty(ev.target as HTMLInputElement, 'files', { value: [], configurable: true });
    });
    const e = engine();
    e.sweep();
    expect(attaches).toHaveLength(1);
    expect(e.rows[0]).toMatchObject({ field: 'resume', filled: true });

    // A lesson learned elsewhere, the card's Fill again, the box re-drawn: none of
    // them is a reason to send it again.
    e.reconsider();
    e.sweep();
    redraw('cv2');
    e.sweep();
    e.reconsider();
    expect(attaches).toHaveLength(1);
  });

  describe('a page that already shows the file', () => {
    function shown(name = 'cv.pdf'): void {
      document.body.insertAdjacentHTML('afterbegin', `<p class="files"><span>${name}</span> <button type="button" aria-label="Remove ${name}">✕</button></p>`);
    }

    it('is not sent it: the site already has it', () => {
      shown();
      const e = engine();
      e.sweep();
      expect(attaches).toHaveLength(0);
      expect(e.rows[0]).toMatchObject({ field: 'resume', filled: false, attachedOnce: true, shownOnForm: true });
    });

    it('a name only in a "Remove cv.pdf" label counts too', () => {
      document.body.insertAdjacentHTML('afterbegin', '<button type="button" aria-label="Remove cv.pdf">✕</button>');
      engine().sweep();
      expect(attaches).toHaveLength(0);
    });

    it('no other upload box on the page gets it either, later or at once', () => {
      shown();
      lessons = [{
        id: 'l2', signature: { question: 'upload your cv', kind: 'file' }, target: { field: 'resume' },
        label: 'Upload your CV', createdAt: 0, hits: 0,
      }];
      const e = engine();
      e.sweep();
      document.body.insertAdjacentHTML('beforeend', '<label for="again">Upload your CV</label><input id="again" type="file">');
      e.sweep();
      expect(attaches).toHaveLength(0);
    });

    it('removing it does not bring it back: the page had it', () => {
      shown();
      const e = engine();
      e.sweep();
      document.querySelector('.files')!.remove();
      redraw('cv2');
      e.sweep();
      e.reconsider();
      expect(attaches).toHaveLength(0);
    });

    it('another document still goes into its own box', () => {
      shown();
      document.body.insertAdjacentHTML('beforeend', '<label for="cl">Cover letter</label><input id="cl" type="file" name="cover_letter">');
      engine().sweep();
      expect(attaches).toEqual([{ id: 'cl', name: 'letter.pdf' }]);
    });

    it('another file whose name only contains it is not it', () => {
      shown('my_cv.pdf');
      engine().sweep();
      expect(attaches).toHaveLength(1);
    });

    it('with the setting off, the box gets the file', () => {
      shown();
      engine({ skipFilesOnForm: () => false }).sweep();
      expect(attaches).toHaveLength(1);
    });

    it('the field menu still attaches it: it is the user\'s word', () => {
      shown();
      const e = engine();
      e.sweep();
      e.bind(document.getElementById('cv1')!, { field: 'resume' }, 'l9');
      expect(attaches.map((a) => a.id)).toEqual(['cv1']);
      expect(e.rows[0]).toMatchObject({ filled: true, attachedOnce: false, shownOnForm: false });
    });
  });
});

/**
 * A site's upload widget may not be ready when the page first shows it: Greenhouse
 * fetches each box's upload target after it mounts, and a file handed over before
 * that comes back fails ("Cannot read properties of undefined (reading
 * 'uploadFile')") — and since the attach is on record from the handover, it was
 * never tried again. So a document waits for the page to load and be still.
 */
describe('FillEngine — documents wait for the page to be ready', () => {
  let readyState: DocumentReadyState;

  beforeEach(() => {
    vi.useFakeTimers();
    readyState = 'complete';
    vi.spyOn(document, 'readyState', 'get').mockImplementation(() => readyState);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const waiting = (over: Partial<EngineDeps> = {}): FillEngine => engine({ waitBeforeUploads: () => true, ...over });

  it('attaches the CV once the page has been still for a moment, not in the sweep', () => {
    let reports = 0;
    const e = waiting({ onReport: () => { reports++; } });
    e.start();
    e.sweep();
    expect(attaches).toHaveLength(0);
    expect(e.rows[0]).toMatchObject({ field: 'resume', filled: false });

    const before = reports;
    vi.advanceTimersByTime(UPLOAD_QUIET_MS);
    expect(attaches).toEqual([{ id: 'cv1', name: 'cv.pdf' }]);
    expect(e.rows[0]).toMatchObject({ field: 'resume', filled: true });
    expect(reports).toBeGreaterThan(before);
    e.stop();
  });

  it('the page still changing pushes the attach back', () => {
    const e = waiting();
    e.start();
    e.sweep();
    vi.advanceTimersByTime(UPLOAD_QUIET_MS - 100);
    pageChanged();
    vi.advanceTimersByTime(200);
    expect(attaches).toHaveLength(0);
    vi.advanceTimersByTime(UPLOAD_QUIET_MS);
    expect(attaches).toHaveLength(1);
    e.stop();
  });

  it('a page that never stops changing still gets it, by the cap', () => {
    const e = waiting();
    e.start();
    e.sweep();
    for (let t = 0; t < UPLOAD_MAX_WAIT_MS; t += 500) {
      pageChanged();
      vi.advanceTimersByTime(500);
    }
    expect(attaches).toHaveLength(1);
    e.stop();
  });

  it('waits for the page to finish loading first', () => {
    readyState = 'interactive';
    const e = waiting();
    e.start();
    e.sweep();
    vi.advanceTimersByTime(UPLOAD_MAX_WAIT_MS * 2);
    expect(attaches).toHaveLength(0);

    readyState = 'complete';
    window.dispatchEvent(new Event('load'));
    vi.advanceTimersByTime(UPLOAD_QUIET_MS);
    expect(attaches).toHaveLength(1);
    e.stop();
  });

  it('a box the user attached to meanwhile is theirs', () => {
    const e = waiting();
    e.start();
    e.sweep();
    const input = document.getElementById('cv1') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'mine.pdf')], configurable: true });
    input.dispatchEvent(Object.assign(new Event('change', { bubbles: true }), { user: true }));
    vi.advanceTimersByTime(UPLOAD_MAX_WAIT_MS);
    expect(attaches).toHaveLength(0);
    e.stop();
  });

  it('a page that shows the file by the time it is due is not sent it', () => {
    const e = waiting();
    e.start();
    e.sweep();
    document.body.insertAdjacentHTML('afterbegin', '<p>cv.pdf</p>');
    vi.advanceTimersByTime(UPLOAD_QUIET_MS);
    expect(attaches).toHaveLength(0);
    expect(e.rows[0]).toMatchObject({ filled: false, attachedOnce: true, shownOnForm: true });
    e.stop();
  });

  it('Reset this page, or the engine standing down, drops what was waiting', () => {
    const e = waiting();
    e.start();
    e.sweep();
    e.reset();
    vi.advanceTimersByTime(UPLOAD_MAX_WAIT_MS);
    expect(attaches).toHaveLength(0);

    e.sweep();
    e.stop();
    vi.advanceTimersByTime(UPLOAD_MAX_WAIT_MS);
    expect(attaches).toHaveLength(0);
  });

  it('text fields are not held back', () => {
    document.body.insertAdjacentHTML('beforeend', '<label for="fn">First name</label><input id="fn">');
    const e = waiting();
    e.start();
    e.sweep();
    expect((document.getElementById('fn') as HTMLInputElement).value).toBe('Ada');
    expect(attaches).toHaveLength(0);
    e.stop();
  });

  it('the field menu attaches at once: the user is on the page', () => {
    const e = waiting();
    e.start();
    e.sweep();
    e.bind(document.getElementById('cv1')!, { field: 'resume' }, 'l9');
    expect(attaches).toHaveLength(1);
    vi.advanceTimersByTime(UPLOAD_MAX_WAIT_MS);
    expect(attaches).toHaveLength(1);
    e.stop();
  });

  it('an upload that appears later waits as well', () => {
    document.body.innerHTML = '<div id="w"></div>';
    const e = waiting();
    e.start();
    e.sweep();
    redraw('cv2');
    pageChanged();
    expect(attaches).toHaveLength(0);
    vi.advanceTimersByTime(UPLOAD_QUIET_MS);
    expect(attaches).toEqual([{ id: 'cv2', name: 'cv.pdf' }]);
    e.stop();
  });
});
