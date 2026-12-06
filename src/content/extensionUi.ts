/**
 * Is this element ours?
 *
 * Everything this extension draws sits on the host page — the review card and its
 * pill, the queue chip, the name chips beside each mark and the field chip beside
 * the box the user is in — and every one of them
 * has to be invisible to the machinery that reads the page. The engine must never
 * offer one of our own controls as an input to fill — the card's on/off switch is
 * a checkbox — nor learn from the user pressing it.
 *
 * Events raised inside a shadow root are retargeted to the host before they reach
 * `document`, so a `closest()` on the host id is enough for the shadow hosts; the
 * light-DOM marks carry an attribute instead.
 */

/**
 * The name chips drawn beside each mark on the page (`fieldTags.ts`). They are
 * `pointer-events: none`, so hit-testing skips them anyway — but "never ours" is
 * not a rule to leave resting on a style.
 */
export const TAG_ATTR = 'data-cf-tag';

export const MODAL_HOST_ID = 'chromium-filler-modal-host';
export const QUEUE_CHIP_HOST_ID = 'chromium-filler-queue-chip';
/** The field chip beside the box the user is in, and its menu (`bindChip.ts`). */
export const BIND_HOST_ID = 'chromium-filler-bind-host';

export const OWN_SELECTOR = [
  `[${TAG_ATTR}]`,
  `#${MODAL_HOST_ID}`,
  `#${QUEUE_CHIP_HOST_ID}`,
  `#${BIND_HOST_ID}`,
].join(', ');

export function isExtensionUi(el: Element | null | undefined): boolean {
  // Up through shadow roots: `closest` stops at a root's edge, and a control inside
  // one of our own shadow roots (the card, the field chip's menu) is ours too — the
  // engine reads an event's real target (`composedPath`), not its retargeted host.
  for (let node: Element | null | undefined = el; node; ) {
    if (node.closest?.(OWN_SELECTOR)) return true;
    const root = node.getRootNode?.();
    node = root instanceof ShadowRoot ? root.host : null;
  }
  return false;
}
