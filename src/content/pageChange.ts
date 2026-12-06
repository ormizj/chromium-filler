/**
 * "The page moved" — asked once, for everything out here that has to answer it.
 *
 * Two surfaces need this and they need it for different reasons. The name chips
 * (`fieldTags.ts`) are `position: fixed` and read their coordinates from the
 * element they name, so anything that moves that element leaves the chip behind.
 * The fill engine (`fillEngine.ts`) needs to know the *set* of inputs changed: a
 * click that opens the application form puts controls on the page that were not
 * there when the last sweep ran, and nothing else is ever going to look again.
 *
 * They had `scroll` + `resize` between them, which is the half of the answer that
 * covers the viewport moving and none of the half that covers the page moving
 * under it — a description accordion, content injected above a field, a font
 * finishing loading. Same reason `inertPage.ts` exists: two copies of one list is
 * exactly how two lists drift.
 *
 * **What the extension draws cannot wake this.** The pass a chip's watcher
 * schedules ends in writing that chip's `style.top`, which is an attribute change
 * on an element in the page's own light DOM — so without the `isExtensionUi`
 * filter the watcher would schedule itself, every frame, for ever.
 *
 * **`settleMs` is what the caller does with the answer.** A chip is re-placed, so
 * it wants the next frame and nothing more. A detection sweep reads the whole
 * document, so it wants the page to have stopped changing first — and a page
 * reacting to a click is a burst, not an event.
 */

import { isExtensionUi } from './extensionUi';

/** Is this record only about our own chrome, and so not news? */
function isOwnChange(r: MutationRecord): boolean {
  if (isExtensionUi(r.target as Element)) return true;
  if (r.type !== 'childList') return false;
  // A chip being appended to `<body>` is reported against the body, which is not
  // ours — so the nodes have to be looked at, or drawing a mark would count as the
  // page moving under it.
  const nodes = [...r.addedNodes, ...r.removedNodes];
  return nodes.length > 0 && nodes.every((n) => isExtensionUi(n as Element));
}

/**
 * A settle: `schedule()` calls `cb` once `settleMs` pass with no further
 * `schedule()` — but never later than `maxWaitMs` after the first one still waiting,
 * so a page that never stops changing (a carousel, a ticking clock) cannot starve it.
 */
export function settler(cb: () => void, settleMs: number, maxWaitMs = Infinity): { schedule(): void; cancel(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let firstAt = 0;
  const fire = (): void => { timer = undefined; firstAt = 0; cb(); };
  return {
    schedule(): void {
      const now = Date.now();
      if (!firstAt) firstAt = now;
      if (timer) clearTimeout(timer);
      timer = setTimeout(fire, Math.max(0, Math.min(settleMs, firstAt + maxWaitMs - now)));
    },
    cancel(): void {
      if (timer) clearTimeout(timer);
      timer = undefined;
      firstAt = 0;
    },
  };
}

/**
 * Call `cb` whenever the page moves. Returns the detach.
 *
 * `settleMs` of 0 coalesces into the next animation frame; anything larger waits
 * for that many milliseconds of quiet, restarting on every further change — up to
 * `maxWaitMs` (`settler`).
 *
 * `layout: false` listens to the DOM alone. The fill engine wants to know when
 * inputs may have appeared, which a scroll or a resize never causes — and on every
 * site, every scroll waking a sweep of the whole document is a cost with nothing
 * to show for it.
 */
export function watchPageChange(
  cb: () => void,
  settleMs = 0,
  { layout = true, maxWaitMs }: { layout?: boolean; maxWaitMs?: number } = {},
): () => void {
  let frame = 0;
  const settle = settleMs > 0 ? settler(cb, settleMs, maxWaitMs) : undefined;

  const schedule = (): void => {
    if (settle) {
      settle.schedule();
      return;
    }
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; cb(); });
  };

  const mutations = new MutationObserver((records) => {
    if (records.every(isOwnChange)) return;
    schedule();
  });
  mutations.observe(document.documentElement, {
    childList: true, subtree: true, attributes: true,
  });

  // Everything a mutation cannot see: an image or a font finishing loading, a
  // textarea growing itself, a container that reflowed without its markup changing.
  const sizes = layout ? new ResizeObserver(schedule) : undefined;
  sizes?.observe(document.documentElement);

  // Captured, because the scroll that moves a field is often a container's rather
  // than the window's and those do not bubble.
  if (layout) {
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
  }

  return () => {
    mutations.disconnect();
    sizes?.disconnect();
    window.removeEventListener('scroll', schedule, true);
    window.removeEventListener('resize', schedule);
    if (frame) cancelAnimationFrame(frame);
    settle?.cancel();
  };
}
