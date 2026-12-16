/**
 * Background service worker: the queue session (`session.ts`), the sync
 * (`sync.ts`), and opening the options page. Nothing here fills, follows or sends
 * anything — that was the automation era. What it still owns is the one thing a
 * content script cannot see: which tabs belong to the queue, and what closing one
 * of them means.
 */

import { MSG, type Message } from '../shared/messages';
import { DEFAULT_STATE } from '../shared/defaults';
import { dropRetiredKeys } from '../shared/storage';
import {
  adoptChildTab, onTabClosed, onTabGrouped, openUrls, queueTab, sessionState, skipUrl, startSession, stopSession, undoOpen,
} from './session';
import {
  connectAccount, disconnectAccount, setSyncClient, syncIfReady, syncNow, syncOnStartup, syncState,
} from './sync';
import { handleStorageChange } from './autoSync';

const LOG = '[chromium-filler:bg]';

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    const existing = await chrome.storage.local.get(['profile', 'settings']);
    if (!existing.profile && !existing.settings) await chrome.storage.local.set({ ...DEFAULT_STATE });
  }
  if (details.reason === 'update') {
    await dropRetiredKeys().catch((e) => console.warn(LOG, 'cleanup failed', e));
  }
});

// Pull once per browser start, so a profile that was left behind is current
// before the first posting is opened. Beyond this, sync runs on a press, and —
// with "Sync automatically" on — after a change here (`autoSync.ts`) and when
// Options opens. All of those are events that wake the worker; there is no
// timer, which is why there is no `alarms` permission.
chrome.runtime.onStartup.addListener(() => {
  void syncOnStartup().catch((e) => console.warn(LOG, 'startup sync failed', e));
});

// Registered at the top level, so a change wakes a sleeping worker.
chrome.storage.onChanged.addListener((changes, area) => handleStorageChange(changes, area));

chrome.runtime.onMessage.addListener((msg: Message, sender, sendResponse) => {
  // An embedded form's report, carried to the card the top frame draws. The
  // sender's frame id is added here — a frame cannot know its own.
  if (msg.type === MSG.FRAME_REPORT) {
    const tabId = sender.tab?.id;
    if (tabId != null && sender.frameId) {
      chrome.tabs.sendMessage(tabId, { ...msg, frameId: sender.frameId }, { frameId: 0 }).catch(() => {});
    }
    return false;
  }
  // The card's Fill again reaches every frame of its tab, not only its own.
  if (msg.type === MSG.FILL_TAB) {
    const tabId = sender.tab?.id;
    if (tabId != null) chrome.tabs.sendMessage(tabId, { type: MSG.RUN }).catch(() => {});
    return false;
  }
  // The card's Undo, to whichever frame learned what it takes back.
  if (msg.type === MSG.UNDO_TAB) {
    const tabId = sender.tab?.id;
    if (tabId != null) chrome.tabs.sendMessage(tabId, { type: MSG.UNDO_LEARN, token: msg.token }).catch(() => {});
    return false;
  }
  if (msg.type === MSG.OPEN_URLS) {
    // Answered at once, so the page's Undo works while the tabs are still opening.
    const since = Date.now();
    void openUrls(msg.urls, since).catch((e) => console.warn(LOG, 'could not open postings', e));
    sendResponse({ ok: true, since });
    return false;
  }
  if (msg.type === MSG.UNDO_OPEN) {
    undoOpen(msg.urls, msg.since)
      .then((closed) => sendResponse({ ok: true, closed }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === MSG.QUEUE_TAB) {
    // The sender's own tab, never one named in the message: a page may only ask
    // about itself.
    queueTab(sender.tab?.id).then(sendResponse).catch(() => sendResponse({ inQueue: false }));
    return true;
  }
  if (msg.type === MSG.SESSION_START) {
    // The tab Start was pressed in says which tab group the queue opens in.
    startSession(msg.batchSize, msg.batch, sender.tab?.groupId).then(sendResponse).catch((e) => sendResponse({ error: String(e) }));
    return true;
  }
  if (msg.type === MSG.SESSION_STOP) {
    stopSession().then(sendResponse).catch((e) => sendResponse({ error: String(e) }));
    return true;
  }
  if (msg.type === MSG.SESSION_STATE) {
    sessionState().then(sendResponse).catch((e) => sendResponse({ error: String(e) }));
    return true;
  }
  if (msg.type === MSG.SESSION_SKIP) {
    skipUrl(msg.url, sender.tab?.id).then(sendResponse).catch((e) => sendResponse({ error: String(e) }));
    return true;
  }
  // The Sync tab renders these straight into its status line, so they are the
  // message and not `String(e)` — which prefixes a literal "Error: " that the
  // wording next to it (all of it written as a sentence to the user) does not.
  if (msg.type === MSG.SYNC_STATE) {
    syncState().then(sendResponse).catch((e) => sendResponse({ error: (e as Error).message }));
    return true;
  }
  if (msg.type === MSG.SYNC_CONNECT) {
    connectAccount().then(sendResponse).catch((e) => sendResponse({ error: (e as Error).message }));
    return true;
  }
  if (msg.type === MSG.SYNC_DISCONNECT) {
    disconnectAccount().then(sendResponse).catch((e) => sendResponse({ error: (e as Error).message }));
    return true;
  }
  if (msg.type === MSG.SYNC_SET_CLIENT) {
    setSyncClient({ clientId: msg.clientId, clientSecret: msg.clientSecret })
      .then(sendResponse)
      .catch((e) => sendResponse({ error: (e as Error).message }));
    return true;
  }
  if (msg.type === MSG.SYNC_NOW) {
    syncNow(msg.combineAnyway).then(sendResponse).catch((e) => sendResponse({ error: (e as Error).message }));
    return true;
  }
  // Options opened. Answered at once — the page learns the outcome the way it
  // learns every sync's, from `syncStatus` changing in storage.
  if (msg.type === MSG.SYNC_AUTO) {
    void syncIfReady('open').catch((e) => console.warn(LOG, 'sync on open failed', e));
    sendResponse({ ok: true });
    return false;
  }
  if (msg.type === MSG.OPEN_OPTIONS) {
    // Every deep link is a hash on the options URL; `openOptionsPage` cannot
    // carry one, so anything targeted has to go through `tabs.create`.
    const parts: string[] = [];
    if (msg.hash) parts.push(msg.hash);
    // `at`/`focus` are additions to whichever tab was named, so they follow it.
    if (msg.at) parts.push(`at=${encodeURIComponent(msg.at)}`);
    if (msg.focus) parts.push(`focus=${encodeURIComponent(msg.focus)}`);
    const url = parts.length
      ? `${chrome.runtime.getURL('src/options/options.html')}#${parts.join('&')}`
      : undefined;
    if (url) chrome.tabs.create({ url });
    else chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return false;
  }
  return false;
});

/**
 * A closed job tab frees its slot and finishes its posting. The user submits on the site by hand, so closing the tab is the one
 * thing the extension ever hears that means "done with this one".
 */
chrome.tabs.onRemoved.addListener((tabId) => {
  void onTabClosed(tabId).catch((e) => console.warn(LOG, 'session top-up failed', e));
});

/**
 * The queue's tabs moved into a tab group, or out of one: the next posting opens where
 * they are. This fires for every change to every tab, so anything else returns at once.
 */
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.groupId == null) return;
  void onTabGrouped(tabId, change.groupId).catch((e) => console.warn(LOG, 'could not follow the tab group', e));
});

/**
 * A tab opened from a queue tab belongs to the same posting — the employer's form
 * behind "Apply on company website". It carries the chip and fills like its parent,
 * but takes no slot and finishes nothing when it closes.
 */
chrome.tabs.onCreated.addListener((tab) => {
  if (tab.id == null || tab.openerTabId == null) return;
  void adoptChildTab(tab.id, tab.openerTabId).catch((e) => console.warn(LOG, 'could not adopt tab', e));
});
