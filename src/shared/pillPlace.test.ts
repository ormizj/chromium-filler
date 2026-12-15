import { describe, expect, it } from 'vitest';
import {
  PILL_DRAG_SLOP, isDrag, normalizePillPlace, pillPlacement, pillTop, placeFromDrop,
} from './pillPlace';
import { DEFAULT_SETTINGS } from './defaults';

describe('placeFromDrop', () => {
  it('sticks to the nearer side', () => {
    expect(placeFromDrop(100, 400, 1000, 800).side).toBe('left');
    expect(placeFromDrop(900, 400, 1000, 800).side).toBe('right');
    // Exactly halfway goes right — where the pill starts.
    expect(placeFromDrop(500, 400, 1000, 800).side).toBe('right');
  });

  it('keeps the height as a fraction of the window', () => {
    expect(placeFromDrop(100, 200, 1000, 800).y).toBeCloseTo(0.25);
  });

  it('clamps the height to the window', () => {
    expect(placeFromDrop(100, -50, 1000, 800).y).toBe(0);
    expect(placeFromDrop(100, 900, 1000, 800).y).toBe(1);
  });

  it('survives a window with no height', () => {
    expect(placeFromDrop(100, 10, 1000, 0)).toEqual({ side: 'left', y: 1 });
  });
});

describe('pillTop', () => {
  it('centres the pill on its fraction', () => {
    expect(pillTop({ side: 'left', y: 0.5 }, 44, 800, 16)).toBe(378);
  });

  it('keeps the margin at the top and bottom', () => {
    expect(pillTop({ side: 'left', y: 0 }, 44, 800, 16)).toBe(16);
    expect(pillTop({ side: 'left', y: 1 }, 44, 800, 16)).toBe(800 - 44 - 16);
  });

  it('keeps clear of the bottom inset', () => {
    expect(pillTop({ side: 'left', y: 1 }, 44, 800, 16, 30)).toBe(800 - 44 - 16 - 30);
  });

  it('never goes above the top margin on a window shorter than the pill', () => {
    expect(pillTop({ side: 'right', y: 1 }, 44, 50, 16)).toBe(16);
  });
});

describe('isDrag', () => {
  it('is a press under the slop', () => {
    expect(isDrag(PILL_DRAG_SLOP - 1, 0)).toBe(false);
    expect(isDrag(3, 3)).toBe(false);
  });
  it('is a drag past it, either way', () => {
    expect(isDrag(PILL_DRAG_SLOP + 1, 0)).toBe(true);
    expect(isDrag(0, -(PILL_DRAG_SLOP + 1))).toBe(true);
  });
});

describe('normalizePillPlace', () => {
  it('keeps a good place', () => {
    expect(normalizePillPlace({ side: 'left', y: 0.3 })).toEqual({ side: 'left', y: 0.3 });
  });
  it('clamps the fraction', () => {
    expect(normalizePillPlace({ side: 'right', y: 4 })).toEqual({ side: 'right', y: 1 });
  });
  it.each([null, undefined, 'left', {}, { side: 'top', y: 0.5 }, { side: 'left', y: 'x' }, { side: 'left', y: NaN }])(
    'refuses %j',
    (raw) => expect(normalizePillPlace(raw)).toBeNull(),
  );
});

describe('pillPlacement', () => {
  it('is movable and in its default spot out of the box', () => {
    expect(pillPlacement(DEFAULT_SETTINGS)).toEqual({ movable: true, place: null });
  });
  it('carries the stored place', () => {
    const s = { ...DEFAULT_SETTINGS, pillPlace: { side: 'left' as const, y: 0.4 } };
    expect(pillPlacement(s)).toEqual({ movable: true, place: { side: 'left', y: 0.4 } });
  });
  it('ignores the stored place with the setting off', () => {
    const s = { ...DEFAULT_SETTINGS, movablePill: false, pillPlace: { side: 'left' as const, y: 0.4 } };
    expect(pillPlacement(s)).toEqual({ movable: false, place: null });
  });
});
