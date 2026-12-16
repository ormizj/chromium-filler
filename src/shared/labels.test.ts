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
  addedText, phoneSplitLines, pillText, pillAria, pillQueueText, queueStateText, queueCountText, queueLeftText,
  PILL_ARIA, QUEUE_CONTROL_ARIA, type ActionKey,
  removedText, openNewText, markDoneText, postingsConfirmText, postingsConfirmButton, postingsResultText,
  postingsUndoneText, cleanupSummary, postingsSummary, batchName, batchPickText, batchAddText, NEW_BATCH_TEXT, BATCH_STATE_TEXT, batchOptionText, postingLine, addedRangeText, CLEANUP_PRESET_LABELS,
} from './labels';
import { CLEANUP_PRESETS } from './cleanup';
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

  it('the pill never says On while the switch is off — a queue tab keeps its pill then', () => {
    expect(pillText({ filled: 0, fresh: 0, rows: 0, off: true })).toBe('Paused');
    // What was filled stays filled: pausing is not undoing, and the count still holds.
    expect(pillText({ filled: 3, fresh: 2, rows: 5, off: true })).toBe('3 filled · 2 new');
    // The moment it was switched off from the card says how to turn it back on.
    expect(pillText({ filled: 3, fresh: 0, rows: 3, off: true, paused: true })).toMatch(/^Paused · /);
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

describe('the queue in words', () => {
  it('the pill carries the position, and stays short', () => {
    expect(pillQueueText(4, 12)).toBe('Queue 4/12');
    expect(pillQueueText(0, 0)).toBe('Queue');
  });

  it('names the queue\'s state, for the card and the popup', () => {
    expect(queueStateText({ active: true })).toBe('Queue running');
    expect(queueStateText({ active: false })).toBe('Queue');
    expect(queueStateText({ active: true }, 'Dec 5')).toBe('Queue running · Dec 5');
  });

  it('counts the batch and what is left of it', () => {
    expect(queueCountText(9, 60)).toBe('9/60 done');
    expect(queueCountText(0, 0)).toBe('');
    // Not "filled": in this extension "filled" is a field that took a value.
    expect(queueLeftText(2, 49)).toBe('2 open · 49 waiting');
  });

  it('the pill names the queue to a screen reader, and the switch being off', () => {
    expect(pillAria()).toBe(PILL_ARIA);
    expect(pillAria({ queue: { active: true, done: 9, total: 60, batchName: 'Dec 5' } }))
      .toBe(`${PILL_ARIA}. Queue running · Dec 5, 9 of 60 done`);
    expect(pillAria({ off: true })).toMatch(/paused/i);
    expect(pillAria({ off: true })).not.toMatch(/on and learning/);
  });

  it('Next says what it does — the posting is done, and the next one opens', () => {
    expect(ACTION_LABELS.next).toBe('Next →');
    expect(QUEUE_CONTROL_ARIA.next).toMatch(/done/);
    expect(QUEUE_CONTROL_ARIA.next).toMatch(/next/);
  });
});

describe('Clean up — what the view says', () => {
  it('counts what one press of Remove took out', () => {
    expect(removedText(1)).toBe('Removed 1 posting');
    expect(removedText(42)).toBe('Removed 42 postings');
  });

  it('says how many match, and how many of them are ticked when not all are', () => {
    expect(cleanupSummary(0, 0)).toBe('Nothing matches');
    expect(cleanupSummary(5, 5)).toBe('5 postings match');
    expect(cleanupSummary(1, 1)).toBe('1 posting matches');
    expect(cleanupSummary(42, 40)).toBe('42 postings match · 40 ticked');
  });

  it('counts the Postings list: every posting unfiltered, what matches once filtered', () => {
    expect(postingsSummary(16, false)).toBe('16 postings');
    expect(postingsSummary(1, false)).toBe('1 posting');
    expect(postingsSummary(4, true)).toBe('4 postings match');
    expect(postingsSummary(1, true)).toBe('1 posting matches');
    expect(postingsSummary(0, true)).toBe('Nothing matches');
  });

  it('says the Added range in words, whichever ends are set', () => {
    const now = new Date(2026, 11, 3, 15).getTime();
    const day = (d: number) => new Date(2026, 11, d).getTime();
    expect(addedRangeText(undefined, undefined, now)).toBe('');
    expect(addedRangeText(day(3), undefined, now)).toBe('Added today');
    expect(addedRangeText(day(27 - 30), undefined, now)).toBe('Added in the last 7 days');
    expect(addedRangeText(undefined, day(3 - 7), now)).toBe('Added 8 days ago or earlier');
    expect(addedRangeText(undefined, day(3), now)).toBe('Added yesterday or earlier');
    expect(addedRangeText(day(3 - 12), day(3 - 2), now)).toBe('Added between 12 days ago and 3 days ago');
    expect(addedRangeText(day(2), day(3), now)).toBe('Added yesterday');
    expect(addedRangeText(day(4), day(3), now)).toBe('No day is both after the first date and before the second');
  });

  it('words every Added chip', () => {
    for (const key of CLEANUP_PRESETS) expect(CLEANUP_PRESET_LABELS[key]).toBeTruthy();
  });

  it('names a batch by its day, with the time only when another began that day', () => {
    const at = new Date(2026, 11, 3, 14, 5).getTime();
    const other = new Date(2026, 11, 3, 9, 0).getTime();
    expect(batchName(at, [at], at, 'en-US')).toBe('Dec 3');
    expect(batchName(at, [at, other], at, 'en-US')).toBe('Dec 3, 02:05 PM');
  });

  it('words a batch in Start\'s picker and in Add to', () => {
    expect(batchPickText({ waiting: 51, done: 9 }, 'Dec 5')).toBe('Dec 5 — 51 waiting · 9 done');
    expect(batchPickText({ waiting: 3, done: 0 }, 'Dec 5')).toBe('Dec 5 — 3 waiting');
    expect(batchAddText({ total: 12 }, 'Dec 5')).toBe('Dec 5 · 12 links');
    expect(batchAddText({ total: 1 }, 'Dec 5')).toBe('Dec 5 · 1 link');
  });

  it('words every batch state, and a batch in the Batch lists', () => {
    expect(Object.values(BATCH_STATE_TEXT)).toEqual(['Running', 'In progress', 'Not started', 'Finished', 'Stale']);
    expect(batchOptionText({ total: 5 }, 'Dec 1', 'stale')).toBe('Dec 1 · 5 links · stale');
    expect(batchOptionText({ total: 1 }, 'Dec 1', 'started')).toBe('Dec 1 · 1 link · in progress');
  });
});

describe('postingLine — a posting\'s state, without a tag', () => {
  it('says when it was added and done, and why a stale one is apart', () => {
    expect(postingLine({ added: 'Dec 5' })).toBe('added Dec 5');
    expect(postingLine({ added: 'Dec 5', done: 'Dec 6' })).toBe('added Dec 5 · done Dec 6');
    expect(postingLine({ added: 'Dec 1', done: 'Dec 2', stale: true })).toBe('added Dec 1 · done Dec 2 · earlier batch');
    expect(postingLine({ added: 'Dec 1', other: 'archived' })).toBe('added Dec 1 · archived');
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

  it('says which batch the links went into', () => {
    expect(addedText(3, 0, NEW_BATCH_TEXT).detail).toBe('In a new batch.');
    expect(addedText(3, 1, 'Dec 5').detail).toBe('In the batch of Dec 5. 1 was already in it.');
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
    const [intl, local] = phoneSplitLines('+999541234567', '');
    expect(intl).toMatchObject({ ok: false });
    expect(intl.text).toMatch(/space after the country code/);
    expect(local).toMatchObject({ ok: false });
    expect(local.text).toMatch(/space or dash after the prefix/);
  });

  it('splits an unspaced number at its country code', () => {
    expect(phoneSplitLines('+972541234567', '')[0]).toMatchObject({ ok: true, text: '+972 · 541234567' });
  });

  it('says nothing for numbers that are not there', () => {
    expect(phoneSplitLines('', '')).toEqual([]);
    expect(phoneSplitLines('', '054-1234567').map((l) => l.label)).toEqual(['With a prefix']);
  });
});

describe('Postings — Open all new and Mark all done, in words', () => {
  it('counts the postings in the buttons, and names the action at none', () => {
    expect(openNewText(0)).toBe('Open all new');
    expect(openNewText(1)).toBe('Open 1 new posting');
    expect(openNewText(12)).toBe('Open 12 new postings');
    expect(markDoneText(0)).toBe('Mark all done');
    expect(markDoneText(12)).toBe('Mark 12 done');
  });

  it('asks with the count, and says what closing a tab does only when it does it', () => {
    expect(postingsConfirmText('open', 12, true)).toBe('Open 12 postings in new tabs? Closing a tab marks its posting done.');
    expect(postingsConfirmText('open', 12, false)).toBe('Open 12 postings in new tabs?');
    expect(postingsConfirmText('done', 1, true)).toBe('Mark 1 posting done?');
    expect(postingsConfirmButton('open')).toBe('Open');
    expect(postingsConfirmButton('done')).toBe('Mark done');
  });

  it('says what one press did, and what its Undo took back', () => {
    expect(postingsResultText('open', 12)).toBe('Opened 12 postings');
    expect(postingsResultText('done', 1)).toBe('Marked 1 posting done');
    expect(postingsUndoneText('open', 12)).toBe('Closed those 12 tabs');
    expect(postingsUndoneText('open', 1)).toBe('Closed that tab');
    expect(postingsUndoneText('done', 3)).toBe('Set those 3 postings back to New');
    expect(postingsUndoneText('done', 1)).toBe('Set that posting back to New');
  });
});
