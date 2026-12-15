/**
 * Where the page pill sits once the user has moved it — pure, so both the drop and
 * the stored value are tested without a layout engine.
 *
 * The pill is a FAB: drag it anywhere and, let go, it slides to the nearer left or
 * right edge at the height it was dropped. The height is kept as a fraction of the
 * window (`y`, the pill's centre), so a spot chosen in one window size holds in any
 * other and through a phone's rotation. `null` is the spot the stylesheet gives it
 * (bottom-right on a desktop, bottom-centre on a phone).
 */

import type { Settings } from './types';

export interface PillPlace {
  side: 'left' | 'right';
  /** The pill's centre as a fraction of the window's height, 0 (top) to 1 (bottom). */
  y: number;
}

/** A press that moves less than this many px is a press, not a drag. */
export const PILL_DRAG_SLOP = 6;

/** Has a press moved far enough to be a drag? */
export function isDrag(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) > PILL_DRAG_SLOP;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/**
 * Where a pill dropped with its centre at (`centreX`, `centreY`) sticks. Exactly
 * halfway goes right, where the pill starts.
 */
export function placeFromDrop(centreX: number, centreY: number, vw: number, vh: number): PillPlace {
  return {
    side: centreX < vw / 2 ? 'left' : 'right',
    y: vh > 0 ? clamp01(centreY / vh) : 1,
  };
}

/**
 * The pill's top, in px, for a place — clear of the `margin` at the top and of the
 * margin plus `bottomInset` (a phone's home bar) at the bottom. A window shorter
 * than the pill keeps it at the top margin, where its controls are still reachable.
 */
export function pillTop(place: PillPlace, pillH: number, vh: number, margin: number, bottomInset = 0): number {
  const max = vh - pillH - margin - bottomInset;
  return Math.max(margin, Math.min(max, place.y * vh - pillH / 2));
}

/** A stored place, or `null` for anything that is not one. */
export function normalizePillPlace(raw: unknown): PillPlace | null {
  if (!raw || typeof raw !== 'object') return null;
  const { side, y } = raw as Record<string, unknown>;
  if (side !== 'left' && side !== 'right') return null;
  if (typeof y !== 'number' || !Number.isFinite(y)) return null;
  return { side, y: clamp01(y) };
}

/**
 * Whether the pill can be moved, and where it is. The one reader of
 * `settings.movablePill`: off, the pill is not draggable and the stored place is
 * ignored — it is back in its corner, and turning the setting on brings it back.
 */
export function pillPlacement(settings: Pick<Settings, 'movablePill' | 'pillPlace'>): {
  movable: boolean;
  place: PillPlace | null;
} {
  if (!settings.movablePill) return { movable: false, place: null };
  return { movable: true, place: normalizePillPlace(settings.pillPlace) };
}
