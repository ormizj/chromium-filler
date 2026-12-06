/**
 * What kind of file a document is, and whether an upload box takes it — pure.
 *
 * A file picked by hand reaches a site with the type the browser read off its name.
 * Ours is rebuilt from storage, and a CV stored from a phone's file picker or a cloud
 * drive can come with a blank or generic type (`application/octet-stream`): a widget
 * that checks `file.type` then refused it — "this input does not support…" — where the
 * same file picked by hand went in. So the type is read off the name whenever the name
 * says one (`fileTypeFor`), and a box whose `accept` refuses the file is never handed
 * it (`accepts`).
 */

const BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  rtf: 'application/rtf',
  odt: 'application/vnd.oasis.opendocument.text',
  txt: 'text/plain',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

const GENERIC = 'application/octet-stream';

/** The file's extension, lower case, without its dot — '' when it has none. */
export function extensionOf(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name.trim());
  return m ? m[1].toLowerCase() : '';
}

/** The type to hand a site: the name's, when the name says one; else what was stored. */
export function fileTypeFor(name: string, stored: string | undefined): string {
  return BY_EXTENSION[extensionOf(name)] ?? (stored?.trim() || GENERIC);
}

const tokens = (accept: string): string[] => accept.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);

/** Whether a box with this `accept` takes this file — as the browser's own picker would filter. */
export function accepts(accept: string | null | undefined, name: string, type: string): boolean {
  const list = tokens(accept ?? '');
  if (!list.length) return true;
  const ext = extensionOf(name);
  const t = type.toLowerCase();
  return list.some((token) => {
    if (token.startsWith('.')) return token.slice(1) === ext;
    if (token.endsWith('/*')) return t.startsWith(token.slice(0, -1));
    return token === t;
  });
}

const EXTENSION_OF = new Map(Object.entries(BY_EXTENSION).map(([ext, type]) => [type, `.${ext}`]));
const WILDCARD_WORDS: Record<string, string> = { 'image/*': 'images', 'video/*': 'videos', 'audio/*': 'audio files' };

/** What a box takes, in a few words: ".jpg, .png", "images". */
export function acceptList(accept: string): string {
  return tokens(accept)
    .map((t) => WILDCARD_WORDS[t] ?? (t.startsWith('.') ? t : EXTENSION_OF.get(t) ?? t))
    .filter((t, i, all) => all.indexOf(t) === i)
    .join(', ');
}

const DOCUMENTS = ['cv.pdf', 'cv.doc', 'cv.docx', 'cv.odt', 'cv.rtf', 'cv.txt'];

/** Whether a box takes any kind of document — a CV's box, not a photo's. */
export function takesDocuments(accept: string | null | undefined): boolean {
  return DOCUMENTS.some((name) => accepts(accept, name, fileTypeFor(name, '')));
}
