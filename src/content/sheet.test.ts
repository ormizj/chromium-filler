/**
 * The sheet's geometry, tested through the review card — the one surface left
 * built on `Sheet`. The `Surface` indirection stays: it is what a second sheet
 * would plug into, and every rule here would have to hold for it too.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { FillerModal, type ModalCallbacks, type ModalData } from './modal/modal';
import { DEFAULT_MODAL_LAYOUT, MIN_H, MIN_W, type ModalLayout } from '../shared/modalLayout';

const noop = () => {};

const ORIG_VW = window.innerWidth;
const ORIG_VH = window.innerHeight;

/** Resize the (jsdom) viewport and fire the resize both sheets listen for. */
function setViewport(w: number, h: number): void {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true });
  window.dispatchEvent(new Event('resize'));
}

function modalCallbacks(over: Partial<ModalCallbacks> = {}): ModalCallbacks {
  return {
    onRerun: noop, onNext: noop, onToggle: noop, onClose: noop,
    ...over,
  };
}

function modalData(over: Partial<ModalData> = {}): ModalData {
  return {
    siteName: 'Acme',
    matches: [],
    on: true,
    layout: DEFAULT_MODAL_LAYOUT,
    ...over,
  };
}

/**
 * The two sheets behind one interface, so every geometry rule below runs against
 * both. `open` takes the layout so a case can hand each the *same* rectangle and
 * assert they land in the same place.
 */
interface Surface {
  name: string;
  open(layout?: ModalLayout, cb?: Partial<ModalCallbacks>): Sheetish;
}

interface Sheetish {
  card(): HTMLElement | null;
  pill(): HTMLElement | null;
  minimize(): void;
  restore(): void;
  setSlot(slot: number | null): void;
  isMinimized: boolean;
  destroy(): void;
}

let live: { destroy(): void }[] = [];

function shadowOf(hostId: string): ShadowRoot {
  return (document.getElementById(hostId) as HTMLElement).shadowRoot!;
}

const SURFACES: Surface[] = [
  {
    name: 'review modal',
    open(layout = DEFAULT_MODAL_LAYOUT, cb = {}) {
      const modal = new FillerModal(modalCallbacks(cb));
      live.push(modal);
      modal.render(modalData({ layout }));
      const root = shadowOf('chromium-filler-modal-host');
      return {
        card: () => root.querySelector('.cf-card'),
        pill: () => root.querySelector('.cf-pill'),
        minimize: () => modal.minimize(),
        restore: () => modal.restore(),
        setSlot: (s) => modal.setSlot(s),
        get isMinimized() { return modal.isMinimized; },
        destroy: () => modal.destroy(),
      };
    },
  },
];

afterEach(() => {
  for (const s of live) s.destroy();
  live = [];
  setViewport(ORIG_VW, ORIG_VH);
});

describe.each(SURFACES)('$name — geometry', (surface) => {
  it('renders at the stored rectangle', () => {
    setViewport(1440, 900);
    const card = surface.open({ right: 24, bottom: 32, width: 500, height: 640 }).card()!;
    expect(card.style.width).toBe('500px');
    expect(card.style.height).toBe('640px');
    expect(card.style.right).toBe('24px');
    expect(card.style.bottom).toBe('32px');
    // The anchor is bottom-right, so the other two have to be handed back or the
    // stylesheet's own `top`/`left` would fight the inline rectangle.
    expect(card.style.top).toBe('auto');
    expect(card.style.left).toBe('auto');
  });

  it('overrides the stylesheet caps, which would otherwise beat an inline width', () => {
    setViewport(1440, 900);
    const card = surface.open().card()!;
    expect(card.style.maxWidth).toBe('none');
    expect(card.style.maxHeight).toBe('none');
  });

  it('clamps a rectangle chosen on a bigger screen back onto this one', () => {
    setViewport(1024, 700);
    const card = surface.open({ right: 900, bottom: 800, width: 1600, height: 1400 }).card()!;
    expect(parseInt(card.style.width, 10)).toBeLessThanOrEqual(1024);
    expect(parseInt(card.style.height, 10)).toBeLessThanOrEqual(700);
    expect(parseInt(card.style.right, 10) + parseInt(card.style.width, 10)).toBeLessThanOrEqual(1024);
    expect(parseInt(card.style.bottom, 10) + parseInt(card.style.height, 10)).toBeLessThanOrEqual(700);
  });

  it('never shrinks below the minimum a header, a line and a footer need', () => {
    setViewport(1440, 900);
    const card = surface.open({ right: 16, bottom: 16, width: 40, height: 40 }).card()!;
    expect(parseInt(card.style.width, 10)).toBe(MIN_W);
    expect(parseInt(card.style.height, 10)).toBe(MIN_H);
  });

  it('springs back after a temporary shrink instead of keeping it', () => {
    // The intended size is fixed; only a gesture changes it. Writing the clamped
    // value back would turn "I narrowed the tab for a second" into a card that
    // stays small forever.
    setViewport(1440, 900);
    const sheet = surface.open({ right: 16, bottom: 16, width: 900, height: 800 });
    setViewport(600, 500);
    setViewport(1440, 900);
    expect(sheet.card()!.style.width).toBe('900px');
    expect(sheet.card()!.style.height).toBe('800px');
  });

  it('publishes the edges it ended up flush against', () => {
    setViewport(1440, 900);
    const card = surface.open({ right: 0, bottom: 0, width: 460, height: 720 }).card()!;
    expect(card.getAttribute('data-limit-right')).toBe('screen');
    expect(card.getAttribute('data-limit-bottom')).toBe('screen');
    expect(card.getAttribute('data-limit-left')).not.toBe('screen');
  });

  it('is a bottom sheet under 640px — no inline geometry to beat the media query', () => {
    // The exact regression the setup panel used to be: its own stylesheet block
    // outranked the narrow rules, so on a phone it was a 400px column off the top.
    setViewport(390, 780);
    const card = surface.open().card()!;
    for (const prop of ['width', 'height', 'right', 'bottom', 'left', 'top', 'max-width', 'max-height']) {
      expect(card.style.getPropertyValue(prop), `${prop} must be left to the stylesheet`).toBe('');
    }
    expect(card.hasAttribute('data-limit-right')).toBe(false);
  });

  it('carries resize handles on the far edges, and none on a bottom sheet', () => {
    setViewport(1440, 900);
    expect(surface.open().card()!.querySelectorAll('.cf-grab')).toHaveLength(3);
  });
});

describe.each(SURFACES)('$name — folding', (surface) => {
  it('folds to a pill and comes back, without destroying the host', () => {
    setViewport(1440, 900);
    const sheet = surface.open();
    sheet.minimize();
    expect(sheet.isMinimized).toBe(true);
    expect(sheet.card()).toBeNull();
    expect(sheet.pill()).not.toBeNull();

    sheet.restore();
    expect(sheet.card()).not.toBeNull();
    expect(sheet.pill()).toBeNull();
  });

  it('shows no pill at all while another sheet holds the slot', () => {
    // Two pills would otherwise land on the same bottom-right spot — and on
    // mobile, underneath the expanded sheet itself.
    setViewport(1440, 900);
    const sheet = surface.open();
    sheet.setSlot(null);
    sheet.minimize();
    expect(sheet.pill()).toBeNull();
    expect(sheet.isMinimized).toBe(true);

    // Still alive: the slot freeing up brings it straight back.
    sheet.setSlot(1);
    expect(sheet.pill()).not.toBeNull();
  });

  it('stacks its pill at the rail position it was given', () => {
    setViewport(1440, 900);
    const sheet = surface.open();
    sheet.setSlot(1);
    sheet.minimize();
    expect(sheet.pill()!.style.getPropertyValue('--pill-slot')).toBe('1');
  });

  it('reports a fold, so the controller can hand the slot on', () => {
    setViewport(1440, 900);
    const onFold = vi.fn();
    const sheet = surface.open(DEFAULT_MODAL_LAYOUT, { onFold });
    sheet.minimize();
    expect(onFold).toHaveBeenCalledWith(true);
    sheet.restore();
    expect(onFold).toHaveBeenLastCalledWith(false);
  });
});

/**
 * The pill as a floating button. jsdom has no `PointerEvent` and no layout, so the
 * presses are mouse events under pointer names and the pill's box is given.
 */
describe('the movable pill', () => {
  const ROOT = 'chromium-filler-modal-host';
  const pillEl = () => shadowOf(ROOT).querySelector<HTMLElement>('.cf-pill')!;

  function fire(target: EventTarget, type: string, x: number, y: number): void {
    const e = new MouseEvent(type, { bubbles: true, composed: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperty(e, 'pointerId', { value: 1 });
    target.dispatchEvent(e);
  }

  /** The pill folded at 1000×800, its box in the bottom-right corner. */
  function folded(pill: ModalData['pill'], cb: Partial<ModalCallbacks> = {}) {
    setViewport(1000, 800);
    const modal = new FillerModal(modalCallbacks({ onClose: noop, ...cb }));
    live.push(modal);
    modal.minimize();
    const data = modalData({ pill });
    modal.render(data);
    boxPill();
    return { modal, data };
  }

  function boxPill(): void {
    vi.spyOn(pillEl(), 'getBoundingClientRect')
      .mockReturnValue({ left: 860, top: 740, width: 120, height: 44, right: 980, bottom: 784, x: 860, y: 740, toJSON: noop } as DOMRect);
  }

  /** Press at the pill's middle, move by (dx, dy), let go, and click where it let go. */
  function drag(dx: number, dy: number): void {
    const pill = pillEl();
    fire(pill, 'pointerdown', 920, 762);
    if (dx || dy) fire(window, 'pointermove', 920 + dx, 762 + dy);
    fire(window, 'pointerup', 920 + dx, 762 + dy);
    pill.dispatchEvent(new Event('transitionend'));
    pill.click();
  }

  it('opens the card on a press that does not move', () => {
    const { modal } = folded({ movable: true, place: null });
    drag(2, 1);
    expect(modal.isMinimized).toBe(false);
  });

  it('is a drag past the slop: no card, and it sticks to the nearer side at that height', () => {
    const onPillPlace = vi.fn();
    const { modal } = folded({ movable: true, place: null }, { onPillPlace });
    drag(-700, -400);
    expect(modal.isMinimized).toBe(true);
    // Dropped with its left at 160 and its top at 340: centre (220, 362).
    expect(onPillPlace).toHaveBeenCalledTimes(1);
    expect(onPillPlace.mock.calls[0][0].side).toBe('left');
    expect(onPillPlace.mock.calls[0][0].y).toBeCloseTo(362 / 800);
    expect(pillEl().dataset.side).toBe('left');
  });

  it('swallows the click on any half of the pill after a drag — Next included', () => {
    const onNext = vi.fn();
    setViewport(1000, 800);
    const modal = new FillerModal(modalCallbacks({ onNext }));
    live.push(modal);
    modal.minimize();
    modal.render(modalData({
      pill: { movable: true, place: null },
      queue: { active: true, batchName: 'Dec 5', progress: { done: 1, total: 3, inFlight: 1, queued: 1, ratio: 1 / 3 } },
    }));
    boxPill();
    const next = shadowOf(ROOT).querySelector<HTMLElement>('.cf-next')!;
    fire(next, 'pointerdown', 920, 762);
    fire(window, 'pointermove', 500, 300);
    fire(window, 'pointerup', 500, 300);
    next.click();
    expect(onNext).not.toHaveBeenCalled();
  });

  it('keeps the pill it is dragging through a repaint', () => {
    const { modal, data } = folded({ movable: true, place: null });
    const pill = pillEl();
    fire(pill, 'pointerdown', 920, 762);
    fire(window, 'pointermove', 600, 500);
    modal.render(data);
    expect(pillEl()).toBe(pill);
    fire(window, 'pointerup', 600, 500);
  });

  it('cannot be dragged with the setting off', () => {
    const onPillPlace = vi.fn();
    const { modal } = folded({ movable: false, place: null }, { onPillPlace });
    expect(pillEl().classList.contains('cf-movable')).toBe(false);
    drag(-700, -400);
    expect(onPillPlace).not.toHaveBeenCalled();
    expect(modal.isMinimized).toBe(false); // the press opened it, as it always did
  });

  it('sits against its side at its height, and follows the window', () => {
    folded({ movable: true, place: { side: 'right', y: 0.5 } });
    // No layout in jsdom: the pill's height is `--tap`.
    expect(pillEl().dataset.side).toBe('right');
    expect(pillEl().style.top).toBe(`${400 - 22}px`);
    setViewport(1000, 600);
    expect(pillEl().style.top).toBe(`${300 - 22}px`);
  });

  it('is in its corner with no place', () => {
    folded({ movable: true, place: null });
    expect(pillEl().dataset.side).toBeUndefined();
    expect(pillEl().style.top).toBe('');
  });
});
