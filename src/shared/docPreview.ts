/**
 * Which stored documents Options can open in a tab, and as what.
 *
 * An **allowlist**, like `appLink.ts`: a preview is a blob URL made by the options
 * page, so it has the *extension's* origin — an HTML page or an SVG opened that way
 * would be a document running as the extension. Only the types the browser shows
 * as inert content are offered, and the blob is built with the type returned here,
 * never the stored one, so a file that claims `text/html` is never opened as a page.
 *
 * Anything else (a Word file, above all) has no preview; Download still works.
 */

const PREVIEWABLE = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'text/plain',
]);

/** For a file whose stored type says nothing — some pickers leave it empty. */
const BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  txt: 'text/plain',
};

const GENERIC = new Set(['', 'application/octet-stream']);

/** The MIME type to preview `doc` with, or null when it cannot be previewed. */
export function previewType(doc: { name: string; type: string }): string | null {
  const type = doc.type.split(';')[0].trim().toLowerCase();
  if (!GENERIC.has(type)) return PREVIEWABLE.has(type) ? type : null;
  const ext = /\.([a-z0-9]+)$/i.exec(doc.name.trim())?.[1].toLowerCase();
  return (ext && BY_EXTENSION[ext]) || null;
}
