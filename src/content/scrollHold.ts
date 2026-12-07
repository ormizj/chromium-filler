/**
 * Keep the page where the user left it while we write into it.
 *
 * Our own visits focus with `preventScroll`, but a site may still scroll in its own
 * focus/input/change handler, or when a drawn dropdown opens (react-select scrolls
 * its menu into view by default). Filled top to bottom, the page then ended up at
 * the last box filled — the bottom — right after it loaded.
 *
 * `holdScroll` notes the window's scroll and returns a release that puts it back if
 * it moved — unless the user scrolled, pressed or typed meanwhile (a dropdown's fill
 * is async and may take a second): then where they are is theirs.
 */

/** What the user does to move the page: a wheel, a swipe, a key, a press (a scrollbar drag starts with one). */
const USER_MOVES = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const;

export function holdScroll(
  win: Window,
  isUserEvent: (e: Event) => boolean = (e) => e.isTrusted,
): () => void {
  const left = win.scrollX;
  const top = win.scrollY;
  let theirs = false;
  let released = false;
  const onMove = (e: Event): void => {
    if (isUserEvent(e)) theirs = true;
  };
  for (const type of USER_MOVES) win.addEventListener(type, onMove, { capture: true, passive: true });
  return () => {
    if (released) return;
    released = true;
    for (const type of USER_MOVES) win.removeEventListener(type, onMove, { capture: true });
    if (theirs || (win.scrollX === left && win.scrollY === top)) return;
    // `instant`, not `auto`: a page with `scroll-behavior: smooth` would animate the
    // way back, and the jump we are undoing would be seen twice.
    win.scrollTo({ left, top, behavior: 'instant' });
  };
}
