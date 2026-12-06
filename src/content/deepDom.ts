/**
 * The page *with* its web components. A form inside a custom element's shadow
 * root (SmartRecruiters' `spl-*`, UI5, Shoelace) is invisible to
 * `document.querySelectorAll`, to `document.activeElement` and to a `change`
 * listener on the document — `change` is not composed, so it never leaves the
 * root it fired in.
 *
 * Open roots are read through `el.shadowRoot`; a closed one on a custom element
 * through `chrome.dom.openOrClosedShadowRoot`, which content scripts may call. Our
 * own hosts (the card, the chips) are never entered: they are the extension's UI.
 */

import { isExtensionUi } from './extensionUi';

/** An element's shadow root, open or closed, unless it is one of ours. */
export function shadowRootOf(el: Element): ShadowRoot | null {
  if (isExtensionUi(el)) return null;
  if (el.shadowRoot) return el.shadowRoot;
  // Only a custom element can hold a closed root a page made; asking every <div> is waste.
  if (!el.localName.includes('-')) return null;
  const dom = (globalThis as { chrome?: { dom?: { openOrClosedShadowRoot?(el: HTMLElement): ShadowRoot | null } } })
    .chrome?.dom;
  try {
    return dom?.openOrClosedShadowRoot?.(el as HTMLElement) ?? null;
  } catch {
    return null;
  }
}

/** Every shadow root under `root`, nested ones included, in page order. */
export function shadowRoots(root: ParentNode): ShadowRoot[] {
  const out: ShadowRoot[] = [];
  const walk = (scope: ParentNode): void => {
    for (const el of Array.from(scope.querySelectorAll('*'))) {
      const shadow = shadowRootOf(el);
      if (!shadow) continue;
      out.push(shadow);
      walk(shadow);
    }
  };
  walk(root);
  return out;
}

/**
 * `querySelectorAll` through the shadow roots, in page order: a component's
 * controls come where the component sits, not after the rest of the page.
 */
export function deepQueryAll(root: ParentNode, selector: string): Element[] {
  const out: Element[] = [];
  const walk = (scope: ParentNode): void => {
    for (const el of Array.from(scope.querySelectorAll('*'))) {
      if (el.matches(selector)) out.push(el);
      const shadow = shadowRootOf(el);
      if (shadow) walk(shadow);
    }
  };
  walk(root);
  return out;
}

/** The element that really has the focus — inside a shadow root, not its host. */
export function deepActiveElement(doc: Document = document): Element | null {
  let active: Element | null = doc.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}
