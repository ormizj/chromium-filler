/**
 * The queue chip is the one mark of the queue on the page, so it is also where the
 * queue is stopped: a pair, the left half opening the card, the right half Stop —
 * then Resume, while a queue tab is still open.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { QueueChip } from './queueChip';
import { QUEUE_CHIP_HOST_ID } from './extensionUi';
import { ACTION_LABELS } from '../shared/labels';
import type { QueueTabState } from '../shared/messages';

const PROGRESS = { total: 12, queued: 7, inFlight: 2, done: 4, ratio: 0.33 };

let chip: QueueChip | undefined;
afterEach(() => { chip?.destroy(); chip = undefined; });

function make(state: QueueTabState, over: Partial<ConstructorParameters<typeof QueueChip>[0]> = {}) {
  const cb = { onOpen: vi.fn(), onStop: vi.fn(), onResume: vi.fn(), ...over };
  chip = new QueueChip(cb);
  chip.render(state);
  const root = document.getElementById(QUEUE_CHIP_HOST_ID)!.shadowRoot!;
  return { cb, root };
}

describe('QueueChip', () => {
  it('opens the card from its left half', () => {
    const { cb, root } = make({ inQueue: true, active: true, progress: PROGRESS });
    const main = root.querySelector<HTMLButtonElement>('.cf-qchip')!;
    expect(main.textContent).toBe('Queue · 4/12');
    main.click();
    expect(cb.onOpen).toHaveBeenCalled();
    expect(cb.onStop).not.toHaveBeenCalled();
  });

  it('stops the queue from its right half while it runs', () => {
    const { cb, root } = make({ inQueue: true, active: true, progress: PROGRESS });
    const stop = root.querySelector<HTMLButtonElement>('.cf-qchip-ctl')!;
    expect(stop.textContent).toBe(ACTION_LABELS.stopQueue);
    expect(stop.type).toBe('button');
    stop.click();
    expect(cb.onStop).toHaveBeenCalled();
    expect(cb.onOpen).not.toHaveBeenCalled();
  });

  it('says stopped, and offers Resume', () => {
    const { cb, root } = make({ inQueue: true, active: false, stopped: true, progress: PROGRESS });
    expect(root.querySelector('.cf-qchip')!.textContent).toBe('Queue stopped · 4/12');
    expect(root.querySelector('.cf-qchip-pair')!.classList.contains('cf-stopped')).toBe(true);
    const resume = root.querySelector<HTMLButtonElement>('.cf-qchip-ctl')!;
    expect(resume.textContent).toBe(ACTION_LABELS.resumeQueue);
    resume.click();
    expect(cb.onResume).toHaveBeenCalled();
  });

  it('carries no control once the queue is over', () => {
    const { root } = make({ inQueue: true, active: false, stopped: false, progress: PROGRESS });
    expect(root.querySelector('.cf-qchip-ctl')).toBeNull();
  });

  it('holds no form control the engine could mistake for an input', () => {
    const { root } = make({ inQueue: true, active: true, progress: PROGRESS });
    expect(root.querySelector('input, select, textarea')).toBeNull();
  });
});
