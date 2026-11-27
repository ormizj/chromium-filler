/**
 * The wording catalog is a single source of truth, so the one thing worth
 * testing is that it is *complete* — every outcome and every action verb has
 * non-empty words — and that it stays in step with the two things keyed off the
 * same statuses: `DOT_LEGEND` (the explanations) and `STATUS_LABELS` (the dot
 * aria-labels). A status worded here but missing there is exactly the drift this
 * file exists to stop.
 */
import { describe, it, expect } from 'vitest';
import {
  ACTION_LABELS, FLOW_TEXT, JOB_STATUS_LABELS, STATUS_TEXT,
  addedText, phoneSplitLines, pillText, queueChipText, type ActionKey,
} from './labels';
import { STATUS_LABELS } from './fieldStatus';
import { DOT_LEGEND } from './help';
import { ALL_JOB_STATUSES } from './jobUrls';
import type { MatchConfidence } from './types';

const STATUSES: MatchConfidence[] = ['high', 'low', 'none'];

describe('labels — the wording catalog', () => {
  it('words every outcome, in all three forms', () => {
    for (const s of STATUSES) {
      const t = STATUS_TEXT[s];
      expect(t.tile.trim(), `${s}.tile`).not.toBe('');
      expect(t.word.trim(), `${s}.word`).not.toBe('');
      expect(t.aria.trim(), `${s}.aria`).not.toBe('');
    }
  });

  /**
   * An unrecognised input is the row the user teaches, not a failure — and on most
   * pages it is the commonest row. Worded as a fault it would be cry-wolf.
   */
  it('calls an unrecognised input new, not a failure — and nothing to teach any more', () => {
    expect(STATUS_TEXT.none.word).toBe('new');
    expect(STATUS_TEXT.none.word).not.toMatch(/unmatched|failed|not found|teach/i);
  });

  it('the pill says the extension is on when it has nothing else to say', () => {
    expect(pillText({ filled: 0, fresh: 0, rows: 0 })).toBe('On · learning');
    expect(pillText({ filled: 3, fresh: 2, rows: 5 })).toBe('3 filled · 2 new');
    expect(pillText({ filled: 3, fresh: 0, rows: 3 })).toBe('3 filled');
    expect(pillText({ filled: 3, fresh: 0, rows: 3, learn: { verb: 'remembered', label: 'Notice period' } }))
      .toBe('Remembered · Notice period');
    expect(pillText({ filled: 3, fresh: 0, rows: 3, learn: { verb: 'updated', label: 'Notice period' } }))
      .toBe('Updated · Notice period');
    expect(pillText({ filled: 3, fresh: 0, rows: 3, learn: { verb: 'wontFill', label: 'Salary' } }))
      .toBe('Won’t fill · Salary');
    expect(pillText({ filled: 3, fresh: 0, rows: 3, paused: true })).toMatch(/^Paused/);
  });

  it('names every action verb', () => {
    for (const k of Object.keys(ACTION_LABELS) as ActionKey[]) {
      expect(ACTION_LABELS[k].trim(), k).not.toBe('');
    }
  });

  it('never words the resting state as though something was sent', () => {
    expect(`${FLOW_TEXT.ready.title} ${FLOW_TEXT.ready.detail}`).not.toMatch(/\bsent\b(?! for you)/i);
    expect(FLOW_TEXT.ready.title).toMatch(/submit on the site/i);
  });

  it('is the source of the dot aria-labels', () => {
    for (const s of STATUSES) expect(STATUS_LABELS[s]).toBe(STATUS_TEXT[s].aria);
  });

  it('shares its statuses with the dot legend', () => {
    for (const row of DOT_LEGEND) expect(STATUS_TEXT[row.status]).toBeDefined();
    expect(new Set(DOT_LEGEND.map((r) => r.status))).toEqual(new Set(STATUSES));
  });

  it('names every status a posting can be in', () => {
    for (const s of ALL_JOB_STATUSES) expect(JOB_STATUS_LABELS[s].trim(), s).not.toBe('');
  });
});

describe('queueChipText', () => {
  it('carries the position, and stays short', () => {
    expect(queueChipText(4, 12)).toBe('Queue · 4/12');
    expect(queueChipText(0, 0)).toBe('Queue');
  });
});

describe('addedText — what one press of "Add to queue" did', () => {
  it('counts what was added, and what was already there', () => {
    expect(addedText(10, 2)).toEqual({
      title: 'Added 10 links to the queue',
      detail: '2 were already in it.',
    });
    expect(addedText(1, 1)).toEqual({ title: 'Added 1 link to the queue', detail: '1 was already in it.' });
  });

  it('says nothing about duplicates when there were none', () => {
    expect(addedText(3, 0).detail).toBe('');
  });

  it('says so when every link was already queued', () => {
    expect(addedText(0, 4).title).toBe('All 4 links are already in the queue');
    expect(addedText(0, 1).title).toBe('That link is already in the queue');
  });
});

describe('phoneSplitLines — how the numbers in the profile split', () => {
  it('shows each split, a dot between the parts', () => {
    expect(phoneSplitLines('+972 54-123-4567', '054-123-4567')).toEqual([
      { label: 'With a dial code', text: '+972 · 54-123-4567', ok: true },
      { label: 'With a prefix', text: '054 · 123 · 4567', ok: true },
    ]);
    expect(phoneSplitLines('+972 54-1234567', '054-1234567')[1].text).toBe('054 · 1234567');
  });

  it('says how to fix a number it cannot split', () => {
    const [intl, local] = phoneSplitLines('+972541234567', '');
    expect(intl).toMatchObject({ ok: false });
    expect(intl.text).toMatch(/space after the country code/);
    expect(local).toMatchObject({ ok: false });
    expect(local.text).toMatch(/space or dash after the prefix/);
  });

  it('says nothing for numbers that are not there', () => {
    expect(phoneSplitLines('', '')).toEqual([]);
    expect(phoneSplitLines('', '054-1234567').map((l) => l.label)).toEqual(['With a prefix']);
  });
});
