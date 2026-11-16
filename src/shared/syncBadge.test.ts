import { describe, it, expect } from 'vitest';
import { syncBadge, syncBadgeState, SYNC_BADGE_TONE } from './syncBadge';
import { SYNC_BADGE_TEXT } from './labels';

const NOW = 1_700_000_000_000;
const on = { enabled: true, connected: true };

describe('syncBadgeState — what the badge says about this browser\'s sync', () => {
  it('is absent while sync is off or no account is connected — nothing to report', () => {
    expect(syncBadgeState({ enabled: false, connected: true, lastSyncAt: NOW })).toBeNull();
    expect(syncBadgeState({ enabled: true, connected: false })).toBeNull();
  });

  it('says it is syncing while a run is in progress, whatever came before', () => {
    expect(syncBadgeState({ ...on, running: true, lastError: 'offline' })).toBe('running');
  });

  it('asks for the first merge before anything else', () => {
    expect(syncBadgeState({ ...on, awaitingConfirm: true, lastSyncAt: NOW })).toBe('confirm');
  });

  it('reports a failure over an older success', () => {
    expect(syncBadgeState({ ...on, lastError: 'offline', lastSyncAt: NOW })).toBe('failed');
  });

  it('is synced with a last sync, and "not synced yet" without one', () => {
    expect(syncBadgeState({ ...on, lastSyncAt: NOW })).toBe('synced');
    expect(syncBadgeState(on)).toBe('never');
  });
});

describe('syncBadge — the words and the tone', () => {
  it('says how long ago it synced', () => {
    expect(syncBadge({ ...on, lastSyncAt: NOW - 2 * 60_000 }, NOW)).toEqual({
      state: 'synced', tone: 'ok', text: 'Synced · 2 min ago',
    });
  });

  it('words and tones every state — status is never colour alone', () => {
    for (const state of Object.keys(SYNC_BADGE_TEXT) as Array<keyof typeof SYNC_BADGE_TEXT>) {
      expect(SYNC_BADGE_TEXT[state].length).toBeGreaterThan(0);
      expect(['ok', 'warn', 'idle']).toContain(SYNC_BADGE_TONE[state]);
    }
  });

  it('is null when there is nothing to show', () => {
    expect(syncBadge({ enabled: false, connected: false }, NOW)).toBeNull();
  });
});
