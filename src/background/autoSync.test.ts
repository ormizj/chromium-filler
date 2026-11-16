/**
 * Auto-sync: a change here reaches Drive a few seconds later, without a press —
 * and the sync's own writes never start another one.
 *
 * `handleStorageChange` is called directly with the change shape
 * `chrome.storage.onChanged` delivers: the chrome mock's `onChanged` never fires.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetChromeMock } from '../../test/setup';
import { FakeGoogle } from '../../test/fakeGoogle';
import { getSettings, saveProfile, getProfile, saveSettings } from '../shared/storage';
import { connectAccount, syncIfReady, syncNow } from './sync';
import { AUTO_SYNC_DELAY_MS, autoSyncIdle, handleStorageChange } from './autoSync';

const CLIENT = { clientId: '1234.apps.googleusercontent.com', clientSecret: 'GOCSPX-secret' };

let google: FakeGoogle;

const downloads = () => google.driveCalls.filter((c) => c.url.includes('alt=media') || c.url.includes('/files?')).length;
const uploads = () => google.driveCalls.filter((c) => c.url.includes('/upload/')).length;

async function ready(): Promise<void> {
  await chrome.storage.local.set({ syncClient: CLIENT, settings: { syncEnabled: true } });
  await connectAccount();
  await chrome.storage.local.set({ syncStatus: { awaitingConfirm: false } });
}

/** A profile edit, as `saveProfile` makes it — and the event it would fire. */
async function editProfile(name: string): Promise<void> {
  await saveProfile({ ...(await getProfile()), values: { firstName: name } });
  handleStorageChange({ profileStamps: { newValue: {} } }, 'local');
}

async function elapse(ms = AUTO_SYNC_DELAY_MS): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  await autoSyncIdle();
}

beforeEach(async () => {
  await resetChromeMock();
  google = new FakeGoogle();
  google.install();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
  google.uninstall();
});

describe('a change here syncs by itself', () => {
  it('runs once, a few seconds after the change', async () => {
    await ready();
    await editProfile('Ada');
    await vi.advanceTimersByTimeAsync(AUTO_SYNC_DELAY_MS - 100);
    expect(google.stored).toBeUndefined();
    await elapse(200);
    expect(google.stored).toContain('Ada');
  });

  it('folds a burst of changes into one run', async () => {
    await ready();
    await editProfile('A');
    await vi.advanceTimersByTimeAsync(1000);
    await editProfile('Ad');
    await vi.advanceTimersByTimeAsync(1000);
    await editProfile('Ada');
    await elapse();
    expect(uploads()).toBe(1);
    expect(google.stored).toContain('Ada');
  });

  it('ignores keys that are not synced state — its own status, tokens, typed answers', async () => {
    await ready();
    await saveProfile({ ...(await getProfile()), values: { firstName: 'Ada' } });
    handleStorageChange({ syncStatus: {}, syncAuth: {}, typedAnswers: {}, queueSession: {} }, 'local');
    handleStorageChange({ queueTabs: {} }, 'session');
    await elapse();
    expect(google.driveCalls).toHaveLength(0);
  });

  it('does not sync again because of what a sync wrote', async () => {
    await ready();
    await editProfile('Ada');
    await elapse();
    const calls = google.driveCalls.length;
    // The writes `applySnapshot` made arrive as change events of their own.
    handleStorageChange({ jobUrls: {}, profileStamps: {}, settingsStamps: {} }, 'local');
    await elapse();
    expect(google.driveCalls).toHaveLength(calls);
  });

  it('a change that lands while a sync runs is synced after it', async () => {
    await ready();
    await editProfile('Ada');
    google.beforeUpload = async () => {
      google.beforeUpload = undefined;
      // A later edit, not one in the same millisecond — a same-instant tie is the
      // merge's to break by content, which is not what this test is about.
      const t = Date.now();
      while (Date.now() <= t) { /* spin past the millisecond */ }
      await editProfile('Grace');
    };
    await elapse();
    await elapse();
    expect(google.stored).toContain('Grace');
  });
});

describe('syncIfReady — when an automatic sync may run', () => {
  it('never confirms the first merge on its own', async () => {
    await chrome.storage.local.set({ syncClient: CLIENT, settings: { syncEnabled: true } });
    await connectAccount();
    await editProfile('Ada');
    await elapse();
    expect(google.driveCalls).toHaveLength(0);
  });

  it('stays quiet with sync off, with "Sync automatically" off, or with no account', async () => {
    await editProfile('Ada');
    await elapse();
    expect(google.driveCalls).toHaveLength(0);

    await ready();
    await saveSettings({ ...(await getSettings()), syncAutomatically: false });
    await editProfile('Grace');
    await elapse();
    expect(google.driveCalls).toHaveLength(0);

    await saveSettings({ ...(await getSettings()), syncAutomatically: true, syncEnabled: false });
    await editProfile('Lin');
    await elapse();
    expect(google.driveCalls).toHaveLength(0);
  });

  it('on opening Options, pulls — but not twice inside a minute', async () => {
    await ready();
    await syncIfReady('open');
    const after = downloads();
    expect(after).toBeGreaterThan(0);
    await syncIfReady('open');
    expect(downloads()).toBe(after);
  });

  it('at browser start, runs whatever "Sync automatically" says', async () => {
    await ready();
    await saveSettings({ ...(await getSettings()), syncAutomatically: false });
    await syncIfReady('startup');
    expect(google.driveCalls.length).toBeGreaterThan(0);
  });

  it('leaves Sync now alone — a press syncs with "Sync automatically" off', async () => {
    await ready();
    await saveSettings({ ...(await getSettings()), syncAutomatically: false });
    const s = await syncNow(true);
    expect(s.lastError).toBeUndefined();
    expect(google.stored).toBeDefined();
  });
});
