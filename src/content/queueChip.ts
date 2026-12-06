/**
 * The small "Queue · 4/12" mark on a tab the queue opened — and the queue's Stop.
 *
 * The engine runs on every site, so a posting the queue opened and a page the user
 * opened themselves look exactly alike — the same card, the same fills. This is the
 * one thing that says "this tab is part of the queue", and how far through it the
 * user is. It sits in the opposite corner from the card's pill and is a pair, like
 * the pill and its Undo: the left half opens the card, the right half stops the
 * queue — which closes this tab too, its posting still waiting. It is a shadow
 * root of its own so the page's styles cannot reach it and the engine never
 * mistakes it for an input (`QUEUE_CHIP_HOST_ID` is in `extensionUi`'s
 * own-selector list).
 */

import type { QueueTabState } from '../shared/messages';
import { ACTION_LABELS, QUEUE_CONTROL_ARIA, queueChipText } from '../shared/labels';
import { BASE_CSS } from '../ui/shadowCss';
import { QUEUE_CHIP_HOST_ID } from './extensionUi';
import chipCss from './queueChip.css?inline';

export interface QueueChipCallbacks {
  /** Open the review card. */
  onOpen(): void;
  /** Stop the queue: its tabs close, and their postings stay waiting. */
  onStop(): void;
}

export class QueueChip {
  private host: HTMLElement;
  private pair: HTMLDivElement;
  private button: HTMLButtonElement;
  private control: HTMLButtonElement;

  constructor(private cb: QueueChipCallbacks) {
    this.host = document.createElement('div');
    this.host.id = QUEUE_CHIP_HOST_ID;
    this.host.style.setProperty('all', 'initial');
    const shadow = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `${BASE_CSS}\n${chipCss}`;
    this.pair = document.createElement('div');
    this.pair.className = 'cf-qchip-pair';
    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.className = 'cf-qchip';
    this.button.onclick = () => this.cb.onOpen();
    this.control = document.createElement('button');
    this.control.type = 'button';
    this.control.className = 'cf-qchip-ctl';
    this.pair.append(this.button);
    shadow.append(style, this.pair);
    document.documentElement.appendChild(this.host);
  }

  render(state: QueueTabState): void {
    const done = state.progress?.done ?? 0;
    const total = state.progress?.total ?? 0;
    const text = queueChipText(done, total, state.batchName);
    this.button.replaceChildren();
    const dot = document.createElement('span');
    dot.className = 'cf-queue-dot';
    dot.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = text;
    this.button.append(dot, label);
    this.button.setAttribute('aria-label', `${text} — this tab was opened by your queue. Open the review.`);

    // Stop while it runs; nothing once the queue is over.
    if (!state.active) {
      this.control.remove();
      return;
    }
    this.control.textContent = ACTION_LABELS.stopQueue;
    this.control.setAttribute('aria-label', QUEUE_CONTROL_ARIA.stop);
    this.control.dataset.k = 'queue:stop';
    this.control.onclick = () => this.cb.onStop();
    if (!this.control.isConnected) this.pair.append(this.control);
  }

  /**
   * Whether the review card is expanded. Under 640px the card is a bottom sheet
   * across the whole width, and the chip would sit on top of it — so it steps out
   * of the way while the card is open.
   */
  setCardOpen(open: boolean): void {
    this.pair.classList.toggle('cf-card-open', open);
  }

  destroy(): void {
    this.host.remove();
  }
}
