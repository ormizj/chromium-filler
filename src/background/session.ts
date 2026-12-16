/**
 * The queue session: the background half of "work through 60 job links".
 *
 * The old behaviour was a dump — one `chrome.tabs.create` per URL in a tight
 * loop, so importing 60 postings meant 60 tabs and 60 content scripts filling
 * at once. That is unusable on mobile and unmanageable on desktop, and there
 * was no way to tell where you were or to stop half-way.
 *
 * A session is a sliding window instead: at most `batchSize` job tabs exist at
 * any moment, and *finishing one is what opens the next* — skipping it, or simply
 * closing the tab, which also marks the posting done:
 * the user submits on the site by hand, so closing the tab is the one "done" the
 * extension ever hears. The queue itself is derived from the job-URL database
 * (see `src/shared/queue.ts`), so nothing here duplicates that state.
 *
 * A session runs **one batch** (`shared/batches.ts`): Start picks it, the window
 * opens only its postings, and the progress is the batch's own. Stop closes the
 * tabs the queue opened *without* finishing their postings — Stop is "not now",
 * never "done" — so starting the batch again carries it on where it was.
 *
 * State is split by lifetime: the session's existence lives in
 * `chrome.storage.local` so it survives a browser restart and can be resumed,
 * while the tab↔URL maps live in `chrome.storage.session` because tab ids mean
 * nothing across restarts.
 */

import { QUEUE_SESSION_KEY, type QueueTabState, type SessionState } from '../shared/messages';
import type { JobUrlEntry, Settings } from '../shared/types';
import {
  getJobUrls, getQueueChoices, getSettings, mutateJobUrls, setAddTarget, setFillingOn, setRunBatch,
} from '../shared/storage';
import { batchOf, finishOnClose, recordStatus, statusForUrl, unfinish } from '../shared/jobUrls';
import { batchProgress, nextToOpen } from '../shared/queue';
import { batchSummaries, carryOnBatch, nextRunBatch } from '../shared/batches';
import { batchName } from '../shared/labels';
import { navigableUrl } from '../shared/appLink';
import { DEFAULT_SETTINGS } from '../shared/defaults';

const LOG = '[chromium-filler:session]';

/** Gap between opens, so a batch doesn't hit the network as one thundering herd. */
const STAGGER_MS = 250;
/**
 * How long a skipped tab stays on screen before it closes: the tab vanishing under
 * the press reads as a crash rather than as the skip landing.
 */
export const SKIP_CLOSE_DELAY_MS = 1500;

const SESSION_KEY = QUEUE_SESSION_KEY;
const TABS_KEY = 'queueTabs';
/**
 * Tabs opened *from* a queue tab — the employer's form behind "Apply on company
 * website" — mapped to the queue tab they came from. They belong to the posting
 * (the chip, the card's queue strip) but are not slots: closing one finishes
 * nothing, and they never count against `batchSize`.
 */
const CHILDREN_KEY = 'queueChildTabs';
/**
 * Child tabs a Stop left open: the queue let go of them (no chip, nothing to
 * finish), but they still hold a form the user may be filling — so the switch is
 * not put back off (`restoreFillingIfOver`) until the last of them closes.
 */
const LINGER_KEY = 'queueLingerTabs';
/**
 * The browser tab group the queue is in: the one Start was pressed from, or the one
 * the user put the queue's tabs into since (`onTabGrouped`). Every tab the queue opens
 * joins it. Kept with the tab maps because a group id, like a tab id, means nothing
 * after a restart. All of it — `tabs.group`, `tab.groupId`, `tabs.query({ groupId })`
 * — works without the `tabGroups` permission.
 */
const GROUP_KEY = 'queueGroup';
/**
 * Tabs Postings → Open all new opened (tab id → url): no queue, no slots — but
 * closing one finishes its posting, as closing a queue tab does
 * (`finishesOpenedTabs`), and that run's Undo closes them without finishing any.
 */
const OPENED_KEY = 'openedTabs';
/** Chrome's `TAB_GROUP_ID_NONE`, which lives in an API we have no permission for. */
const NO_GROUP = -1;

interface SessionRecord {
  active: boolean;
  batchSize: number;
  startedAt: number;
  /**
   * Every posting this session has opened. A posting is `new` until the user
   * finishes it, so status alone cannot say "already had its turn" — and without
   * this, one whose finish lost a race would reopen at the next top-up.
   * Reset when a session starts, so the next one offers the unfinished again.
   */
  opened?: string[];
  /**
   * The on/off switch was off when this session started, and the session turned
   * it on (`queueTurnsOn`): turn it back off once the queue is over. Absent when
   * the switch was already on — then nothing is restored. Kept here, in
   * `chrome.storage.local`, so a worker restart mid-queue does not forget it.
   */
  restoreFillingOff?: boolean;
  /** The batch this session runs (`batchOf`). Absent only in an older build's record. */
  batch?: number;
  /** When it stopped or drained. */
  endedAt?: number;
}

const NO_SESSION: SessionRecord = { active: false, batchSize: DEFAULT_SETTINGS.sessionBatchSize, startedAt: 0 };

async function getRecord(): Promise<SessionRecord> {
  const raw = await chrome.storage.local.get(SESSION_KEY);
  return (raw[SESSION_KEY] as SessionRecord) ?? NO_SESSION;
}

async function setRecord(record: SessionRecord): Promise<void> {
  await chrome.storage.local.set({ [SESSION_KEY]: record });
}

/** Tab id (as a string key) -> the job URL it was opened for. */
async function getTabs(): Promise<Record<string, string>> {
  const raw = await chrome.storage.session.get(TABS_KEY);
  return (raw[TABS_KEY] as Record<string, string>) ?? {};
}

async function setTabs(tabs: Record<string, string>): Promise<void> {
  await chrome.storage.session.set({ [TABS_KEY]: tabs });
}

/** Child tab id -> the queue tab it was opened from. */
async function getChildren(): Promise<Record<string, string>> {
  const raw = await chrome.storage.session.get(CHILDREN_KEY);
  return (raw[CHILDREN_KEY] as Record<string, string>) ?? {};
}

async function setChildren(children: Record<string, string>): Promise<void> {
  await chrome.storage.session.set({ [CHILDREN_KEY]: children });
}

async function getLinger(): Promise<string[]> {
  const raw = await chrome.storage.session.get(LINGER_KEY);
  return (raw[LINGER_KEY] as string[] | undefined) ?? [];
}

async function setLinger(ids: string[]): Promise<void> {
  await chrome.storage.session.set({ [LINGER_KEY]: ids });
}

async function getOpened(): Promise<Record<string, string>> {
  const raw = await chrome.storage.session.get(OPENED_KEY);
  return (raw[OPENED_KEY] as Record<string, string>) ?? {};
}

/**
 * Change the opened-tab map, one change at a time: a run records its tabs while
 * the user closes others, and two read-modify-writes side by side lose one.
 */
let openedWrites: Promise<unknown> = Promise.resolve();

function mutateOpened<T>(fn: (map: Record<string, string>) => T): Promise<T> {
  const run = async (): Promise<T> => {
    const map = await getOpened();
    const out = fn(map);
    await chrome.storage.session.set({ [OPENED_KEY]: map });
    return out;
  };
  const next = openedWrites.then(run, run);
  openedWrites = next.catch(() => undefined);
  return next;
}

async function getGroup(): Promise<number> {
  const raw = await chrome.storage.session.get(GROUP_KEY);
  return (raw[GROUP_KEY] as number | undefined) ?? NO_GROUP;
}

async function setGroup(groupId: number): Promise<void> {
  await chrome.storage.session.set({ [GROUP_KEY]: groupId });
}

/** The lingering child tabs still open; the closed ones are forgotten. */
async function liveLinger(): Promise<string[]> {
  const ids = await getLinger();
  if (ids.length === 0) return ids;
  const live: string[] = [];
  await Promise.all(ids.map(async (id) => {
    if (await chrome.tabs.get(Number(id)).catch(() => undefined)) live.push(id);
  }));
  if (live.length !== ids.length) await setLinger(live);
  return live;
}

/**
 * The user closed a queue tab, so they are done with its posting — record that.
 * `finishOnClose` only ever moves `new`, so a
 * posting already done (Skip removes the tab from the map first, so this never
 * even runs for it) or set by hand keeps its log as it is.
 */
async function finishPostings(urls: string[]): Promise<void> {
  if (!urls.length) return;
  const now = Date.now();
  await writeJobs((list) => urls.reduce((acc, url) => finishOnClose(acc, url, now), list));
}

/**
 * The session's writes to the job list, one at a time. Two tabs closing together
 * each read-modify-write the whole list, and the second write would put back the
 * first posting's `new` — the one fact that says it still needs doing.
 */
let writes: Promise<unknown> = Promise.resolve();

function writeJobs(fn: (list: JobUrlEntry[]) => JobUrlEntry[]): Promise<unknown> {
  writes = writes.then(() => mutateJobUrls(fn), () => mutateJobUrls(fn));
  return writes;
}

/**
 * Drop tabs the user closed while the worker was asleep. Without this a dead
 * tab keeps occupying a slot forever and the session quietly stalls — and its
 * posting is finished exactly as `onTabClosed` would have finished it.
 */
async function liveTabs(): Promise<Record<string, string>> {
  const tabs = await getTabs();
  const ids = Object.keys(tabs);
  if (ids.length === 0) return tabs;

  const live: Record<string, string> = {};
  await Promise.all(ids.map(async (id) => {
    const tab = await chrome.tabs.get(Number(id)).catch(() => undefined);
    if (tab) live[id] = tabs[id];
  }));
  if (Object.keys(live).length !== ids.length) {
    await setTabs(live);
    await finishPostings(ids.filter((id) => !(id in live)).map((id) => tabs[id]));
  }
  return live;
}

/**
 * Serializes top-ups within this worker's lifetime. Two events landing together
 * (a tab closing while a submit is being recorded) would otherwise each see the
 * same free slot and open the same posting twice.
 */
let chain: Promise<void> = Promise.resolve();

function serialize(fn: () => Promise<void>): Promise<void> {
  chain = chain.then(fn, fn);
  return chain;
}

/**
 * Open one queued posting, or nothing when its URL would leave the browser.
 *
 * The check is here rather than in `urlImport.ts` on purpose: the job database is
 * data and `keepInBrowser` is behaviour, so filtering on the way in would destroy
 * a URL that turning the setting off ought to bring back. An `intent://` entry
 * that carries a web address is opened at that address.
 */
async function openJobTab(url: string, keepInBrowser: boolean, windowId?: number): Promise<chrome.tabs.Tab | undefined> {
  const target = navigableUrl(url, undefined, keepInBrowser);
  if (!target) {
    console.warn(LOG, 'not opening a posting that hands off to an app —', url);
    return undefined;
  }
  return chrome.tabs.create({ url: target, active: false, ...(windowId == null ? {} : { windowId }) }).catch((e) => {
    console.warn(LOG, 'could not open', url, e);
    return undefined;
  });
}

/**
 * The group the next queue tab joins, and the window it is in. The one place
 * `queueKeepsGroup` is read. Asked of the browser each time, because a group goes
 * with its last tab: nothing in it means there is nothing to join.
 */
async function queueGroup(settings: Pick<Settings, 'queueKeepsGroup'>): Promise<{ groupId: number; windowId: number } | undefined> {
  if (!settings.queueKeepsGroup) return undefined;
  const groupId = await getGroup();
  if (groupId === NO_GROUP) return undefined;
  const [tab] = await chrome.tabs.query({ groupId }).catch(() => []);
  return tab && { groupId, windowId: tab.windowId };
}

/**
 * A tab was put into a group, or taken out of one (-1). When it is the queue's, the
 * queue goes with it — unless another of its tabs is still in the group it knows: one
 * stray tab does not move the queue, the last one out does.
 *
 * A tab being closed may be reported as leaving its group too. It is gone by the time
 * we ask, and must not take the group with it: the next posting is about to join it.
 */
export async function onTabGrouped(tabId: number, groupId: number): Promise<void> {
  const tabs = await getTabs();
  if (!(String(tabId) in tabs)) return;
  if (!(await chrome.tabs.get(tabId).catch(() => undefined))) return;
  const known = await getGroup();
  if (known === groupId) return;
  if (known !== NO_GROUP) {
    const members = await chrome.tabs.query({ groupId: known }).catch(() => []);
    if (members.some((t) => t.id !== tabId && String(t.id) in tabs)) return;
  }
  await setGroup(groupId);
}

/**
 * Whether starting a queue turns the switch on. The one place `queueTurnsOn` is
 * read: only when it is on, and only when the switch is actually off.
 */
export function fillingForQueue(settings: Pick<Settings, 'queueTurnsOn' | 'fillAutomatically'>): boolean {
  return settings.queueTurnsOn && !settings.fillAutomatically;
}

/**
 * The queue is over — stopped or drained, and every tab it opened closed, the
 * employer forms a Stop left open included — so put the switch back the way the
 * session found it. Not while one of those is open: the user may be mid-application
 * there, and switching off would strip the card and the outlines from that form.
 */
async function restoreFillingIfOver(): Promise<void> {
  const record = await getRecord();
  if (record.active || !record.restoreFillingOff) return;
  if (Object.keys(await liveTabs()).length > 0) return;
  if ((await liveLinger()).length > 0) return;
  await setRecord({ ...record, restoreFillingOff: false });
  await setFillingOn(false);
  console.info(LOG, 'queue over — the switch is back off, as the queue found it');
}

/** The batch the queue last ran, on either browser. */
async function lastRunBatch(): Promise<number | undefined> {
  return (await getQueueChoices()).runBatch;
}

/**
 * The batch a report is about: the running one, else the one Start would offer
 * (`nextRunBatch`) — what the next press of Start would work through.
 */
async function reportedBatch(record: SessionRecord, list: JobUrlEntry[]): Promise<number | undefined> {
  if (record.active && record.batch !== undefined) return record.batch;
  return nextRunBatch(list, { lastRun: await lastRunBatch() });
}

/** A batch's short name, told apart from the other batches in the list. */
function nameOf(batch: number | undefined, list: JobUrlEntry[]): string | undefined {
  if (batch === undefined) return undefined;
  return batchName(batch, batchSummaries(list).map((b) => b.id));
}

/** Open enough of the batch's waiting postings to bring the window back up to `batchSize`. */
async function topUp(): Promise<void> {
  let record = await getRecord();
  if (!record.active) return restoreFillingIfOver();

  const tabs = await liveTabs();
  const inFlight = Object.values(tabs);
  const list = await getJobUrls();
  if (record.batch === undefined) {
    // A session an older build started, before batches: adopt the one Start offers.
    const batch = nextRunBatch(list, { lastRun: await lastRunBatch(), seen: record.opened ?? [] });
    record = { ...record, batch };
    await setRecord(record);
  }
  const urls = nextToOpen(list, inFlight, record.batchSize, record.opened ?? [], record.batch);
  if (urls.length === 0) {
    // Nothing left to open in the batch and nothing still open: carry on with the
    // next batch (`queueCarriesOn`), or the queue is finished.
    if (inFlight.length === 0) {
      const next = record.batch === undefined
        ? undefined
        : carryOnBatch(await getSettings(), list, record.batch, record.opened ?? []);
      if (next !== undefined) {
        await setRecord({ ...record, batch: next });
        await setRunBatch(next);
        console.info(LOG, 'batch drained — carrying on with the next');
        return topUp();
      }
      await setRecord({ ...record, active: false, endedAt: Date.now() });
      console.info(LOG, 'queue drained — session complete');
      await restoreFillingIfOver();
    }
    return;
  }

  // A posting that failed to open has no tab in the map, so it stays waiting and
  // the next top-up tries it again. Nothing is written to the database here: a
  // posting with a tab on it is still `new` until the user finishes it.
  const opened: string[] = [];
  const settings = await getSettings();
  for (const url of urls) {
    // A Stop pressed during the stagger opens nothing more — and leaves nothing
    // mapped that it has already closed.
    if (!(await getRecord()).active) break;
    const group = await queueGroup(settings);
    const tab = await openJobTab(url, settings.keepInBrowser, group?.windowId);
    if (tab?.id != null) {
      opened.push(url);
      // Recorded per tab, the moment it exists — not once the whole batch has
      // opened. The page asks "did the queue open me?" as soon as it loads, and a
      // map written after the stagger would answer no to every tab but the last.
      // Added to the map as it is *now*, never to a copy taken before the
      // stagger: a tab closed meanwhile (`onTabClosed`) would be written back, a
      // dead slot that a stopped queue never tops up again to notice.
      await setTabs({ ...(await getTabs()), [String(tab.id)]: url });
      // After the map, and never fatal: refused (the user is dragging a tab, the
      // group just closed), the posting is still open, only outside the group.
      if (group) {
        await chrome.tabs.group({ groupId: group.groupId, tabIds: tab.id })
          .catch((e) => console.warn(LOG, 'could not join the queue’s tab group', e));
      }
    }
    await delay(STAGGER_MS);
  }
  // Re-read: a Stop pressed during the stagger must not be written back over.
  const latest = await getRecord();
  await setRecord({ ...latest, opened: [...(latest.opened ?? []), ...opened] });
  console.info(LOG, `opened ${opened.length}, ${Object.keys(await getTabs()).length} in flight`);
}

/**
 * Begin a session on one batch — `batch`, else the one Start offers
 * (`nextRunBatch`) — and fill the first window. While one runs, only resize it.
 *
 * `groupId` is the tab group of the tab Start was pressed in. Pressed outside any, the
 * queue keeps the group it was last in, so Stop and Start carry on in the same place.
 */
export async function startSession(batchSize?: number, batch?: number, groupId = NO_GROUP): Promise<SessionState> {
  const settings = await getSettings();
  const size = Math.max(1, batchSize ?? settings.sessionBatchSize);
  const record = await getRecord();
  if (record.active) {
    // A resize keeps the running session's history — and its note about the
    // switch: it is on now because this session turned it on.
    await setRecord({ ...record, batchSize: size });
  } else {
    const list = await getJobUrls();
    const run = batch ?? nextRunBatch(list, { lastRun: await lastRunBatch() });
    if (run === undefined) return sessionState();
    // A fresh start forgets the last session. A stopped one still winding down its
    // tabs owes the switch a restore, and this session inherits that debt.
    const turnOn = fillingForQueue(settings);
    if (turnOn) await setFillingOn(true);
    if (groupId !== NO_GROUP) await setGroup(groupId);
    // The batch it runs draws the Stale line (`jobView`), and the next links added
    // begin a new batch. Both synced, so the other browser agrees.
    await setRunBatch(run);
    await setAddTarget(undefined);
    await setRecord({
      active: true,
      batchSize: size,
      startedAt: Date.now(),
      batch: run,
      // Forgotten on every start: what a Stop closed unfinished is offered again.
      opened: [],
      restoreFillingOff: turnOn || !!record.restoreFillingOff,
    });
  }
  await serialize(topUp);
  return sessionState();
}

/**
 * Close the tabs the queue opened, finishing nothing: their postings stay waiting,
 * and starting the batch again carries on. Unmapped first — as Skip does — so the
 * close the browser reports (`onTabClosed`) is not taken for the user's "done".
 * The employer forms opened from them stay open, let go of: no chip, nothing to
 * finish, but the switch waits for them (`LINGER_KEY`).
 */
async function closeQueueTabs(): Promise<void> {
  const [tabs, children, linger] = await Promise.all([getTabs(), getChildren(), getLinger()]);
  await setTabs({});
  await setChildren({});
  await setLinger([...new Set([...linger, ...Object.keys(children)])]);
  // Written again now the maps are empty: every page watches the record, and asks
  // once more whether it is a queue tab — a child tab hears it is not, and drops
  // its chip. (Pages cannot see the maps themselves.)
  await setRecord({ ...(await getRecord()), endedAt: Date.now() });
  for (const id of Object.keys(tabs)) {
    setTimeout(() => chrome.tabs.remove(Number(id)).catch(() => {}), SKIP_CLOSE_DELAY_MS);
  }
  await restoreFillingIfOver();
}

/**
 * Stop: open nothing more, and close the queue's tabs without finishing their
 * postings. `active` goes false at once, outside the chain, so a top-up mid-stagger
 * sees it before its next open; the closing waits for that top-up to end.
 */
export async function stopSession(): Promise<SessionState> {
  const record = await getRecord();
  if (!record.active) return sessionState();
  await setRecord({ ...record, active: false, endedAt: Date.now() });
  await serialize(closeQueueTabs);
  return sessionState();
}

/**
 * Mark a posting done, close its tab, and pull in the next one.
 *
 * `recordStatus`, not `applyStatus`: Skip is a button in the review modal, so it
 * is pressed just as often on a posting the user opened by hand as on a queued
 * one, and the latter is not in the database yet.
 *
 * The slot is freed here rather than by waiting for `onRemoved`, because the tab
 * closes only after `SKIP_CLOSE_DELAY_MS` — and a skip from a hand-opened tab
 * closes nothing the session owns.
 */
export async function skipUrl(url: string, senderTabId?: number): Promise<SessionState> {
  // A posting removed while its tab was open (Options → Queue → Clean up) stays
  // removed: Skip still closes the tab and moves on, but logging `done` after
  // the tombstone would bring it back. A page the database has never seen joins
  // the running batch, rather than making a batch of one.
  const record = await getRecord();
  const batch = record.active ? record.batch : undefined;
  await writeJobs((list) => (statusForUrl(list, url) === 'deleted' ? list : recordStatus(list, url, 'done', Date.now(), batch)));

  const tabs = await getTabs();
  // Skipped from the employer's form in a child tab: the slot is its parent's.
  const children = await getChildren();
  const sender = senderTabId != null ? (children[String(senderTabId)] ?? String(senderTabId)) : undefined;
  const tabId = Number(sender ?? Object.keys(tabs).find((id) => tabs[id] === url) ?? NaN);
  if (Number.isFinite(tabId)) {
    delete tabs[String(tabId)];
    await setTabs(tabs);
    setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), SKIP_CLOSE_DELAY_MS);
  }
  // Closing the tab fires onRemoved, which tops up — but only if the tab was
  // ours to begin with, so top up here too. `serialize` keeps that idempotent.
  await serialize(topUp);
  return sessionState();
}

/**
 * A tab closed. A queue tab finishes its posting and
 * frees its slot for the next; a child tab just stops being one.
 */
export async function onTabClosed(tabId: number): Promise<void> {
  const key = String(tabId);
  const opened = await mutateOpened((map) => {
    const url = map[key];
    delete map[key];
    return url;
  });
  if (opened) {
    if (finishesOpenedTabs(await getSettings())) await finishPostings([opened]);
    return;
  }
  const linger = await getLinger();
  if (linger.includes(key)) {
    await setLinger(linger.filter((id) => id !== key));
    await serialize(restoreFillingIfOver);
    return;
  }
  const children = await getChildren();
  if (key in children) {
    delete children[key];
    await setChildren(children);
    return;
  }
  const tabs = await getTabs();
  if (!(key in tabs)) return;
  const url = tabs[key];
  delete tabs[key];
  await setTabs(tabs);
  // Its children outlive it as ordinary tabs: the posting they belonged to is done.
  for (const [child, parent] of Object.entries(children)) if (parent === key) delete children[child];
  await setChildren(children);
  await finishPostings([url]);
  await serialize(topUp);
}

/** Whether a tab belongs to the current session (used to attribute a skip). */
export async function urlForTab(tabId: number): Promise<string | undefined> {
  return (await getTabs())[String(tabId)];
}

/**
 * A tab was opened from another. If that one is a queue tab (or one of its
 * children), the new tab belongs to the same posting — always recorded against the
 * queue tab itself, so a chain of handoffs still points at the slot.
 */
export async function adoptChildTab(tabId: number, openerTabId: number): Promise<void> {
  const [tabs, children] = await Promise.all([getTabs(), getChildren()]);
  const opener = String(openerTabId);
  const root = opener in tabs ? opener : children[opener];
  if (!root) return;
  children[String(tabId)] = root;
  await setChildren(children);
}

/**
 * The page's question: did the queue open me? Answered for the sender's own tab
 * only, with the posting it belongs to and the queue's progress for the chip.
 */
export async function queueTab(tabId: number | undefined): Promise<QueueTabState> {
  if (tabId == null) return { inQueue: false };
  const [tabs, children, list, record] = await Promise.all([getTabs(), getChildren(), getJobUrls(), getRecord()]);
  const key = String(tabId);
  const root = key in tabs ? key : children[key];
  const url = root ? tabs[root] : undefined;
  if (!url) return { inQueue: false };
  const entry = list.find((e) => e.url === url);
  const batch = record.batch ?? (entry ? batchOf(entry) : undefined);
  return {
    inQueue: true,
    child: root !== key,
    url,
    active: record.active,
    batchName: nameOf(batch, list),
    progress: batchProgress(list, Object.values(tabs), batch),
  };
}

/**
 * The queue for the popup, the card and Options: while it runs, its batch; idle,
 * the batch Start would run (`reportedBatch`) — or none, with nothing waiting.
 *
 * `batchSize` is the running window while a session is active, and the saved
 * setting otherwise. The record keeps the last session's size after it stops,
 * and reporting that put the old number back in the Queue tab's field on every
 * reload — so a size chosen there looked as though it had never been saved.
 */
export async function sessionState(): Promise<SessionState> {
  const [record, tabs, list, settings] = await Promise.all([getRecord(), getTabs(), getJobUrls(), getSettings()]);
  const batch = await reportedBatch(record, list);
  return {
    active: record.active,
    batchSize: record.active ? record.batchSize : settings.sessionBatchSize,
    batch,
    batchName: nameOf(batch, list),
    progress: batchProgress(list, Object.values(tabs), batch),
  };
}

/**
 * Whether closing a tab Open all new opened finishes its posting. The one place
 * `openedTabsFinish` is read.
 */
function finishesOpenedTabs(settings: Pick<Settings, 'openedTabsFinish'>): boolean {
  return settings.openedTabsFinish;
}

/** The Open all new runs still opening, by their `since`: an Undo stops its own. */
const openRuns = new Map<number, { cancelled: boolean }>();

/**
 * Open an explicit set of URLs (Postings → Open all new, outside a session).
 * Staggered like a session batch so a hand-picked selection of 40 still doesn't
 * open as one burst. Each tab is recorded (`openedTabs`), so closing it finishes
 * its posting and the run's Undo (`undoOpen`, by the same `since`) can close it.
 */
export async function openUrls(urls: string[], since: number = Date.now()): Promise<void> {
  const run = { cancelled: false };
  openRuns.set(since, run);
  try {
    const { keepInBrowser } = await getSettings();
    for (const url of urls) {
      if (run.cancelled) return;
      const tab = await openJobTab(url, keepInBrowser);
      if (tab?.id != null) {
        const id = tab.id;
        // An Undo that landed while this tab was being made closes it here.
        const keep = await mutateOpened((map) => {
          if (run.cancelled) return false;
          map[String(id)] = url;
          return true;
        });
        if (!keep) {
          await chrome.tabs.remove(id).catch(() => {});
          return;
        }
      }
      await delay(STAGGER_MS);
    }
  } finally {
    openRuns.delete(since);
  }
}

/**
 * The Undo of an Open all new: stop the run if it is still opening, close the tabs
 * it opened that are still open — unmapped *first*, so their close finishes nothing
 * (Stop's and Next's pattern) — and put back to New what a closed one finished.
 * Answers how many tabs it closed.
 */
export async function undoOpen(urls: string[], since: number): Promise<number> {
  const run = openRuns.get(since);
  if (run) run.cancelled = true;
  const wanted = new Set(urls);
  const ids = await mutateOpened((map) => {
    const out: number[] = [];
    for (const [id, url] of Object.entries(map)) {
      if (!wanted.has(url)) continue;
      out.push(Number(id));
      delete map[id];
    }
    return out;
  });
  await Promise.all(ids.map((id) => chrome.tabs.remove(id).catch(() => {})));
  await writeJobs((list) => unfinish(list, urls, since));
  return ids.length;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
