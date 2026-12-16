/**
 * The queue session is a sliding window: at most `batchSize` job tabs exist at
 * once and *finishing one is what opens the next*. Every rule in here was a bug
 * at some point — 60 links once meant 60 tabs — and until now only the E2E suite
 * touched it, because the chrome mock had no `storage.session` and no tab
 * registry to run it against.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  adoptChildTab, onTabClosed, onTabGrouped, openUrls, queueTab, sessionState, skipUrl, startSession, stopSession,
  undoOpen, urlForTab,
} from './session';
import { addUrls, deleteUrls } from '../shared/jobUrls';
import { getJobUrls, getQueueChoices, getSettings, saveJobUrls, saveSettings, setAddTarget } from '../shared/storage';
import type { JobLogStatus } from '../shared/types';
import { closeTab, openTabs, resetChromeMock } from '../../test/setup';

const URLS = ['https://j.test/1', 'https://j.test/2', 'https://j.test/3', 'https://j.test/4', 'https://j.test/5'];

/** Seed the job database with `n` waiting postings. */
async function seed(n: number): Promise<void> {
  await saveJobUrls(addUrls([], URLS.slice(0, n), 1000).list);
}

/** Two batches: j.test/1–2 added at 1000, j.test/3–4 at 5000 (the newer). */
async function seedTwoBatches(): Promise<void> {
  const first = addUrls([], URLS.slice(0, 2), 1000).list;
  await saveJobUrls(addUrls(first, URLS.slice(2, 4), 5000).list);
}

/** Run a promise that awaits STAGGER_MS delays, driving the fake clock for it. */
async function settled<T>(promise: Promise<T>): Promise<T> {
  const result = promise;
  await vi.advanceTimersByTimeAsync(10_000);
  return result;
}

async function statuses(): Promise<Record<string, JobLogStatus>> {
  const list = await getJobUrls();
  return Object.fromEntries(list.map((e) => [e.url, e.status]));
}

/** The tabs the session believes it owns, as `[tabId, url]`. */
async function sessionTabs(): Promise<Array<[number, string]>> {
  const raw = await chrome.storage.session.get('queueTabs');
  const map = (raw.queueTabs as Record<string, string>) ?? {};
  return Object.entries(map).map(([id, url]) => [Number(id), url]);
}

beforeEach(async () => {
  await resetChromeMock();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('startSession — the first window', () => {
  it('opens at most batchSize tabs, and leaves every posting waiting until it is finished', async () => {
    await seed(5);
    await settled(startSession(2));

    expect(openTabs.size).toBe(2);
    expect((await sessionTabs()).map(([, url]) => url)).toEqual(['https://j.test/1', 'https://j.test/2']);
    expect(new Set(Object.values(await statuses()))).toEqual(new Set(['new']));
  });

  it('reports the window and the progress it opened', async () => {
    await seed(5);
    const state = await settled(startSession(2));
    expect(state.active).toBe(true);
    expect(state.batchSize).toBe(2);
    expect(state.progress.total).toBe(5);
    expect(state.progress.inFlight).toBe(2);
    expect(state.progress.queued).toBe(3);
  });

  it('records the batch it runs — synced — and points Add to at a new batch', async () => {
    await seed(5);
    await setAddTarget(1000);
    expect((await getQueueChoices()).runBatch).toBeUndefined();
    vi.setSystemTime(1_000_000);
    await settled(startSession(2));
    expect(await getQueueChoices()).toEqual({ runBatch: 1000 });
    const stamps = (await chrome.storage.local.get('queueStamps')).queueStamps as Record<string, number>;
    expect(stamps['queue.runBatch']).toBe(1_000_000);
    expect(stamps['queue.addTarget']).toBe(1_000_000);
  });

  it('a resize keeps the batch it runs', async () => {
    await seedTwoBatches();
    await settled(startSession(1, 1000));
    const state = await settled(startSession(2, 5000));
    expect(state.batch).toBe(1000);
    expect((await sessionTabs()).map(([, u]) => u)).toEqual(['https://j.test/1', 'https://j.test/2']);
  });

  it('opens fewer than batchSize when the queue is shorter', async () => {
    await seed(1);
    await settled(startSession(5));
    expect(openTabs.size).toBe(1);
  });

  it('ends the session immediately when there is nothing waiting', async () => {
    await saveJobUrls([]);
    const state = await settled(startSession(3));
    expect(openTabs.size).toBe(0);
    expect(state.active).toBe(false);
  });

  it('leaves a posting queued when its tab could not be opened', async () => {
    // The open is allowed to fail (a malformed URL, a browser refusing the
    // scheme) and the failure is swallowed. It must not take a slot, or nothing
    // is left to close, nothing ever tops up, and the posting is never reached.
    await seed(3);
    const create = chrome.tabs.create as unknown as ReturnType<typeof vi.fn>;
    const real = create.getMockImplementation()!;
    create.mockImplementation(async (props: { url: string }) => {
      if (props.url === 'https://j.test/2') throw new Error('cannot open');
      return real(props);
    });

    await settled(startSession(3));

    expect(openTabs.size).toBe(2);
    expect((await statuses())['https://j.test/2']).toBe('new');
    expect((await sessionTabs()).map(([, url]) => url)).toEqual(['https://j.test/1', 'https://j.test/3']);
  });
});

describe('finishing a posting opens the next one', () => {
  it('a closed tab frees exactly one slot and pulls in exactly one replacement', async () => {
    await seed(4);
    await settled(startSession(2));
    const [[firstTab]] = await sessionTabs();

    closeTab(firstTab);
    await settled(onTabClosed(firstTab));

    expect(openTabs.size).toBe(2);
    const urls = (await sessionTabs()).map(([, url]) => url);
    expect(urls).toEqual(['https://j.test/2', 'https://j.test/3']);
  });

  it('closing a queue tab marks its posting done', async () => {
    await seed(3);
    await settled(startSession(1));
    const [[tab]] = await sessionTabs();

    closeTab(tab);
    await settled(onTabClosed(tab));

    expect((await statuses())['https://j.test/1']).toBe('done');
  });

  it('two finishes landing together do not both claim the same slot', async () => {
    // The reason top-ups are serialized: each event must open one posting, not
    // two, and never the same posting twice.
    await seed(5);
    await settled(startSession(2));
    const [[t1], [t2]] = await sessionTabs();

    closeTab(t1);
    closeTab(t2);
    await settled(Promise.all([onTabClosed(t1), onTabClosed(t2)]));

    const urls = (await sessionTabs()).map(([, url]) => url);
    expect(urls).toEqual(['https://j.test/3', 'https://j.test/4']);
    expect(new Set(urls).size).toBe(2);
  });

  it('ignores a tab that was never part of the session', async () => {
    await seed(4);
    await settled(startSession(1));
    const before = await sessionTabs();

    await settled(onTabClosed(9999));

    expect(await sessionTabs()).toEqual(before);
    expect(openTabs.size).toBe(1);
  });

  it('reclaims a slot from a tab closed while the worker was asleep', async () => {
    // The worker can be torn down mid-session, so a tab can vanish without
    // anything hearing about it. A dead tab that keeps its slot stalls the queue.
    await seed(4);
    await settled(startSession(2));
    const [[t1], [t2]] = await sessionTabs();

    closeTab(t1); // no event delivered
    closeTab(t2);
    await settled(onTabClosed(t2));

    expect((await sessionTabs()).map(([, url]) => url)).toEqual(['https://j.test/3', 'https://j.test/4']);
    // …and finishes its posting, exactly as the event would have.
    expect((await statuses())['https://j.test/1']).toBe('done');
  });

  it('a tab closed while the window is still opening does not come back into the map', async () => {
    // The top-up opens one posting every STAGGER_MS. It used to write its own copy
    // of the map once more at the end, which put back a tab closed meanwhile — and a
    // stopped queue never tops up again to notice: a dead slot kept it "stopped"
    // with nothing left open. With the switch already on there is no restore to
    // run, so nothing after the close would have looked at the tabs again.
    await saveSettings({ ...(await getSettings()), fillAutomatically: true });
    await seed(3);
    await settled(startSession(1));
    const [[t1]] = await sessionTabs();
    closeTab(t1);
    const refill = onTabClosed(t1);
    await vi.advanceTimersByTimeAsync(10);
    const [[t2]] = await sessionTabs();
    // Stopped and closed while the top-up is still in its stagger.
    const stopping = stopSession();
    await vi.advanceTimersByTimeAsync(10);
    closeTab(t2);
    const closing = onTabClosed(t2);
    await settled(Promise.all([refill, stopping, closing]));

    expect(await sessionTabs()).toEqual([]);
    expect((await sessionState()).active).toBe(false);
  });

  it('ends the session once the queue drains and the last tab closes', async () => {
    await seed(1);
    await settled(startSession(2));
    const [[tab]] = await sessionTabs();

    closeTab(tab);
    await settled(onTabClosed(tab));

    expect((await sessionState()).active).toBe(false);
  });
});

describe('skipUrl', () => {
  it('marks the posting done, closes its tab, and opens the next', async () => {
    await seed(3);
    await settled(startSession(1));
    const [[tab, url]] = await sessionTabs();

    await settled(skipUrl(url, tab));

    expect((await statuses())[url]).toBe('done');
    expect(openTabs.has(tab)).toBe(false);
    expect((await sessionTabs()).map(([, u]) => u)).toEqual(['https://j.test/2']);
  });

  it('works when the caller does not know its own tab id', async () => {
    await seed(2);
    await settled(startSession(1));
    const [[tab, url]] = await sessionTabs();

    await settled(skipUrl(url));

    expect((await statuses())[url]).toBe('done');
    expect(openTabs.has(tab)).toBe(false);
  });

  /**
   * Removed in Options → Queue (Clean up) while its tab was still open: Skip on
   * that tab closes it and moves on, but does not bring the posting back as done.
   */
  it('leaves a posting removed meanwhile removed, and still closes its tab', async () => {
    await seed(2);
    await settled(startSession(1));
    const [[tab, url]] = await sessionTabs();
    await saveJobUrls(deleteUrls(await getJobUrls(), [url], 2000));

    await settled(skipUrl(url, tab));

    expect((await statuses())[url]).toBe('deleted');
    expect(openTabs.has(tab)).toBe(false);
  });
});

describe('a queue runs one batch', () => {
  it('opens only the batch Start offers — the newest with postings waiting', async () => {
    await seedTwoBatches();
    const state = await settled(startSession(4));
    expect(state.batch).toBe(5000);
    expect((await sessionTabs()).map(([, u]) => u)).toEqual(['https://j.test/3', 'https://j.test/4']);
    expect(state.progress).toMatchObject({ total: 2, inFlight: 2 });
  });

  it('runs the batch it is given', async () => {
    await seedTwoBatches();
    await settled(startSession(4, 1000));
    expect((await sessionTabs()).map(([, u]) => u)).toEqual(['https://j.test/1', 'https://j.test/2']);
  });

  it('ends when its batch drains, though another has postings waiting', async () => {
    await seedTwoBatches();
    await settled(startSession(2, 5000));
    for (const [tab] of await sessionTabs()) {
      closeTab(tab);
      await settled(onTabClosed(tab));
    }
    expect((await sessionState()).active).toBe(false);
    expect(openTabs.size).toBe(0);
  });

  it('carries on to the next batch with "Carry on to the next batch" on', async () => {
    await saveSettings({ ...(await getSettings()), queueCarriesOn: true });
    await seedTwoBatches();
    await settled(startSession(2, 5000));
    for (const [tab] of await sessionTabs()) {
      closeTab(tab);
      await settled(onTabClosed(tab));
    }
    const state = await sessionState();
    expect(state.active).toBe(true);
    expect(state.batch).toBe(1000);
    expect((await sessionTabs()).map(([, u]) => u)).toEqual(['https://j.test/1', 'https://j.test/2']);
    expect((await getQueueChoices()).runBatch).toBe(1000);
  });

  it('names its batch to the surfaces', async () => {
    await seed(2);
    const state = await settled(startSession(1));
    expect(state.batchName).toBeTruthy();
    const [[tab]] = await sessionTabs();
    expect((await queueTab(tab)).batchName).toBe(state.batchName);
  });
});

describe('Stop — the queue\'s tabs close, and their postings stay waiting', () => {
  it('closes every queue tab and finishes none of their postings', async () => {
    await seed(4);
    await settled(startSession(2));
    const tabs = await sessionTabs();

    await settled(stopSession());
    // However the browser reports the closes, they are not the user's "done".
    for (const [tab] of tabs) await settled(onTabClosed(tab));

    expect(openTabs.size).toBe(0);
    expect(await sessionTabs()).toEqual([]);
    expect(new Set(Object.values(await statuses()))).toEqual(new Set(['new']));
    expect((await sessionState()).active).toBe(false);
  });

  it('a tab it closed is no longer a queue tab', async () => {
    await seed(3);
    await settled(startSession(1));
    const [[tab]] = await sessionTabs();
    expect(await queueTab(tab)).toMatchObject({ inQueue: true, active: true });

    await settled(stopSession());
    expect((await queueTab(tab)).inQueue).toBe(false);
  });

  it('leaves an employer form opened from a queue tab open, let go of', async () => {
    await seed(3);
    await settled(startSession(1));
    const [[tab]] = await sessionTabs();
    const child = await chrome.tabs.create({ url: 'https://employer.test/apply' });
    await adoptChildTab(child.id!, tab);

    await settled(stopSession());

    expect(openTabs.has(child.id!)).toBe(true);
    expect((await queueTab(child.id!)).inQueue).toBe(false);
    expect((await statuses())['https://j.test/1']).toBe('new');
  });

  it('opens nothing more when pressed while the window is still opening', async () => {
    await seed(4);
    const starting = startSession(3);
    await vi.advanceTimersByTimeAsync(10);
    const stopping = stopSession();
    await settled(Promise.all([starting, stopping]));

    expect(await sessionTabs()).toEqual([]);
    expect(openTabs.size).toBe(0);
    expect(new Set(Object.values(await statuses()))).toEqual(new Set(['new']));
  });

  it('Start carries the batch on: its count where it was, the postings Stop closed offered again', async () => {
    await seed(4);
    await settled(startSession(1));
    const [[t1]] = await sessionTabs();
    closeTab(t1);
    await settled(onTabClosed(t1)); // j.test/1 done; j.test/2 opens
    await settled(stopSession());

    const state = await settled(startSession(1));
    expect(state.active).toBe(true);
    expect(state.progress).toMatchObject({ done: 1, total: 4 });
    expect((await sessionTabs()).map(([, u]) => u)).toEqual(['https://j.test/2']);
  });

  it('on a queue that is not running does nothing', async () => {
    await seed(2);
    const state = await stopSession();
    expect(state.active).toBe(false);
    expect(openTabs.size).toBe(0);
  });
});

describe('sessionState — the batch size it reports', () => {
  it('reports the saved setting while no session is running, not the last session\'s size', async () => {
    await seed(4);
    await settled(startSession(3));
    await stopSession();
    await saveSettings({ ...(await getSettings()), sessionBatchSize: 5 });

    expect((await sessionState()).batchSize).toBe(5);
  });

  it('reports the saved setting before any session has ever run', async () => {
    await saveSettings({ ...(await getSettings()), sessionBatchSize: 7 });
    expect((await sessionState()).batchSize).toBe(7);
  });

  it('reports the running window while a session is active', async () => {
    await seed(4);
    await settled(startSession(3));
    expect((await sessionState()).batchSize).toBe(3);
  });
});

describe('urlForTab', () => {
  it('attributes a tab to the posting it was opened for', async () => {
    await seed(2);
    await settled(startSession(1));
    const [[tab, url]] = await sessionTabs();
    expect(await urlForTab(tab)).toBe(url);
    expect(await urlForTab(9999)).toBeUndefined();
  });
});

/** The tabs Open all new believes it opened, as `[tabId, url]`. */
async function openedTabs(): Promise<Array<[number, string]>> {
  const raw = await chrome.storage.session.get('openedTabs');
  const map = (raw.openedTabs as Record<string, string>) ?? {};
  return Object.entries(map).map(([id, url]) => [Number(id), url]);
}

describe('openUrls — the "open these now" path outside a session', () => {
  it('opens every URL and records nothing — opening is not finishing', async () => {
    await seed(3);
    await settled(openUrls(['https://j.test/1', 'https://j.test/2']));
    expect(openTabs.size).toBe(2);
    expect(await statuses()).toEqual({ 'https://j.test/1': 'new', 'https://j.test/2': 'new', 'https://j.test/3': 'new' });
  });

  it('carries on past a URL whose tab could not be opened', async () => {
    await seed(2);
    const create = chrome.tabs.create as unknown as ReturnType<typeof vi.fn>;
    const real = create.getMockImplementation()!;
    create.mockImplementation(async (props: { url: string }) => {
      if (props.url === 'https://j.test/1') throw new Error('cannot open');
      return real(props);
    });

    await settled(openUrls(['https://j.test/1', 'https://j.test/2']));

    expect([...openTabs.values()].map((t) => t.url)).toEqual(['https://j.test/2']);
  });
});

describe('openUrls — closing an opened tab finishes its posting', () => {
  it('finishes the posting a closed tab was opened for, and takes no slot', async () => {
    await seed(3);
    await settled(openUrls(['https://j.test/1', 'https://j.test/2'], 500));
    const [[tab, url]] = await openedTabs();
    expect(url).toBe('https://j.test/1');
    closeTab(tab);
    await settled(onTabClosed(tab));
    expect(await statuses()).toEqual({ 'https://j.test/1': 'done', 'https://j.test/2': 'new', 'https://j.test/3': 'new' });
    // No queue: nothing tops up and no queue tab appears.
    expect(openTabs.size).toBe(1);
    expect(await sessionTabs()).toEqual([]);
    expect((await openedTabs()).map(([, u]) => u)).toEqual(['https://j.test/2']);
  });

  it('finishes nothing with openedTabsFinish off', async () => {
    await seed(1);
    await saveSettings({ ...(await getSettings()), openedTabsFinish: false });
    await settled(openUrls(['https://j.test/1']));
    const [[tab]] = await openedTabs();
    closeTab(tab);
    await settled(onTabClosed(tab));
    expect(await statuses()).toEqual({ 'https://j.test/1': 'new' });
    expect(await openedTabs()).toEqual([]);
  });

  it('Undo closes the tabs still open without finishing them, and unfinishes the closed ones', async () => {
    await seed(3);
    const since = Date.now();
    await settled(openUrls(['https://j.test/1', 'https://j.test/2', 'https://j.test/3'], since));
    const [[first]] = await openedTabs();
    closeTab(first);
    await settled(onTabClosed(first));
    expect((await statuses())['https://j.test/1']).toBe('done');

    await settled(undoOpen(['https://j.test/1', 'https://j.test/2', 'https://j.test/3'], since));
    expect(openTabs.size).toBe(0);
    expect(await openedTabs()).toEqual([]);
    expect(new Set(Object.values(await statuses()))).toEqual(new Set(['new']));
  });

  it('Undo leaves a posting finished before the run alone', async () => {
    await seed(2);
    await settled(openUrls(['https://j.test/1'], 100));
    const [[tab]] = await openedTabs();
    closeTab(tab);
    await settled(onTabClosed(tab));
    // j.test/2 was finished elsewhere, before the run it is named in.
    const list = await getJobUrls();
    await saveJobUrls(list.map((e) => (e.url === 'https://j.test/2'
      ? { ...e, status: 'done' as const, history: [...e.history, { status: 'done' as const, at: 50 }] }
      : e)));
    await settled(undoOpen(['https://j.test/1', 'https://j.test/2'], Date.now() + 1_000_000));
    // `since` after j.test/1's finish too: an Undo never reaches back past its own run.
    expect(await statuses()).toEqual({ 'https://j.test/1': 'done', 'https://j.test/2': 'done' });
  });

  it('Undo while the tabs are still opening stops the run', async () => {
    await seed(5);
    const since = Date.now();
    const run = openUrls(URLS, since);
    await vi.advanceTimersByTimeAsync(300); // two opened, the rest waiting on the stagger
    await undoOpen(URLS, since);
    await settled(run);
    expect(openTabs.size).toBe(0);
    expect(await openedTabs()).toEqual([]);
    expect(new Set(Object.values(await statuses()))).toEqual(new Set(['new']));
  });
});

describe('queued links that would leave the browser', () => {
  const APP = 'linkedin://jobs/view/7';

  it('never opens a tab for an app-handoff URL, and leaves it queued', async () => {
    // Nothing could be filled there, and giving it a slot would stall the queue
    // for good — the same reasoning as a failed open.
    await saveJobUrls(addUrls([], [APP, 'https://j.test/2'], 1000).list);
    await settled(startSession(2));

    expect([...openTabs.values()].map((t) => t.url)).toEqual(['https://j.test/2']);
    expect(await statuses()).toEqual({ [APP]: 'new', 'https://j.test/2': 'new' });
    expect((await sessionTabs()).map(([, url]) => url)).toEqual(['https://j.test/2']);
  });

  it('opens the web address an intent: URL carries, at that address', async () => {
    const intent = `intent://acme.com/jobs/7#Intent;package=com.acme;S.browser_fallback_url=${
      encodeURIComponent('https://ats.test/jobs/7')};end`;
    await saveJobUrls(addUrls([], [intent], 1000).list);
    await settled(startSession(1));

    expect([...openTabs.values()].map((t) => t.url)).toEqual(['https://ats.test/jobs/7']);
    // Recorded against the database's own key, not the address it opened at.
    expect((await sessionTabs()).map(([, url]) => url)).toEqual([intent]);
  });

  it('hands the app link over when keepInBrowser is off', async () => {
    await chrome.storage.local.set({ settings: { keepInBrowser: false } });
    await saveJobUrls(addUrls([], [APP], 1000).list);
    await settled(startSession(1));

    expect([...openTabs.values()].map((t) => t.url)).toEqual([APP]);
  });
});

describe('queue membership — what a page is told about itself', () => {
  it('a queue tab knows it is one, and which posting it is', async () => {
    await seed(3);
    await settled(startSession(1));
    const [[tab, url]] = await sessionTabs();

    const state = await queueTab(tab);
    expect(state).toMatchObject({ inQueue: true, child: false, url });
    expect(state.progress?.total).toBe(3);
  });

  it('a tab the queue did not open is not in it', async () => {
    await seed(2);
    await settled(startSession(1));
    expect((await queueTab(9999)).inQueue).toBe(false);
    expect((await queueTab(undefined)).inQueue).toBe(false);
  });

  it('a tab opened from a queue tab belongs to the same posting, without taking a slot', async () => {
    await seed(3);
    await settled(startSession(1));
    const [[tab, url]] = await sessionTabs();

    await adoptChildTab(500, tab);
    await adoptChildTab(501, 500); // a handoff from the handoff
    expect(await queueTab(500)).toMatchObject({ inQueue: true, child: true, url });
    expect(await queueTab(501)).toMatchObject({ inQueue: true, child: true, url });
    expect(await sessionTabs()).toHaveLength(1);
  });

  it('closing a child tab finishes nothing and opens nothing', async () => {
    await seed(3);
    await settled(startSession(1));
    const [[tab]] = await sessionTabs();
    await adoptChildTab(500, tab);

    await settled(onTabClosed(500));

    expect((await statuses())['https://j.test/1']).toBe('new');
    expect(openTabs.size).toBe(1);
    expect((await queueTab(500)).inQueue).toBe(false);
  });

  it('a tab opened from an ordinary tab is not adopted', async () => {
    await seed(2);
    await settled(startSession(1));
    await adoptChildTab(500, 9999);
    expect((await queueTab(500)).inQueue).toBe(false);
  });

  it('skipping from a child tab frees the parent\'s slot', async () => {
    await seed(3);
    await settled(startSession(1));
    const [[tab, url]] = await sessionTabs();
    await adoptChildTab(500, tab);

    await settled(skipUrl(url, 500));

    expect((await statuses())[url]).toBe('done');
    expect((await sessionTabs()).map(([, u]) => u)).toEqual(['https://j.test/2']);
  });
});

describe('progress counts this queue, not every queue before it', () => {
  it('leaves postings finished before the session out of its total', async () => {
    // Yesterday's queue: two postings, both done before today's session started.
    const old = addUrls([], ['https://old.test/a', 'https://old.test/b'], 100).list
      .map((e) => ({ ...e, status: 'done' as const, history: [...e.history, { status: 'done' as const, at: 200 }] }));
    await saveJobUrls([...old, ...addUrls([], URLS.slice(0, 3), 1000).list]);

    const state = await settled(startSession(1));
    expect(state.progress.total).toBe(3);
    expect(state.progress.done).toBe(0);

    const [[tab]] = await sessionTabs();
    closeTab(tab);
    await settled(onTabClosed(tab));
    const after = await sessionState();
    expect(after.progress.done).toBe(1);
    expect(after.progress.total).toBe(3);
  });

  it('tells a queue tab the session-scoped numbers for its chip', async () => {
    const old = addUrls([], ['https://old.test/a'], 100).list
      .map((e) => ({ ...e, status: 'done' as const, history: [...e.history, { status: 'done' as const, at: 200 }] }));
    await saveJobUrls([...old, ...addUrls([], URLS.slice(0, 2), 1000).list]);
    await settled(startSession(1));
    const [[tab]] = await sessionTabs();
    expect((await queueTab(tab)).progress?.total).toBe(2);
  });

  it('with no session running, reports the next queue: what is waiting', async () => {
    const old = addUrls([], ['https://old.test/a'], 100).list
      .map((e) => ({ ...e, status: 'done' as const, history: [...e.history, { status: 'done' as const, at: 200 }] }));
    await saveJobUrls([...old, ...addUrls([], URLS.slice(0, 4), 1000).list]);
    const state = await sessionState();
    expect(state.progress).toMatchObject({ total: 4, done: 0, queued: 4 });
  });
});

describe('the on/off switch follows the queue', () => {
  const switchOn = async () => (await getSettings()).fillAutomatically;
  const setSwitch = async (on: boolean, turnsOn = true) =>
    saveSettings({ ...(await getSettings()), fillAutomatically: on, queueTurnsOn: turnsOn });

  it('a queue started while paused turns filling on, and off again once it drains', async () => {
    await setSwitch(false);
    await seed(1);
    await settled(startSession(1));
    expect(await switchOn()).toBe(true);

    const [[tab]] = await sessionTabs();
    closeTab(tab);
    await settled(onTabClosed(tab));
    expect((await sessionState()).active).toBe(false);
    expect(await switchOn()).toBe(false);
  });

  it('leaves a switch that was already on alone when the queue is over', async () => {
    await setSwitch(true);
    await seed(1);
    await settled(startSession(1));
    const [[tab]] = await sessionTabs();
    closeTab(tab);
    await settled(onTabClosed(tab));
    expect(await switchOn()).toBe(true);
  });

  it('Stop turns it back off once the queue\'s tabs are closed', async () => {
    await setSwitch(false);
    await seed(3);
    await settled(startSession(2));
    await settled(stopSession());
    expect(await switchOn()).toBe(false);
  });

  it('after Stop, waits for an employer form it left open — the user may be mid-application', async () => {
    await setSwitch(false);
    await seed(3);
    await settled(startSession(1));
    const [[tab]] = await sessionTabs();
    const child = await chrome.tabs.create({ url: 'https://employer.test/apply' });
    await adoptChildTab(child.id!, tab);

    await settled(stopSession());
    expect(await switchOn()).toBe(true);

    closeTab(child.id!);
    await settled(onTabClosed(child.id!));
    expect(await switchOn()).toBe(false);
  });

  it('Stop with no tab open turns it straight back off', async () => {
    await setSwitch(false);
    await seed(1);
    await settled(startSession(1));
    const [[tab]] = await sessionTabs();
    closeTab(tab);
    // The tab closed while the worker slept: Stop is the first thing to hear of it.
    await stopSession();
    expect(await switchOn()).toBe(false);
  });

  it('resizing a running queue does not take the switch\'s original state again', async () => {
    await setSwitch(false);
    await seed(3);
    await settled(startSession(1));
    await settled(startSession(2)); // a resize: the switch is on now, but was off
    await stopSession();
    for (const [tab] of await sessionTabs()) {
      closeTab(tab);
      await settled(onTabClosed(tab));
    }
    expect(await switchOn()).toBe(false);
  });

  it('with the setting off, a paused extension stays paused', async () => {
    await setSwitch(false, false);
    await seed(1);
    await settled(startSession(1));
    expect(await switchOn()).toBe(false);
  });
});

describe('the queue keeps to its tab group', () => {
  /** A tab that is not the queue's — Options, or whatever else the user keeps there. */
  async function otherTab(groupId: number, windowId = 1): Promise<number> {
    return (await chrome.tabs.create({ url: 'https://other.test/', groupId, windowId } as chrome.tabs.CreateProperties)).id!;
  }
  /** Move a tab as the user would: Chrome changes it, then reports it. */
  async function move(tabId: number, groupId: number): Promise<void> {
    openTabs.get(tabId)!.groupId = groupId;
    await onTabGrouped(tabId, groupId);
  }
  const queueGroups = async () => (await sessionTabs()).map(([id]) => openTabs.get(id)!.groupId);

  it('started from a tab in a group, opens every posting in that group and its window', async () => {
    await seed(4);
    await otherTab(7, 3);
    await settled(startSession(2, undefined, 7));
    expect(await queueGroups()).toEqual([7, 7]);
    expect((await sessionTabs()).map(([id]) => openTabs.get(id)!.windowId)).toEqual([3, 3]);
  });

  it('started from a tab in no group, opens them in none', async () => {
    await seed(2);
    await settled(startSession(2, undefined, -1));
    expect(await queueGroups()).toEqual([-1, -1]);
    expect(chrome.tabs.group).not.toHaveBeenCalled();
  });

  it('follows its tabs into a group made while it runs — on a close, and on Next', async () => {
    await seed(5);
    await settled(startSession(2));
    const [[a], [b]] = await sessionTabs();
    await move(a, 9);
    await move(b, 9);

    closeTab(a);
    await settled(onTabClosed(a));
    expect(await queueGroups()).toEqual([9, 9]);

    await settled(skipUrl('https://j.test/2', b));
    expect(await queueGroups()).toEqual([9, 9]);
    expect((await sessionTabs()).map(([, url]) => url)).toEqual(['https://j.test/3', 'https://j.test/4']);
  });

  it('Next with one tab at a time joins the group before the old tab leaves it', async () => {
    await seed(2);
    await settled(startSession(1));
    const [[a]] = await sessionTabs();
    await move(a, 9);
    await settled(skipUrl('https://j.test/1', a));
    expect(openTabs.has(a)).toBe(false);
    expect(await queueGroups()).toEqual([9]);
  });

  it('a closing tab reported as leaving its group does not forget the group', async () => {
    await seed(3);
    await otherTab(9);
    await settled(startSession(1));
    const [[a]] = await sessionTabs();
    await move(a, 9);

    closeTab(a);
    await onTabGrouped(a, -1);
    await settled(onTabClosed(a));
    expect(await queueGroups()).toEqual([9]);
  });

  it('one tab dragged out leaves the queue where it is; the last one out takes it along', async () => {
    await seed(5);
    await otherTab(9);
    await settled(startSession(2, undefined, 9));
    const [[a], [b]] = await sessionTabs();

    await move(a, 4);
    closeTab(a);
    await settled(onTabClosed(a));
    expect(await queueGroups()).toEqual([9, 9]);

    const [, [c]] = await sessionTabs();
    await move(b, -1);
    await move(c, -1);
    closeTab(b);
    await settled(onTabClosed(b));
    expect(await queueGroups()).toEqual([-1, -1]);
  });

  it('a tab the queue did not open moves nothing', async () => {
    await seed(3);
    await settled(startSession(1));
    const other = await otherTab(5);
    await onTabGrouped(other, 5);
    const [[a]] = await sessionTabs();
    closeTab(a);
    await settled(onTabClosed(a));
    expect(await queueGroups()).toEqual([-1]);
  });

  it('a group that is gone, or that refuses the tab, costs no posting its slot', async () => {
    await seed(3);
    await settled(startSession(1, undefined, 9)); // nothing is in group 9
    expect((await sessionTabs()).map(([, url]) => url)).toEqual(['https://j.test/1']);
    expect(await queueGroups()).toEqual([-1]);

    const [[a]] = await sessionTabs();
    await otherTab(9);
    await move(a, 9);
    (chrome.tabs.group as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('user may be dragging a tab'));
    closeTab(a);
    await settled(onTabClosed(a));
    expect((await sessionTabs()).map(([, url]) => url)).toEqual(['https://j.test/2']);
    expect(await queueGroups()).toEqual([-1]);
  });

  it('started again after a Stop, goes back to the group', async () => {
    await seed(2);
    await otherTab(9);
    await settled(startSession(1, undefined, 9));
    await settled(stopSession());
    await settled(startSession(1, undefined, -1));
    expect(await queueGroups()).toEqual([9]);
  });

  it('with the setting off, opens them in no group', async () => {
    await seed(2);
    await saveSettings({ ...(await getSettings()), queueKeepsGroup: false });
    await otherTab(9);
    await settled(startSession(1, undefined, 9));
    expect(await queueGroups()).toEqual([-1]);
  });
});
