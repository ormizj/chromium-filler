/**
 * Stores the user's application documents so they are reachable from the
 * CONTENT SCRIPT.
 *
 * They live in chrome.storage.local, base64-encoded (chrome.storage can't
 * round-trip an ArrayBuffer). Why not IndexedDB: content scripts share the host
 * page's origin, so IndexedDB/`window` storage there is the *page's*, not the
 * extension's. chrome.storage.local is extension-scoped and readable from
 * content scripts, options, and background alike. `unlimitedStorage` covers
 * larger files.
 *
 * Two documents, one mechanism: the CV, and a cover letter for the sites that
 * take one as an upload rather than as a textarea. Both sync, as the same base64
 * this file stores (`syncUnits.ts`), so every write here is stamped.
 */

import type { CvFile, DocKind, StoredDoc } from './types';
import { docUnits } from './syncUnits';
import { getStamps, stampedSet } from './storage';
import { fileTypeFor } from './docType';

/**
 * Storage key per document. `resume` is `'cv'` and not `'resumeFile'` because
 * renaming it would strand every CV already stored, to buy nothing.
 */
export const DOC_KEYS: Record<DocKind, string> = {
  resume: 'cv',
  coverLetter: 'coverLetterFile',
};

function blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result as ArrayBuffer);
    fr.onerror = () => reject(fr.error);
    fr.readAsArrayBuffer(blob);
  });
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export async function fileToCvFile(file: File): Promise<CvFile> {
  return { name: file.name, type: fileTypeFor(file.name, file.type), data: await blobToArrayBuffer(file) };
}

/**
 * The file a site is handed. Its type is the one its name says (`fileTypeFor`), as a
 * file picked by hand would have — a CV stored blank or generic, from a phone's picker
 * or another device, was refused by widgets that check the type.
 */
export function cvFileToFile(cv: CvFile): File {
  return new File([cv.data], cv.name, { type: fileTypeFor(cv.name, cv.type) });
}

async function getStored(kind: DocKind): Promise<StoredDoc | undefined> {
  const raw = await chrome.storage.local.get(DOC_KEYS[kind]);
  return raw[DOC_KEYS[kind]] as StoredDoc | undefined;
}

/** Write one document (or remove it, with `undefined`), stamping the change. */
async function writeDoc(kind: DocKind, stored: StoredDoc | undefined): Promise<void> {
  const before = await getStored(kind);
  await stampedSet('docs', DOC_KEYS[kind], stored, docUnits({ [kind]: before }), docUnits({ [kind]: stored }));
}

/**
 * Store an upload, dated now. The date travels with the file (the doc unit is the
 * whole stored object), so the other browser shows the same "uploaded" day — and
 * uploading the same file again is a new upload, dated and synced as one.
 */
export async function setDoc(kind: DocKind, file: File): Promise<CvFile> {
  const doc = { ...(await fileToCvFile(file)), uploadedAt: Date.now() };
  await writeDoc(kind, {
    name: doc.name, type: doc.type, dataBase64: arrayBufferToBase64(doc.data), uploadedAt: doc.uploadedAt,
  });
  return doc;
}

/**
 * The stored document, decoded. A file stored before uploads were dated answers
 * with the time it last changed (its sync stamp), which is the same moment; one
 * with neither stays undated rather than claiming a day it does not know.
 */
export async function getDoc(kind: DocKind): Promise<CvFile | null> {
  const key = DOC_KEYS[kind];
  const raw = await chrome.storage.local.get(key);
  const stored = raw[key] as StoredDoc | undefined;
  if (!stored) return null;
  const uploadedAt = stored.uploadedAt ?? ((await getStamps('docs'))[`doc.${kind}`] || undefined);
  return {
    name: stored.name,
    type: stored.type,
    data: base64ToArrayBuffer(stored.dataBase64),
    ...(uploadedAt ? { uploadedAt } : {}),
  };
}

export async function clearDoc(kind: DocKind): Promise<void> {
  await writeDoc(kind, undefined);
}

/* The CV's own names, kept because it is the document most of the code means. */
export const setCv = (file: File) => setDoc('resume', file);
export const getCv = () => getDoc('resume');
export const clearCv = () => clearDoc('resume');
