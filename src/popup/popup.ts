/**
 * Popup: whether the extension is on, what it did on this page, a Fill button
 * that works on any page, and where you are in a running queue session.
 */

import { MSG, type SessionState, type StatusResponse, type SyncState } from '../shared/messages';
import { syncBadge } from '../shared/syncBadge';
import { ACTION_LABELS, QUEUE_CONTROL_ARIA } from '../shared/labels';
import { BUILD_ID, BUILD_LABEL } from '../shared/buildId';
import { getProfile, getSettings, setFillingOn } from '../shared/storage';
import { getCv } from '../shared/cvStore';

const badge = document.getElementById('site-status')!;
const detail = document.getElementById('detail')!;
const primary = document.getElementById('primary') as HTMLButtonElement;
const onSwitch = document.getElementById('on') as HTMLInputElement;
const resetBtn = document.getElementById('reset') as HTMLButtonElement;
const openOptions = document.getElementById('open-options') as HTMLAnchorElement;
const openQueue = document.getElementById('open-queue') as HTMLAnchorElement;
const sessionBox = document.getElementById('session')!;
const sessionDot = document.getElementById('session-dot')!;
const sessionState = document.getElementById('session-state')!;
const sessionCount = document.getElementById('session-count')!;
const sessionDetail = document.getElementById('session-detail')!;
const sessionBar = document.getElementById('session-bar')!;
const sessionSkip = document.getElementById('session-skip') as HTMLButtonElement;
const sessionStop = document.getElementById('session-stop') as HTMLButtonElement;
const nudge = document.getElementById('nudge') as HTMLAnchorElement;

// The same control the review modal's footer draws during a session, so it takes
// the same words from labels.ts. Written into popup.html it had already drifted
// — "Skip & next" here against "Skip → next" there, for one action.
sessionSkip.textContent = ACTION_LABELS.skipNext;

let tabId: number | undefined;
let tabUrl: string | undefined;
let status: StatusResponse | undefined;
let session: SessionState | undefined;
/** Filling and learning are on for this browser. */
let on = true;

async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

/**
 * A message to the page. Every frame runs the content script, and only the top one
 * answers; questions about the page (`STATUS`, `SHOW_REPORT`) go to it alone, while
 * `RUN` and `RESET` reach every frame, so an embedded form is filled and reset too.
 */
const TOP_ONLY = new Set<string>([MSG.STATUS, MSG.SHOW_REPORT]);

function send<T = unknown>(type: string, extra: Record<string, unknown> = {}): Promise<T | undefined> {
  return new Promise((resolve) => {
    if (tabId == null) return resolve(undefined);
    const done = (resp: unknown) => {
      if (chrome.runtime.lastError) return resolve(undefined);
      resolve(resp as T);
    };
    if (TOP_ONLY.has(type)) chrome.tabs.sendMessage(tabId, { type, ...extra }, { frameId: 0 }, done);
    else chrome.tabs.sendMessage(tabId, { type, ...extra }, done);
  });
}

function sendBg<T = unknown>(type: string, extra: Record<string, unknown> = {}): Promise<T | undefined> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type, ...extra }, (resp) => {
      if (chrome.runtime.lastError) return resolve(undefined);
      resolve(resp as T);
    });
  });
}

function renderNoContentScript(): void {
  badge.textContent = 'n/a';
  badge.className = 'chip';
  detail.textContent = 'This page can’t be filled (e.g. a browser page). Open a job posting.';
  primary.disabled = true;
}

function render(): void {
  renderSession();
  if (!status) return renderNoContentScript();
  const { filledCount, fresh, hasRun, inQueue } = status;
  badge.textContent = !on ? 'paused' : inQueue ? 'queue' : hasRun && filledCount ? 'filled' : 'ready';
  badge.className = !on ? 'chip' : inQueue ? 'chip accent' : hasRun && filledCount ? 'chip ok' : 'chip';
  if (!on && !(hasRun && filledCount)) {
    detail.textContent = 'Paused on this browser — nothing is filled or learned. Fill still fills this page, once.';
  } else if (!hasRun) {
    detail.textContent = 'Nothing filled on this page yet.';
  } else if (filledCount || fresh) {
    const extra = fresh ? ` · ${fresh} new` : '';
    detail.textContent = `${filledCount} filled${extra} on this page. Submit on the site when you are ready.`;
  } else {
    detail.textContent = 'No fields for the extension on this page.';
  }
  primary.disabled = false;
  // With the card folded, bringing it back is the useful press; "Fill" also
  // brings it back, but after sweeping the page again.
  primary.textContent = status.modalMinimized ? 'Show report' : 'Fill';
  resetBtn.hidden = !(hasRun && filledCount > 0);
}

function renderSession(): void {
  const p = session?.progress;
  const active = !!session?.active;
  // Stopped with a queue tab still open: the card stays, with Resume.
  const stopped = !active && !!session?.stopped;
  sessionBox.hidden = !(active || stopped);

  if (!(active || stopped) || !p) return;
  // The state in words beside its dot, this queue's count on the same line
  // (`queueProgress` counts what was finished since the session started, not
  // yesterday's queue), the bar, and what is left: the tabs on it now and the
  // postings still to come.
  sessionDot.classList.toggle('stopped', stopped);
  sessionState.textContent = stopped ? 'Queue stopped' : 'Queue running';
  sessionCount.textContent = `${p.done}/${p.total} done`;
  sessionBar.style.width = `${Math.round(p.ratio * 100)}%`;
  sessionDetail.textContent = `${p.inFlight} open · ${p.queued} waiting`;
  // Only offer Skip on a page that is one of the session's postings — the
  // background answers that from the tab, and the content script passes it on.
  sessionSkip.disabled = !status?.inQueue;
  // The queue's own control, on any tab: Stop while it runs, Resume once stopped.
  const kind = stopped ? 'resume' : 'stop';
  sessionStop.textContent = ACTION_LABELS[stopped ? 'resumeQueue' : 'stopQueue'];
  sessionStop.setAttribute('aria-label', QUEUE_CONTROL_ARIA[kind]);
  sessionStop.dataset.k = `queue:${kind}`;
}

/**
 * Page status first, session second: the popup must paint as soon as the content
 * script answers, rather than waiting on a background worker that may be asleep
 * (or, on a page with no session, has nothing interesting to say).
 */
async function refresh(): Promise<void> {
  status = await send<StatusResponse>(MSG.STATUS);
  render();
  session = await sendBg<SessionState>(MSG.SESSION_STATE);
  render();
}

/**
 * The first thing still missing, named. A brand-new install has no profile and
 * no CV, so there is nothing to fill any page with — and the work to do is in the
 * options page, not on this page.
 */
async function renderNudge(): Promise<void> {
  const [profile, cv] = await Promise.all([getProfile(), getCv()]);
  const missing = Object.values(profile.values).some((v) => v?.trim())
    ? (cv ? undefined : 'Upload your CV →')
    : 'Add your details first →';

  nudge.hidden = !missing;
  if (missing) nudge.textContent = missing;
}

primary.addEventListener('click', async () => {
  if (!status) return;
  primary.disabled = true;
  if (status.modalMinimized) {
    await send(MSG.SHOW_REPORT);
    window.close();
    return;
  }
  // Filling moves the work to the page, where the card reports it in full.
  await send(MSG.RUN);
  window.close();
});

resetBtn.addEventListener('click', async () => {
  // Reset leaves the popup open on Fill: the press that follows is the point of
  // having pressed this one.
  resetBtn.disabled = true;
  await send(MSG.RESET);
  status = await send<StatusResponse>(MSG.STATUS);
  resetBtn.disabled = false;
  render();
});

sessionSkip.addEventListener('click', async () => {
  if (!tabUrl || !status?.inQueue) return;
  sessionSkip.disabled = true;
  await sendBg(MSG.SESSION_SKIP, { url: tabUrl });
  window.close();
});

// Stop or Resume the queue. The popup stays open on the answer — the card then
// says "Queue stopped" with Resume, which is the way back from a stray press.
sessionStop.addEventListener('click', async () => {
  const resume = sessionStop.dataset.k === 'queue:resume';
  sessionStop.disabled = true;
  await sendBg(resume ? MSG.SESSION_RESUME : MSG.SESSION_STOP);
  session = await sendBg<SessionState>(MSG.SESSION_STATE);
  sessionStop.disabled = false;
  render();
});

// The same act as the card's switch: every tab on this browser hears the
// settings change and stands down (or comes back). The popup stays open to say so.
onSwitch.addEventListener('change', async () => {
  on = onSwitch.checked;
  render();
  await setFillingOn(on);
  status = await send<StatusResponse>(MSG.STATUS);
  render();
});

// The queue *is* the links, so this lands on the box you paste them into rather
// than on the tab that happens to contain it. Opening the options page on its
// default tab was indistinguishable from pressing Options beside it.
openQueue.addEventListener('click', (e) => {
  e.preventDefault();
  chrome.runtime.sendMessage({
    type: MSG.OPEN_OPTIONS, hash: 'queue', at: 'import-section', focus: '#urls-paste',
  });
  window.close();
});

openOptions.addEventListener('click', (e) => {
  e.preventDefault();
  chrome.runtime.sendMessage({ type: MSG.OPEN_OPTIONS });
  window.close();
});

nudge.addEventListener('click', (e) => {
  e.preventDefault();
  chrome.runtime.sendMessage({ type: MSG.OPEN_OPTIONS, hash: 'profile' });
  window.close();
});

{
  const span = (cls: string, text: string): HTMLSpanElement => {
    const s = document.createElement('span');
    s.className = cls;
    s.textContent = text;
    return s;
  };
  const hash = BUILD_ID.slice(BUILD_LABEL.length).replace(/^ · /, '');
  const parts = [
    span('build-version', `v${chrome.runtime.getManifest().version}`),
    ...(hash ? [span('build-hash', hash)] : []),
    span('build-label', BUILD_LABEL),
  ];
  document.getElementById('build')!.replaceChildren(
    ...parts.flatMap((p, i) => (i ? [span('build-sep', '·'), p] : [p])),
  );
}

/** The footer's sync line: in step with the other browser, and since when. */
async function renderSyncLine(): Promise<void> {
  const line = document.getElementById('sync-line') as HTMLAnchorElement;
  const [state, settings] = await Promise.all([sendBg<SyncState>(MSG.SYNC_STATE), getSettings()]);
  const shown = state && !('error' in state) ? syncBadge({ ...state, enabled: settings.syncEnabled }) : null;
  line.hidden = !shown;
  if (!shown) return;
  line.querySelector('.cf-dot')!.className = `cf-dot ${shown.tone}`;
  line.querySelector('.sync-line-text')!.textContent = shown.text;
  line.setAttribute('aria-label', `${shown.text} — open the Sync tab`);
}

document.getElementById('sync-line')!.addEventListener('click', (e) => {
  e.preventDefault();
  chrome.runtime.sendMessage({ type: MSG.OPEN_OPTIONS, hash: 'sync' });
  window.close();
});

(async () => {
  void renderSyncLine();
  // Storage only, so it neither waits for the content script nor for a service
  // worker that may be asleep — and "add your details first" is exactly what a
  // brand-new install needs before either of those has anything to say.
  void renderNudge();
  on = (await getSettings()).fillAutomatically;
  onSwitch.checked = on;

  const tab = await activeTab();
  tabId = tab?.id;
  tabUrl = tab?.url;
  await refresh();
})();
