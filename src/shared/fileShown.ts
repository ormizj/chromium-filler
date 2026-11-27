/**
 * Does a page show a file by its name?
 *
 * Upload widgets list the file they took — "cv.pdf ✕", "Remove cv.pdf" — and a page
 * that shows the user's CV by name already has it: a draft the site kept, a page
 * reloaded after the upload, a file attached by hand on an earlier step. Attaching it
 * again sends the employer a second copy (`content/uploads.ts` reads the page; the
 * engine decides).
 *
 * The whole name, extension included, as a token of its own: `my_cv.pdf` is another
 * file, and "Upload your CV" is a question, not an answer. A false match only leaves a
 * box empty with a row saying why — the failure this errs towards.
 */

/** Characters that would make the match part of a longer file name. */
const NAME_CHAR = /[\p{L}\p{N}_.-]/u;

function normalize(s: string): string {
  return s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ');
}

export function showsFileName(text: string, name: string): boolean {
  const needle = normalize(name).trim();
  if (!needle) return false;
  const hay = normalize(text);
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
    const before = hay[at - 1];
    let end = at + needle.length;
    // A sentence's full stop after the name is not part of it: "Uploaded cv.pdf."
    if (hay[end] === '.' && !NAME_CHAR.test(hay[end + 1] ?? ' ')) end += 1;
    const after = hay[end];
    if ((!before || !NAME_CHAR.test(before)) && (!after || !NAME_CHAR.test(after))) return true;
  }
  return false;
}
