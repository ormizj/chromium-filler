import { describe, it, expect, vi, afterEach } from 'vitest';
import { holdScroll } from './scrollHold';

/** jsdom has no layout: the window's scroll is whatever we say it is. */
function at(x: number, y: number): void {
  Object.defineProperty(window, 'scrollX', { value: x, configurable: true });
  Object.defineProperty(window, 'scrollY', { value: y, configurable: true });
}

const scrollTo = vi.fn();
const user = () => true;

afterEach(() => {
  at(0, 0);
  scrollTo.mockReset();
});

describe('holdScroll', () => {
  it('puts the window back where it was when a write moved it', () => {
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
    at(0, 120);
    const release = holdScroll(window, user);
    at(0, 2400); // a site's focus handler scrolled the box into view
    release();
    expect(scrollTo).toHaveBeenCalledWith({ left: 0, top: 120, behavior: 'instant' });
  });

  it('does nothing when nothing moved', () => {
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
    const release = holdScroll(window, user);
    release();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('leaves the scroll alone once the user has scrolled or pressed meanwhile', () => {
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
    for (const type of ['wheel', 'touchmove', 'keydown', 'pointerdown']) {
      const release = holdScroll(window, user);
      window.dispatchEvent(new Event(type));
      at(0, 800);
      release();
      at(0, 0);
    }
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('does not count events that are not the user’s', () => {
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
    const release = holdScroll(window, () => false);
    document.body.dispatchEvent(new Event('keydown', { bubbles: true }));
    at(0, 800);
    release();
    expect(scrollTo).toHaveBeenCalledWith({ left: 0, top: 0, behavior: 'instant' });
  });

  it('stops listening once released', () => {
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
    const remove = vi.spyOn(window, 'removeEventListener');
    holdScroll(window, user)();
    expect(remove.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(['wheel', 'touchmove', 'keydown', 'pointerdown']));
    remove.mockRestore();
  });

  it('releases once only', () => {
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
    const release = holdScroll(window, user);
    at(0, 500);
    release();
    release();
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });
});
