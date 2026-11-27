/**
 * Does this page already have a document? Read off what it shows.
 *
 * A site that took the CV lists it by name — "cv.pdf ✕", a "Remove cv.pdf" button —
 * and goes on doing so after a reload, or when it restores a draft. That is the one
 * thing a page load can know about a file it did not attach itself, so the engine
 * asks here before it attaches into any upload (`settings.skipFilesOnForm`).
 *
 * The whole page, not one form: the user's rule is that a document already on the
 * page goes into no other box. Our own marks are skipped — the card and the field
 * chip name the documents too, though from shadow roots this never enters.
 */

import { showsFileName } from '../shared/fileShown';
import { isExtensionUi } from './extensionUi';

/** Text that is not shown: code, styles, and templates not yet stamped out. */
const UNSHOWN = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);

/** Attributes that name a file on a control: "Remove cv.pdf". */
const NAMING_ATTRS = ['aria-label', 'title'];

export function pageShowsFile(doc: Document, name: string): boolean {
  const root = doc.body;
  if (!root || !name.trim()) return false;
  const parts: string[] = [];
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || UNSHOWN.has(parent.tagName) || parent.closest('template') || isExtensionUi(parent)) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) parts.push(n.nodeValue ?? '');
  for (const el of Array.from(root.querySelectorAll(NAMING_ATTRS.map((a) => `[${a}]`).join(',')))) {
    if (isExtensionUi(el)) continue;
    for (const a of NAMING_ATTRS) {
      const v = el.getAttribute(a);
      if (v) parts.push(v);
    }
  }
  // Each piece on its own line: two text nodes side by side are not one file name.
  return showsFileName(parts.join('\n'), name);
}
