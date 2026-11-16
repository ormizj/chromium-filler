/**
 * The sync badge: one glance at whether this browser is in step — the chip in
 * the Options top bar and the line in the popup footer.
 *
 * Shown only once there is something to report: sync on and an account
 * connected. Before that a permanent "not set up" on every page would nag
 * everyone who never wanted sync; the Sync tab says how to set it up.
 */

import { SYNC_BADGE_TEXT } from './labels';
import { timeAgo } from './timeText';

export type SyncBadgeState = 'synced' | 'running' | 'failed' | 'confirm' | 'never';

/** The dot's class: `ok` ✓, `warn` !, `idle` — (`primitives.css`). */
export const SYNC_BADGE_TONE: Record<SyncBadgeState, 'ok' | 'warn' | 'idle'> = {
  synced: 'ok',
  running: 'idle',
  failed: 'warn',
  confirm: 'warn',
  never: 'idle',
};

export interface SyncBadgeInput {
  /** `settings.syncEnabled`. */
  enabled: boolean;
  connected: boolean;
  running?: boolean;
  awaitingConfirm?: boolean;
  lastError?: string;
  lastSyncAt?: number;
}

/**
 * Which one, in order of what the user most needs to know: a run in progress,
 * then a first merge waiting for them, then a failure (cleared by the next
 * success, so its presence means the last attempt failed), then the last sync.
 */
export function syncBadgeState(s: SyncBadgeInput): SyncBadgeState | null {
  if (!s.enabled || !s.connected) return null;
  if (s.running) return 'running';
  if (s.awaitingConfirm) return 'confirm';
  if (s.lastError) return 'failed';
  return s.lastSyncAt ? 'synced' : 'never';
}

export interface SyncBadge {
  state: SyncBadgeState;
  tone: 'ok' | 'warn' | 'idle';
  text: string;
}

export function syncBadge(s: SyncBadgeInput, now: number = Date.now()): SyncBadge | null {
  const state = syncBadgeState(s);
  if (!state) return null;
  const word = SYNC_BADGE_TEXT[state];
  return {
    state,
    tone: SYNC_BADGE_TONE[state],
    text: state === 'synced' && s.lastSyncAt ? `${word} · ${timeAgo(s.lastSyncAt, now)}` : word,
  };
}
