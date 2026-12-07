/**
 * Shadow-DOM review card: the report — one row per question on the page, what it
 * asked, and what became of it. Read-only: there is nothing to teach any more, the
 * extension learns from what the user types (`learning.ts`), and a row's tag says
 * when it did.
 *
 * The card never sends anything. The one thing left after the fill is the user's
 * own press of the site's Submit button, so the footer is "Fill again". Its header
 * carries the extension's on/off switch, the same one the popup has.
 *
 * On a tab the queue opened, the card is the queue's too — one object, not two in
 * opposite corners. Folded, the pill carries the queue's count beside what was
 * filled, and Next → as its second half; open, a queue block above the footer says
 * where the batch stands and holds Next → and Stop queue. Stop is never on the pill:
 * it closes every queue tab, and is pressed once a session at most.
 *
 * Closing collapses to a pill instead of destroying the card: the report is the
 * only record of what was filled, and while the extension is on the pill is how
 * the user can tell (`showActivePill`).
 */

import type { FieldMatch, LearnNote, MatchConfidence } from '../../shared/types';
import type { QueueProgress } from '../../shared/queue';
import { STATUS_LABELS, matchStatus } from '../../shared/fieldStatus';
import {
  ACTION_LABELS, QUEUE_CONTROL_ARIA, STATUS_TEXT, SWITCH_ARIA, learnText, pillAria, pillQueueText, pillText,
  queueCountText, queueLeftText, queueStateText, refusedUploadText,
} from '../../shared/labels';
import { flowBanner } from '../../shared/flowState';
import { fingerprint } from '../../shared/questionText';
import { CONCEPT_HELP } from '../../shared/help';
import { helpButton, helpPanel, trailHelp } from '../../ui/help';
import { summaryLine } from '../../ui/summaryLine';
import { Sheet, type SheetCallbacks, type SheetData } from '../sheet';
import modalCss from './modal.css?inline';

export interface ModalCallbacks extends SheetCallbacks {
  /** Fill again — every empty, untouched input; never over an answer already there. */
  onRerun(): void;
  /** Next →: mark this posting done, and move the queue on to the next one. */
  onNext(): void;
  /** The header switch — the same act as the popup's: on or off on this browser. */
  onToggle(on: boolean): void;
  onClose(): void;
  /** Take back what was just learned, and leave that question to the user. */
  onUndo?(): void;
  /** Stop the queue: its tabs close, this one included; their postings stay waiting. */
  onStopQueue?(): void;
}

export interface ModalData extends SheetData {
  siteName: string;
  /** The report, in its settled order. Rows never move; see `fillEngine.ts`. */
  matches: FieldMatch[];
  /** The job database already has this URL down as done. */
  alreadyDone?: boolean;
  doneAt?: number;
  /** The profile has nothing to fill with at all. */
  profileEmpty?: boolean;
  /** Filling and learning are on for this browser — the header switch's state. */
  on: boolean;
  /**
   * Said for a moment on the pill instead of the counts. `learn` names what was just
   * learned from an answer ("Remembered · Notice period"); with `undo`, an Undo is
   * offered beside it.
   */
  flash?: { learn?: LearnNote; paused?: boolean; undo?: boolean };
  /** The queue — present only on a tab the queue opened (or one opened from it). */
  queue?: QueueLine;
}

/** What the card says about the queue: whether it runs, its batch, and how far through it is. */
export interface QueueLine {
  active: boolean;
  /** The batch's short name ("Dec 5"). */
  batchName?: string;
  progress: QueueProgress;
}

/**
 * The `.chip` tint each outcome wears in the report. A question it does not know is
 * plain, not red: it is the ordinary state of most questions the first time they
 * are seen, and a page of red tags would read as a page of failures.
 */
const TAG_TONE: Record<MatchConfidence, string> = { high: 'ok', low: 'warn', none: '' };

export class FillerModal extends Sheet<ModalData> {
  private cb: ModalCallbacks;
  /** The open `?` on the banner. */
  private helpOpen = false;

  constructor(cb: ModalCallbacks) {
    super('review', 'chromium-filler-modal-host', modalCss, cb);
    this.cb = cb;
  }

  render(data: ModalData): void {
    this.data = data;
    this.paint();
  }

  protected repaint(): void {
    if (this.data) this.render(this.data);
  }

  protected buildCard(): HTMLElement {
    const data = this.data!;
    const card = el('div', 'cf-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', `${data.siteName} — fill report`);
    card.append(this.header(data, card));
    card.append(this.fieldsBody(data));
    if (data.queue) card.append(this.queueBlock(data, data.queue));
    card.append(this.footer(data));
    return card;
  }

  protected buildPill(): HTMLElement {
    return this.pill(this.data!);
  }

  /* ---------------- Chrome ---------------- */

  private header(data: ModalData, card: HTMLElement): HTMLElement {
    const header = el('div', 'cf-header');
    header.append(el('div', 'cf-grip'));

    const site = el('span', 'cf-site');
    site.textContent = data.siteName;

    const close = el('button', 'cf-close');
    close.textContent = '×';
    close.setAttribute('aria-label', 'Minimize');
    close.onclick = () => this.cb.onClose();

    header.append(site);
    if (data.alreadyDone) {
      const chip = el('span', 'chip ok cf-sent-chip');
      chip.textContent = 'Done';
      header.append(chip);
    }
    // The report's worst status, so a question still waiting for the user shows
    // on the header even with the rows scrolled away. An empty report has none.
    if (data.matches.some((m) => !m.ignored)) {
      const worst = worstStatus(data.matches);
      const dot = el('span', `cf-dot cf-header-dot ${worst}`);
      dot.setAttribute('role', 'img');
      dot.setAttribute('aria-label', STATUS_LABELS[worst]);
      header.append(dot);
    }
    header.append(this.onSwitch(data), close);
    this.makeDraggable(card, header);
    return header;
  }

  /**
   * The extension's on/off switch — what the user reaches for when the pill says it
   * is on and they are not applying for anything. The same act as the popup's:
   * every tab on this browser stands down, this one included.
   */
  private onSwitch(data: ModalData): HTMLElement {
    const wrap = el('label', 'switch cf-switch');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'switch-input';
    input.checked = data.on;
    input.setAttribute('aria-label', SWITCH_ARIA);
    input.dataset.k = 'switch:on';
    input.onchange = () => this.cb.onToggle(input.checked);
    const track = el('span', 'switch-track');
    track.setAttribute('aria-hidden', 'true');
    track.append(el('i'));
    wrap.append(input, track);
    return wrap;
  }

  /**
   * Fill again — this page's one action, on a queue tab too: moving on from the
   * posting is the queue's, in the block above.
   */
  private footer(data: ModalData): HTMLElement {
    const footer = el('div', 'cf-footer');
    if (data.flash?.learn && data.flash.undo) footer.append(this.learnNote(data.flash.learn));
    const banner = this.flowBanner(data);
    if (banner.classList.contains('quiet')) footer.append(banner);

    const actions = el('div', 'cf-footer-actions');
    const fill = btn(ACTION_LABELS.fillAgain, () => this.cb.onRerun());
    fill.classList.add('cf-fill-again');
    actions.append(fill);
    footer.append(actions);
    return footer;
  }

  /** "Remembered · Notice period — Undo", in the open card: the pill's flash, for a card that hides it. */
  private learnNote(learn: LearnNote): HTMLElement {
    const note = el('div', 'cf-saved-note');
    note.setAttribute('aria-live', 'polite');
    const text = el('span');
    text.textContent = learnText(learn);
    note.append(text, this.undoButton());
    return note;
  }

  private undoButton(): HTMLButtonElement {
    const undo = btn(ACTION_LABELS.undo, () => this.cb.onUndo?.());
    undo.classList.add('btn-ghost', 'cf-undo');
    return undo;
  }

  /* ---------------- The flow banner ---------------- */

  private flowBanner(data: ModalData): HTMLElement {
    const counts = statCounts(data.matches);
    const flow = flowBanner({
      alreadyDone: data.alreadyDone,
      doneAt: data.doneAt,
      profileEmpty: data.profileEmpty,
      total: data.matches.filter((m) => !m.ignored).length,
      filled: counts.high,
      fresh: counts.none,
      siteName: data.siteName,
    });

    const box = el('div', `cf-flow ${flow.tone}`);
    const head = el('div', 'cf-flow-head');
    if (flow.tone === 'ok' || flow.tone === 'warn') {
      const dot = el('span', `cf-dot ${flow.tone}`);
      dot.setAttribute('role', 'img');
      dot.setAttribute('aria-label', flow.tone === 'ok' ? 'done' : 'attention');
      head.append(dot);
    }
    const titleLine = el('div', 'cf-flow-titleline');
    const title = el('b', 'cf-flow-title');
    title.textContent = flow.title;
    titleLine.append(title);
    const detail = el('span', 'cf-flow-detail');
    detail.textContent = flow.detail;
    head.append(titleLine, detail);
    if (flow.help) {
      trailHelp(title, helpButton(flow.title, this.helpOpen, (open) => { this.helpOpen = open; this.repaint(); }));
    }
    box.append(head);
    if (flow.help && this.helpOpen) box.append(helpPanel(CONCEPT_HELP[flow.help]));
    return box;
  }

  /* ---------------- The report ---------------- */

  /** Every question on the page, and what became of it. */
  private fieldsBody(data: ModalData): HTMLElement {
    const body = el('div', 'cf-body');
    const banner = this.flowBanner(data);
    if (!banner.classList.contains('quiet')) body.append(banner);

    const counts = statCounts(data.matches);
    body.append(summaryLine((['high', 'low', 'none'] as const).map((status) => ({
      dot: status,
      count: counts[status],
      word: STATUS_TEXT[status].word,
      aria: STATUS_LABELS[status],
    }))));

    if (!data.matches.length) return body;

    const report = el('div', 'cf-report');
    let laterShown = false;
    for (const m of data.matches) {
      if (m.later && !laterShown) {
        laterShown = true;
        const divider = el('div', 'cf-later');
        divider.textContent = 'Appeared later';
        report.append(divider);
      }
      report.append(this.row(m));
    }
    body.append(report);
    return body;
  }

  /**
   * The folded card — and, while the extension is on, the mark on every page that
   * says so. With nothing in the report it carries a live mark instead of a status
   * dot ("On · learning"); what was just learned is named on it for a moment.
   *
   * On a queue tab it is the queue's mark too: the count beside what was filled
   * ("5 filled · 2 new  ● Queue 9/60"), and Next → as its last half. Halves, never
   * a button in a button: the main half opens the card, Undo (while a learning is
   * named) and Next sit beside it, and the pair wears the pill's look as one object.
   */
  private pill(data: ModalData): HTMLElement {
    const counts = statCounts(data.matches);
    const rows = data.matches.filter((m) => !m.ignored).length;
    const off = !data.on;
    const live = !rows && !data.alreadyDone;
    const mark = live || data.flash
      ? el('span', `cf-live${data.flash?.paused || (off && !data.flash?.learn) ? ' off' : ''}`)
      : el('span', `cf-dot ${data.alreadyDone ? 'ok' : worstStatus(data.matches)}`);
    mark.setAttribute('aria-hidden', 'true');
    const label = el('span', 'cf-pill-text');
    label.setAttribute('aria-live', 'polite');
    label.textContent = pillText({
      filled: counts.high,
      fresh: counts.none,
      rows,
      alreadyDone: data.alreadyDone,
      learn: data.flash?.learn,
      paused: data.flash?.paused,
      off,
    });
    const q = data.queue;
    const main = el('button', 'cf-pill');
    main.setAttribute('aria-label', pillAria({
      off,
      queue: q && { active: q.active, done: q.progress.done, total: q.progress.total, batchName: q.batchName },
    }));
    main.append(mark, label);
    // A moment's news has the pill to itself: the count comes back with the counts.
    if (q && !data.flash) main.append(pillQueue(q));
    main.onclick = () => this.restore();

    const halves: HTMLElement[] = [];
    if (data.flash?.undo) halves.push(this.undoButton());
    if (q) halves.push(this.nextButton(data, 'pill'));
    if (!halves.length) return main;
    main.className = 'cf-pill-main';
    const pair = el('div', `cf-pill cf-pill-pair${q ? ' cf-has-next' : ''}`);
    pair.append(main, ...halves);
    return pair;
  }

  /**
   * The queue, above the footer: its state beside its dot and the batch's count
   * ("Queue running · Dec 5   9/60 done"), the bar, what is left ("2 open · 49
   * waiting"), then Next → and — while it runs — Stop queue, in halves. The popup's
   * queue block, drawn the same (`.cf-queue-block` in primitives.css). Shown on a
   * queue tab only.
   */
  private queueBlock(data: ModalData, q: QueueLine): HTMLElement {
    const block = el('div', 'cf-queue-block');
    const head = el('div', 'cf-queue-head');
    const dot = el('span', `cf-queue-dot${q.active ? '' : ' idle'}`);
    dot.setAttribute('aria-hidden', 'true');
    const state = el('b', 'cf-queue-state');
    state.textContent = queueStateText(q, q.batchName);
    const count = el('span', 'cf-queue-count');
    count.textContent = queueCountText(q.progress.done, q.progress.total);
    head.append(dot, state, count);

    const bar = el('div', `cf-bar${q.progress.total > 0 && q.progress.ratio >= 1 ? ' full' : ''}`);
    const fill = el('i');
    fill.style.width = `${Math.round(q.progress.ratio * 100)}%`;
    bar.append(fill);

    const left = el('div', 'cf-queue-left');
    left.textContent = queueLeftText(q.progress.inFlight, q.progress.queued);

    const actions = el('div', 'cf-queue-actions');
    actions.append(this.nextButton(data, 'block'));
    if (q.active) actions.append(stopButton(() => this.cb.onStopQueue?.()));
    block.append(head, bar, left, actions);
    return block;
  }

  /**
   * Next →, on the pill or in the queue block. On a posting already done there is
   * nothing left for it to finish: retired, never removed, so the press can still
   * say why — in the card, where the banner's reason is; from the pill, by opening it.
   */
  private nextButton(data: ModalData, where: 'pill' | 'block'): HTMLButtonElement {
    const next = btn(ACTION_LABELS.next, () => this.cb.onNext());
    next.type = 'button';
    next.dataset.k = 'queue:next';
    next.setAttribute('aria-label', QUEUE_CONTROL_ARIA.next);
    if (where === 'pill') next.classList.add('btn-ghost', 'cf-next');
    if (data.alreadyDone) {
      next.setAttribute('aria-disabled', 'true');
      next.setAttribute('aria-label', 'Next — this posting is already done, press to find out why');
      next.onclick = where === 'pill'
        ? () => { this.helpOpen = true; this.restore(); }
        : () => { this.helpOpen = !this.helpOpen; this.repaint(); };
    }
    return next;
  }

  /* ---------------- Rows ---------------- */

  private row(m: FieldMatch): HTMLElement {
    const status = matchStatus(m);
    const row = el('div', `cf-row${m.ignored ? ' cf-ignored' : ''}`);
    row.dataset.row = m.id;
    const dot = el('span', `cf-dot ${status}`);
    dot.setAttribute('role', 'img');
    dot.setAttribute('aria-label', m.ignored ? 'ignored' : STATUS_LABELS[status]);
    row.append(dot);

    const field = el('div', 'cf-field');
    const name = el('b');
    name.textContent = m.question || `Unlabelled ${KIND_NAMES[m.kind] ?? 'field'}`;
    const detail = el('small');
    detail.textContent = rowDetail(m);
    detail.title = detail.textContent;
    field.append(name, detail);
    row.append(field);

    const tag = el('span', `chip cf-tag ${m.ignored ? '' : TAG_TONE[status]}`.trimEnd());
    tag.textContent = rowTag(m, status);
    row.append(tag);
    return row;
  }
}

/** The row's tag: what the user's typing made of it, else its status word. */
function rowTag(m: FieldMatch, status: MatchConfidence): string {
  if (m.ignored) return ACTION_LABELS.ignored;
  if (m.learned || m.saved) return ACTION_LABELS.learned;
  if (m.answered && !m.filled) return ACTION_LABELS.answered;
  return STATUS_TEXT[status].word;
}

const KIND_NAMES: Partial<Record<FieldMatch['kind'], string>> = {
  text: 'text box', email: 'email box', tel: 'phone box', url: 'link box', number: 'number box',
  date: 'date', textarea: 'text area', select: 'drop-down', radio: 'choice', checkbox: 'checkbox',
  file: 'upload', editable: 'text box',
};

/**
 * The row's second line: what it was taken for, and what went in. The field's name
 * is left off when the question already says it — "Email / Email · ada@…" is the
 * same word twice — and kept whenever the two differ, because then the name *is*
 * the news: "Where are you based? / City · London".
 */
function rowDetail(m: FieldMatch): string {
  if (m.ignored) return 'Not filled from now on';
  if (m.saved && m.field) return `${m.fieldLabel ?? m.field} · saved to your details`;
  if (m.answered && !m.filled) {
    if (!m.field) return 'Your answer';
    const label = m.fieldLabel ?? m.field;
    // A remembered answer is named after its question: "Notice period / Notice period
    // · remembered…" would say it twice.
    if (m.learned) {
      return fingerprint(m.question) === fingerprint(label) ? 'Remembered from your answer' : `${label} · remembered from your answer`;
    }
    return `${label} · your answer`;
  }
  if (!m.field) return m.required ? 'Not recognised yet · required' : 'Not recognised yet';
  const label = m.fieldLabel ?? m.field;
  if (m.attachedOnce && m.shownOnForm) {
    // The site had it before us: name the file, so the user can find it on the page.
    const what = `${m.valueToFill ?? 'The file'} is already on this page`;
    return fingerprint(m.question) === fingerprint(label) ? what : `${label} · ${what}`;
  }
  if (m.refused && !m.filled) {
    const what = refusedUploadText(m.refused, m.valueToFill);
    return fingerprint(m.question) === fingerprint(label) ? what.charAt(0).toUpperCase() + what.slice(1) : `${label} · ${what}`;
  }
  if (m.attachedOnce) {
    return fingerprint(m.question) === fingerprint(label)
      ? 'Already attached once on this page'
      : `${label} · already attached once on this page`;
  }
  if (fingerprint(m.question) === fingerprint(label)) {
    if (m.kind === 'file') return m.filled ? (m.valueToFill ?? 'Attached') : m.valueToFill ? 'Not attached yet' : 'Nothing stored to attach';
    if (m.kept) return 'Kept the answer already there';
    if (!m.valueToFill) return 'Nothing in your profile for this';
    if (m.filled) return m.valueToFill;
    if (m.confidence === 'low') return `${m.valueToFill}?`;
    return `Would not take “${m.valueToFill}”`;
  }
  const name = label;
  if (m.kind === 'file') {
    if (m.filled) return `${name} · ${m.valueToFill ?? 'attached'}`;
    return m.valueToFill ? `${name}?` : `${name} · nothing stored to attach`;
  }
  if (m.kept) return `${name} · kept the answer already there`;
  if (!m.valueToFill) return `${name} · nothing in your profile for this`;
  if (m.filled) return `${name} · ${m.valueToFill}`;
  if (m.confidence === 'low') return `${name}? · ${m.valueToFill}`;
  return `${name} · would not take “${m.valueToFill}”`;
}

/**
 * The report in three buckets, keyed by the same `matchStatus` the dots use, so
 * the summary, the tiles and the rows never count a row into different columns.
 * Ignored rows are in none of them: they asked nothing of anyone.
 */
function statCounts(matches: FieldMatch[]): Record<MatchConfidence, number> {
  const counts: Record<MatchConfidence, number> = { high: 0, low: 0, none: 0 };
  for (const m of matches) if (!m.ignored) counts[matchStatus(m)] += 1;
  return counts;
}

/** The worst outcome in the report — what the header dot advertises. */
function worstStatus(matches: FieldMatch[]): MatchConfidence {
  const statuses = matches.filter((m) => !m.ignored).map(matchStatus);
  if (statuses.includes('none')) return 'none';
  return statuses.includes('low') ? 'low' : 'high';
}

function el(tag: string, className = ''): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

/** The queue block's Stop queue: an outlined secondary button, never the primary. */
function stopButton(onClick: () => void): HTMLButtonElement {
  const b = btn(ACTION_LABELS.stopQueue, onClick);
  b.type = 'button';
  b.dataset.k = 'queue:stop';
  b.setAttribute('aria-label', QUEUE_CONTROL_ARIA.stop);
  return b;
}

/** The pill's queue part: its dot and its count, "● Queue 9/60". */
function pillQueue(q: QueueLine): HTMLElement {
  const part = el('span', 'cf-pill-queue');
  const dot = el('span', `cf-queue-dot${q.active ? '' : ' idle'}`);
  dot.setAttribute('aria-hidden', 'true');
  part.append(dot, pillQueueText(q.progress.done, q.progress.total));
  return part;
}

function btn(text: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'cf-btn';
  b.textContent = text;
  b.onclick = onClick;
  return b;
}
