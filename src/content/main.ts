/**
 * Content-script orchestrator, on every page and in every frame.
 *
 * The fill engine (`fillEngine.ts`) does the work: every input on the page goes
 * past it, and keeps going past it as the page changes. This file connects it to
 * everything else — the profile, the lessons and the documents in storage, the
 * review card (and on a queue tab, the queue it carries), the popup's messages —
 * and owns the decisions the
 * engine cannot make: what to learn from an answer the user typed, whether the
 * extension is on at all, and whether to show anything.
 *
 * In a subframe — an embedded application form — it fills and learns exactly as
 * in the top frame, but draws nothing: its rows travel to the top frame's card
 * (`MSG.FRAME_REPORT`), because a card inside a 600px iframe is not where anyone
 * looks.
 *
 * It never sends anything. Nothing in this file presses a site's button; the user
 * does that, on the site, when they are ready.
 */

import { LONG_TEXT_FIELDS } from '../shared/fieldKeys';
import type {
  FieldId, FieldKey, FieldMatch, InputSignature, LearnNote, LearnVerb, Lesson, LessonTarget, ModalLayout, Profile, Settings,
} from '../shared/types';
import { DEFAULT_PROFILE, DEFAULT_SETTINGS } from '../shared/defaults';
import { getState, mutateLessons, mutateProfile, patchSettings, setFillingOn } from '../shared/storage';
import { pillPlacement, type PillPlace } from '../shared/pillPlace';
import { BUILD_ID } from '../shared/buildId';
import { getDoc, cvFileToFile } from '../shared/cvStore';
import {
  fieldLabel, fieldValue, isDerivedField, isLearnedField, newCustomField, setFieldValue,
} from '../shared/profileFields';
import { isPhoneField } from '../shared/phoneParts';
import { chosenRecency, newLessonId, recordHits, sameSignature, teach } from '../shared/lessons';
import { narrowSignature, uniqueSignature } from '../shared/inputSignature';
import { answerName, decideLearning, learningPolicy, normalizeAnswer, type Decision } from '../shared/learning';
import { bindChoices } from '../shared/binding';
import { BIND_TEXT } from '../shared/labels';
import { hostOf } from '../shared/url';
import { MSG, QUEUE_SESSION_KEY, type Message, type QueueTabState, type StatusResponse } from '../shared/messages';
import type { QueueProgress } from '../shared/queue';
import { FillEngine, type FocusInfo, type RowState, type UserAnswer } from './fillEngine';
import type { Candidate } from './fieldDetect';
import { fieldsAnswering } from './answer';
import { checkboxPicks, clearHighlights, optionFor, radioFor } from './fill';
import { BindChip, type BindMenu } from './bindChip';
import { FillerModal, type ModalData } from './modal/modal';

const LOG = '[chromium-filler]';

/** Lesson hits are counted in storage at most this often — a long form fills in bursts. */
const HITS_FLUSH_MS = 2_000;

const DOC_KEYS = ['cv', 'coverLetterFile'];

/** How long after load the page asks a second time whether the queue opened it. */
const QUEUE_RECHECK_MS = 1_500;

/** A queue tab whose count has not arrived yet: "Queue", with nothing to count. */
const NO_PROGRESS: QueueProgress = { total: 0, queued: 0, inFlight: 0, done: 0, ratio: 0 };

/** How long the pill names a field the user chose from the field chip. */
const LEARNED_FLASH_MS = 2_500;
/** How long what was learned from an answer is named, with its Undo — long enough to reach for it. */
const UNDO_FLASH_MS = 6_000;
/** How long the pill says "Paused" after the card's switch, before it goes. */
const PAUSED_FLASH_MS = 4_000;
/** A subframe's report is sent at most this often — a sweep reports in bursts. */
const FRAME_REPORT_MS = 250;

/** Only the top frame draws. A subframe fills, learns and reports upward. */
const IS_TOP = window === window.top;

/**
 * What was just learned from an answer — kept by the frame that learned it, because
 * only that frame holds the input. Undo puts every part of it back.
 */
interface LearnEvent {
  token: string;
  rowId: string;
  cand: Candidate;
  /** The row as it was just before — what the card shows again after Undo. */
  row: RowState;
  /** The lesson this learning stored, and the signature it went under. */
  lessonId?: string;
  signature?: InputSignature;
  /** The lesson that question had before, put back by Undo. Absent: it had none. */
  lessonBefore?: Lesson;
  /** An answer this learning created — Undo deletes it. */
  created?: FieldId;
  /** A value this learning wrote — Undo puts `previous` back, if the field still holds `next`. */
  wrote?: { field: FieldId; previous?: string; next: string };
  /**
   * A question it did not know before (or a box it took for an empty detail): Undo
   * also leaves it to the user, so the next form does not learn it all over again.
   */
  setAsideOnUndo: boolean;
  /** …under a narrow signature, when what it overrode was a built-in's recognition. */
  narrowAside?: boolean;
  /** "Something else…" took our fill out of the box: Undo puts it back, if the box is still empty. */
  refill?: boolean;
}

const newToken = (): string => Math.random().toString(36).slice(2, 10);

/**
 * A saved long detail — the cover letter, additional information, a long answer the
 * user wrote in Options: edited after it was filled, it is tailored for one employer.
 */
function isLongDetail(profile: Profile, field: FieldId): boolean {
  if (field === 'coverLetter' || LONG_TEXT_FIELDS.has(field as FieldKey)) return true;
  const custom = profile.customFields?.find((f) => f.id === field);
  return !!custom && custom.kind === 'longText' && !custom.learned;
}

class Controller {
  private profile: Profile = DEFAULT_PROFILE;
  private lessons: Lesson[] = [];
  private settings: Settings = DEFAULT_SETTINGS;
  private cvFile: File | null = null;
  private coverFile: File | null = null;
  private engine: FillEngine;
  private modal?: FillerModal;
  /** The field chip beside the box the user is in — drawn by the frame that holds it. */
  private bindChip?: BindChip;
  private queue: QueueTabState = { inQueue: false };
  /** The job database has this URL down as done. Re-read on every storage change. */
  private alreadyDone = false;
  private doneAt?: number;
  /** Where the user dragged the card *on this page*. Never persisted. */
  private draggedLayout?: ModalLayout;
  /** The user asked for the card (the popup's Fill or Show report) — show it whatever it holds. */
  private wanted = false;
  /** `openCardWhenFilled` has opened the card on this page. Once only: a × after it is the user's word. */
  private autoOpened = false;
  /** The engine is running on this page — the switch is on, or the user pressed Fill. */
  private running = false;
  /** The card's own switch turned the extension off — this page says so before it goes. */
  private pausingHere = false;
  /** What the pill says for a moment instead of the counts. */
  private flash?: ModalData['flash'];
  private flashTimer?: ReturnType<typeof setTimeout>;
  private pendingHits: string[] = [];
  private hitsTimer?: ReturnType<typeof setTimeout>;
  /** Answers are learned one at a time: each is a read-modify-write of storage. */
  private learning: Promise<void> = Promise.resolve();
  /** Inputs whose learning the user undid — on this page they are theirs, and teach nothing. */
  private undone = new WeakSet<Element>();
  /** Embedded forms' rows, by `frameId:doc`, in the order they first reported. */
  private frameRows = new Map<string, FieldMatch[]>();
  /** This document, as the top frame tells a frame's successive pages apart. */
  private readonly doc = Math.random().toString(36).slice(2, 10);
  private frameTimer?: ReturnType<typeof setTimeout>;
  /** What this frame just learned, for the top frame's pill (with its Undo, when it has a token). */
  private learnForTop?: LearnNote & { token?: string };
  /** The last thing this frame learned from an answer — what the pill's Undo takes back. */
  private lastLearn?: LearnEvent;
  /** The top frame: the learning the pill's Undo is offered for, wherever it happened. */
  private undoToken?: string;

  constructor() {
    this.engine = new FillEngine({
      profile: () => this.profile,
      lessons: () => this.lessons,
      docs: () => ({ cv: this.cvFile, cover: this.coverFile }),
      onReport: () => this.onReport(),
      onLessonHits: (ids) => this.countHits(ids),
      onAnswer: (a) => this.onAnswer(a),
      onFocusInput: (info) => this.onFocusInput(info),
      // The one reader of `splitPhoneNumbers`.
      splitPhones: () => this.settings.splitPhoneNumbers,
      // The one reader of `preferLatinNames`.
      latinNames: () => this.settings.preferLatinNames,
      // The one reader of `skipFilesOnForm`.
      skipFilesOnForm: () => this.settings.skipFilesOnForm,
      // The one reader of `waitBeforeUploads`.
      waitBeforeUploads: () => this.settings.waitBeforeUploads,
      // The one reader of `holdScrollWhileFilling`.
      holdScroll: () => this.settings.holdScrollWhileFilling,
      // The one reader of `readWebComponents`.
      webComponents: () => this.settings.readWebComponents,
      // Groups of tick boxes are questions only while they are learned.
      tickGroups: () => learningPolicy(this.settings).tickBoxes,
      // The one reader of `fillDropdowns`.
      dropdowns: () => this.settings.fillDropdowns,
    });
  }

  async init(): Promise<void> {
    if (IS_TOP) console.info(`${LOG} content script ready — v${chrome.runtime.getManifest().version} · build ${BUILD_ID}`);
    await this.loadState();
    await this.loadDocs();

    chrome.runtime.onMessage.addListener((msg: Message, _sender, sendResponse) => this.handleMessage(msg, sendResponse));
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local') void this.onStorageChanged(Object.keys(changes));
    });

    this.queue = (await this.ask<QueueTabState>({ type: MSG.QUEUE_TAB })) ?? { inQueue: false };
    // Asked once more a moment later: a fast page can load before the session has
    // finished writing down that it opened this tab.
    if (!this.queue.inQueue) setTimeout(() => void this.recheckQueue(), QUEUE_RECHECK_MS);

    if (this.settings.fillAutomatically) this.startEngine();
    // A queue tab carries the queue on its pill, switched on or not.
    else if (this.queue.inQueue) this.render();
  }

  private startEngine(): void {
    this.running = true;
    this.engine.start();
    this.engine.repaint();
    this.engine.sweep();
  }

  private async loadState(): Promise<void> {
    const state = await getState();
    this.profile = state.profile;
    this.lessons = state.lessons;
    this.settings = state.settings;
    const entry = state.jobUrls.find((e) => e.url === location.href);
    this.alreadyDone = entry?.status === 'done';
    this.doneAt = this.alreadyDone
      ? entry?.history.filter((e) => e.status === 'done').at(-1)?.at
      : undefined;
  }

  /** The CV and the cover letter as real `File`s. */
  private async loadDocs(): Promise<void> {
    const [cv, cover] = await Promise.all([getDoc('resume'), getDoc('coverLetter')]);
    this.cvFile = cv ? cvFileToFile(cv) : null;
    this.coverFile = cover ? cvFileToFile(cover) : null;
  }

  /**
   * Something changed in Options, or on another tab: a new detail, a new field, a
   * lesson learned elsewhere — or the on/off switch. Every open row on this page
   * gets another look; the engine never moves a row, and never writes into a box
   * that already has an answer.
   */
  private async onStorageChanged(keys: string[]): Promise<void> {
    // The queue was stopped — from this tab, another, the popup or Options: the
    // pill's count and the card's queue block follow, or come off. Nothing else to re-read.
    if (keys.includes(QUEUE_SESSION_KEY) && this.queue.inQueue && IS_TOP) {
      await this.refreshQueue();
      if (keys.length === 1) return;
    }
    const relevant = keys.some((k) => ['profile', 'lessons', 'settings', 'jobUrls', ...DOC_KEYS].includes(k));
    if (!relevant) return;
    // A lesson hit is a write this page made; reading it back is not news.
    if (keys.length === 1 && keys[0] === 'lessons' && this.hitsInFlight) return;
    const wasOn = this.settings.fillAutomatically;
    await this.loadState();
    if (keys.some((k) => DOC_KEYS.includes(k))) await this.loadDocs();
    // A posting finished in another tab moves this queue's count: ask again, or
    // the pill and the card's queue block keep the numbers this page loaded with.
    if (keys.includes('jobUrls') && this.queue.inQueue && IS_TOP) await this.refreshQueue();
    const on = this.settings.fillAutomatically;
    if (wasOn && !on) { this.pause(); return; }
    if (!wasOn && on) { this.resume(); return; }
    if (this.engine.hasRun) this.engine.reconsider();
    else this.render();
  }

  /**
   * Switched off — from the popup, the card, or another tab of this browser. Stop
   * watching, stop learning, take every mark off the page. What was filled stays
   * filled: pausing is not undoing. The report is kept in the engine, so switching
   * back on brings the same card back.
   *
   * A queue tab keeps its pill, folded and saying Paused: the queue is on it, and
   * Next and Stop must stay within reach whatever the switch says.
   */
  private pause(): void {
    this.running = false;
    this.engine.stop();
    this.bindChip?.destroy();
    this.bindChip = undefined;
    clearHighlights();
    this.wanted = false;
    if (!this.modal) return;
    if (this.pausingHere) {
      // The switch was pressed on this card: say so where the user is looking, then go.
      this.pausingHere = false;
      this.modal.minimize();
      this.setFlash({ paused: true }, PAUSED_FLASH_MS, () => {
        if (!this.settings.fillAutomatically) this.standDown();
      });
      return;
    }
    this.standDown();
  }

  /** The card goes — or, on a queue tab, folds to the pill that carries the queue. */
  private standDown(): void {
    if (!this.queue.inQueue) { this.dropCard(); return; }
    this.modal?.minimize();
    this.render();
  }

  private resume(): void {
    this.startEngine();
    this.render();
  }

  private dropCard(): void {
    this.modal?.destroy();
    this.modal = undefined;
  }

  /* ---------------- Learning ---------------- */

  private onAnswer(a: UserAnswer): void {
    this.learning = this.learning
      .then(() => this.learn(a))
      .catch((e) => console.warn(LOG, 'could not learn from an answer', e));
  }

  /**
   * The user committed an answer. One rule (`decideLearning`): next time, the same
   * question gets what they left in it — one of their values (a link), an empty
   * detail's first answer (a save), an answer it remembered taking the new value (an
   * update), a new answer kept for the question (create), or, emptied, nothing (set
   * aside). Each is named on the pill with an Undo. The box is never written: it holds
   * the user's answer. Nor is a saved detail.
   */
  private async learn(a: UserAnswer): Promise<void> {
    if (this.undone.has(a.cand.el)) return;
    const matches = fieldsAnswering(this.profile, a.cand, { cv: this.cvFile, cover: this.coverFile });
    // A part of a phone number is never "empty" for a first answer to fill: it is read
    // off the numbers the user keeps, and is never written.
    const fieldEmpty = !!a.before.field && !isDerivedField(a.before.field)
      && fieldValue(this.profile, a.before.field) === undefined;
    const before = { ...a.before, longDetail: !!a.before.field && isLongDetail(this.profile, a.before.field) };
    const d = decideLearning(
      { kind: a.cand.kind, value: a.answer, matches, fieldEmpty, onForm: a.onForm, before },
      learningPolicy(this.settings),
    );
    // A question nothing knew: Undo leaves it to the user rather than back to unknown.
    const wasNew = !a.before.field;

    if (d.link) {
      await this.remember(a, { field: d.link }, {
        verb: 'remembered', label: fieldLabel(this.profile, d.link), setAsideOnUndo: wasNew,
      });
    } else if (d.ignore) {
      await this.remember(a, { ignore: true }, {
        verb: 'wontFill', label: answerName(a.cand.question) || 'This box', narrow: d.narrow, setAsideOnUndo: false,
      });
    } else if (d.save) {
      await this.saveFirstAnswer(a, d.save);
    } else if (d.update) {
      await this.updateAnswer(a, d.update);
    } else if (d.create) {
      await this.createAnswer(a, d.create, !!d.narrow);
    }
  }

  /**
   * Store a lesson for this input, show it on its row, and name it on the pill with
   * an Undo. A row a lesson decided keeps that lesson's signature, so the new target
   * replaces the old one — a fresh, less specific signature would sit beside it and
   * the old, more specific lesson would keep winning.
   */
  private async remember(
    a: UserAnswer,
    target: LessonTarget,
    o: {
      verb: LearnVerb; label: string; setAsideOnUndo: boolean; narrow?: boolean;
      signature?: InputSignature; created?: FieldId;
    },
  ): Promise<boolean> {
    const signature = o.signature ?? this.signatureFor(a.cand, a.lessonId, o.narrow);
    if (!signature) return false;
    const row = this.engine.rowState(a.rowId);
    if (!row) return false;
    const lessonBefore = this.lessons.find((l) => sameSignature(l.signature, signature));
    const id = newLessonId();
    await this.storeLesson(a.cand, signature, target, id);
    this.engine.learned(a.rowId, target, id);
    this.announce({ verb: o.verb, label: o.label }, {
      token: newToken(), rowId: a.rowId, cand: a.cand, row, lessonId: id, signature, lessonBefore,
      created: o.created, setAsideOnUndo: o.setAsideOnUndo, narrowAside: o.narrow,
    });
    return true;
  }

  /**
   * A new answer, kept for this question: a field of the user's own, named after the
   * question and marked `learned` — its name is never a wording, and its value follows
   * the next answer typed over it. The lesson is what makes it fill the question.
   */
  private async createAnswer(a: UserAnswer, create: NonNullable<Decision['create']>, narrow: boolean): Promise<void> {
    const signature = this.signatureFor(a.cand, a.lessonId, narrow);
    if (!signature) return;
    const name = answerName(a.cand.question) || `Unlabelled box on ${hostOf(location.href)}`;
    const field = { ...newCustomField(name, create.kind, create.value), learned: true as const };
    this.profile = await mutateProfile((p) => ({ ...p, customFields: [...(p.customFields ?? []), field] }));
    await this.remember(a, { field: field.id }, {
      verb: 'remembered', label: field.label, signature, created: field.id, narrow,
      setAsideOnUndo: !a.before.field,
    });
  }

  /**
   * An answer it remembered from a page takes the new value — every question it fills
   * follows. Only a `learned` field: one the user made, or a built-in, never changes
   * from a page (read again inside the mutation, in case Options changed it meanwhile).
   */
  private async updateAnswer(a: UserAnswer, field: FieldId): Promise<void> {
    const row = this.engine.rowState(a.rowId);
    if (!row) return;
    const previous = fieldValue(this.profile, field);
    const next = a.answer.trim();
    let wrote = false;
    this.profile = await mutateProfile((p) => {
      if (!isLearnedField(p, field)) return p;
      wrote = true;
      return setFieldValue(p, field, next);
    });
    if (!wrote) return;
    this.engine.learned(a.rowId, { field }, a.lessonId);
    this.announce({ verb: 'updated', label: fieldLabel(this.profile, field) }, {
      token: newToken(), rowId: a.rowId, cand: a.cand, row, wrote: { field, previous, next }, setAsideOnUndo: false,
    });
  }

  /** The signature a lesson for this input goes under: the deciding lesson's, else one built on this page. */
  private signatureFor(cand: Candidate, lessonId: string | undefined, narrow = false): InputSignature | undefined {
    const previous = lessonId ? this.lessons.find((l) => l.id === lessonId) : undefined;
    if (previous) return previous.signature;
    const all = this.engine.allCandidates();
    const index = all.findIndex((c) => c.el === cand.el);
    if (index < 0) return undefined;
    const parts = all.map((c) => c.parts);
    const host = hostOf(location.href);
    return narrow ? narrowSignature(parts, index, host) : uniqueSignature(parts, index, host);
  }

  /** `chosen`: a pick from the field chip — what its menu lists as recent. */
  private async storeLesson(cand: Candidate, signature: InputSignature, target: LessonTarget, id: string, chosen = false): Promise<void> {
    const host = hostOf(location.href);
    this.lessons = await mutateLessons((list) => teach(list, {
      signature,
      target,
      label: cand.question || 'Unlabelled field',
      taughtOn: host,
      ...(chosen ? { chosen: true as const } : {}),
    }, Date.now(), id));
  }

  /* ---------------- The field chip ---------------- */

  /**
   * The user moved into a box. The chip stands beside it when it may — the one
   * place `offerFieldMenu` is read, and the gate: a box that was recognised, or any
   * box on a page where something was. A chat box, or a lone comment field on some
   * site, is not a form, and gets nothing.
   */
  private onFocusInput(info: FocusInfo | undefined): void {
    const offered = !!info && this.running && this.settings.offerFieldMenu
      && ((!!info.row?.field && !info.row.ignored) || info.recognisedOnPage);
    if (!offered) {
      this.bindChip?.hide();
      return;
    }
    this.bindChip ??= new BindChip();
    this.bindChip.show(info.anchor, this.chipLabel(info), {
      menu: () => this.bindMenu(info),
      pick: (target) => this.bindInput(info, target),
      somethingElse: () => this.somethingElse(info),
      openOptions: () => {
        chrome.runtime.sendMessage({ type: MSG.OPEN_OPTIONS, hash: 'profile' }).catch(() => {});
      },
    }, !info.ignored && !info.row?.field);
  }

  private chipLabel(info: FocusInfo): string {
    if (info.ignored) return BIND_TEXT.notFilled;
    const field = info.row?.field;
    return field ? info.row?.fieldLabel ?? fieldLabel(this.profile, field) : BIND_TEXT.setField;
  }

  /** What may fill this box: the values the user keeps that its control can take. */
  private bindMenu(info: FocusInfo): BindMenu {
    const now = this.engine.inputInfo(info.el) ?? info;
    const { cand } = now;
    const country = fieldValue(this.profile, 'country');
    const fits = (value: string, id: FieldId): boolean => {
      if (cand.kind === 'select') return !!optionFor(cand.el as HTMLSelectElement, value, { field: id, country });
      if (cand.kind === 'radio') return !!radioFor(cand.group ?? [cand.el as HTMLInputElement], value);
      if (cand.kind === 'checkboxes') return !!checkboxPicks(cand.group ?? [], value);
      return true;
    };
    const docs = { cv: this.cvFile?.name, cover: this.coverFile?.name };
    return {
      choices: bindChoices(this.profile, cand.kind, docs, fits, { phoneBox: isPhoneField(now.row?.field) }),
      current: now.ignored ? undefined : now.row?.field,
      recent: chosenRecency(this.lessons),
    };
  }

  /**
   * A choice from the field chip: the box shows it at once — filled if it was empty
   * or held our own fill, never over the user's answer (`engine.bind`) — and the
   * lesson is stored behind it, through the same chain as everything learned.
   */
  private bindInput(info: FocusInfo, target: LessonTarget): void {
    const now = this.engine.inputInfo(info.el) ?? info;
    const signature = this.signatureFor(now.cand, now.lessonId);
    if (!signature) return;
    const id = newLessonId();
    this.engine.bind(now.el, target, id);
    // Named on the pill, without an Undo: the choice was made in the menu, and the
    // menu is where it is changed.
    if ('field' in target) this.nameChoice({ verb: 'remembered', label: fieldLabel(this.profile, target.field) });
    this.learning = this.learning
      .then(() => this.storeLesson(now.cand, signature, target, id, true))
      .catch((e) => console.warn(LOG, 'could not remember the field chosen', e));
  }

  /**
   * "Something else…" from the field chip: none of the user's values is this box's
   * answer. A box we took for a detail — filled or not — learns "Won't fill" at once,
   * with an Undo (narrow when a built-in or a wording made the call, as an emptied fill
   * would be); our wrong fill comes out. A box nothing knew, or one already set aside,
   * stores nothing. Either way the box is the user's to answer — the focus goes back
   * into it — and open to learning:
   * what they commit next replaces the lesson, under the same signature.
   */
  private somethingElse(info: FocusInfo): void {
    const now = this.engine.inputInfo(info.el) ?? info;
    const recognised = !!now.row?.field && !now.ignored;
    const signature = recognised
      ? this.signatureFor(now.cand, now.lessonId, now.row?.source !== 'lesson')
      : undefined;
    const opened = this.engine.reopen(now.el);
    if (!opened || !signature) return;
    const { rowId, ours, before } = opened;
    const narrow = now.row?.source !== 'lesson';
    this.learning = this.learning
      .then(async () => {
        const lessonBefore = this.lessons.find((l) => sameSignature(l.signature, signature));
        const id = newLessonId();
        await this.storeLesson(now.cand, signature, { ignore: true }, id);
        this.engine.learned(rowId, { ignore: true }, id);
        this.announce({ verb: 'wontFill', label: answerName(now.cand.question) || 'This box' }, {
          token: newToken(), rowId, cand: now.cand, row: before, lessonId: id, signature, lessonBefore,
          setAsideOnUndo: false, narrowAside: narrow, refill: ours,
        });
      })
      .catch((e) => console.warn(LOG, 'could not set the box aside', e));
  }

  /**
   * A first answer: the box was recognised as a detail the profile has nothing for,
   * and the detail takes what the user typed (stamped, so it syncs). A detail that
   * holds a value is never written here — read again inside the mutation, because
   * another tab may have saved it meanwhile. Undo empties it again and leaves the box
   * to the user: it was not that detail (a referee's name saved as yours).
   */
  private async saveFirstAnswer(a: UserAnswer, field: FieldId): Promise<void> {
    const row = this.engine.rowState(a.rowId);
    if (!row || fieldValue(this.profile, field) !== undefined) return;
    let wrote = false;
    this.profile = await mutateProfile((p) => {
      if (fieldValue(p, field) !== undefined) return p;
      wrote = true;
      return setFieldValue(p, field, a.answer);
    });
    if (!wrote) return;
    this.engine.saved(a.rowId, field, a.answer);
    this.announce({ verb: 'remembered', label: fieldLabel(this.profile, field) }, {
      token: newToken(), rowId: a.rowId, cand: a.cand, row, wrote: { field, next: a.answer },
      setAsideOnUndo: true, narrowAside: a.before.source !== 'lesson',
    });
  }

  private nameChoice(note: LearnNote): void {
    if (IS_TOP) this.setFlash({ learn: note }, LEARNED_FLASH_MS);
    else { this.learnForTop = note; this.onReport(); }
  }

  /** Name what was just learned on the pill, with its Undo — in this frame's card, or the top frame's. */
  private announce(note: LearnNote, ev: LearnEvent): void {
    this.lastLearn = ev;
    if (IS_TOP) this.offerUndo(note, ev.token);
    else { this.learnForTop = { ...note, token: ev.token }; this.onReport(); }
  }

  private offerUndo(note: LearnNote, token: string): void {
    this.undoToken = token;
    this.setFlash({ learn: note, undo: true }, UNDO_FLASH_MS, () => {
      if (this.undoToken === token) this.undoToken = undefined;
      this.render();
    });
  }

  /** The pill's Undo, in the top frame: the frame that learned it undoes it. */
  private undo(): void {
    const token = this.undoToken;
    if (!token) return;
    this.undoToken = undefined;
    if (this.flashTimer) clearTimeout(this.flashTimer);
    this.flashTimer = undefined;
    this.flash = undefined;
    this.render();
    if (this.lastLearn?.token === token) this.undoLearn(token);
    else chrome.runtime.sendMessage({ type: MSG.UNDO_TAB, token }).catch(() => {});
  }

  /**
   * Take back what an answer taught, every part of it: a created answer goes, a
   * written value goes back (only if nothing changed it since), the question's old
   * lesson comes back, and its row reads as it did. A question it did not know before
   * is then left to the user. The box keeps the user's answer, and teaches nothing
   * more on this page.
   */
  private undoLearn(token: string): void {
    const ev = this.lastLearn;
    if (!ev || ev.token !== token) return;
    this.lastLearn = undefined;
    this.undone.add(ev.cand.el);
    this.learning = this.learning
      .then(async () => {
        const { wrote, created } = ev;
        if (wrote || created) {
          this.profile = await mutateProfile((p) => {
            let next = p;
            if (wrote && normalizeAnswer(fieldValue(next, wrote.field) ?? '') === normalizeAnswer(wrote.next)) {
              next = setFieldValue(next, wrote.field, wrote.previous ?? '');
            }
            if (created) next = { ...next, customFields: (next.customFields ?? []).filter((f) => f.id !== created) };
            return next;
          });
        }
        if (ev.lessonId && ev.signature) {
          const signature = ev.signature;
          this.lessons = await mutateLessons((list) => {
            const rest = list.filter((l) => l.id !== ev.lessonId);
            return ev.lessonBefore
              ? [...rest.filter((l) => !sameSignature(l.signature, signature)), ev.lessonBefore]
              : rest;
          });
        }
        this.engine.restoreRow(ev.rowId, ev.row);
        if (ev.refill) this.engine.refill(ev.rowId);
        if (!ev.setAsideOnUndo) return;
        const signature = ev.signature ?? this.signatureFor(ev.cand, ev.row.lessonId, ev.narrowAside);
        if (!signature) return;
        const id = newLessonId();
        await this.storeLesson(ev.cand, signature, { ignore: true }, id);
        this.engine.learned(ev.rowId, { ignore: true }, id);
      })
      .catch((e) => console.warn(LOG, 'could not undo', e));
  }

  private setFlash(flash: ModalData['flash'], ms: number, then?: () => void): void {
    if (this.flashTimer) clearTimeout(this.flashTimer);
    this.flash = flash;
    this.render();
    this.flashTimer = setTimeout(() => {
      this.flash = undefined;
      this.flashTimer = undefined;
      if (then) then();
      else this.render();
    }, ms);
  }

  /* ---------------- Messages ---------------- */

  private status(): StatusResponse {
    const rows = this.allRows();
    return {
      filledCount: rows.filter((r) => r.filled).length,
      reportedCount: rows.length,
      fresh: rows.filter((r) => !r.field && !r.ignored && !r.answered).length,
      hasRun: this.engine.hasRun || this.frameRows.size > 0,
      modalMinimized: this.modal?.isMinimized ?? false,
      inQueue: this.queue.inQueue,
    };
  }

  /**
   * Returns whether a response will follow. A subframe acts on RUN and RESET but
   * never answers: the popup's question is about the page, and the top frame — which
   * holds every frame's rows — is the one that can answer it.
   */
  private handleMessage(msg: Message, sendResponse: (r: unknown) => void): boolean {
    const reply = (work?: Promise<void> | void) => {
      if (!IS_TOP) return false;
      void Promise.resolve(work).then(() => sendResponse(this.status()));
      return true;
    };
    switch (msg.type) {
      case MSG.RUN:
        return reply(this.fillNow());
      case MSG.RESET:
        return reply(this.reset());
      case MSG.STATUS:
        return reply();
      case MSG.SHOW_REPORT:
        if (!IS_TOP) return false;
        this.wanted = true;
        this.render();
        this.modal?.restore();
        return reply();
      case MSG.FRAME_REPORT:
        if (IS_TOP) this.takeFrameReport(msg);
        return false;
      case MSG.UNDO_LEARN:
        this.undoLearn(msg.token);
        return false;
      default:
        return false;
    }
  }

  /** An embedded form reported. Its rows keep their place after this frame's own. */
  private takeFrameReport(msg: Extract<Message, { type: typeof MSG.FRAME_REPORT }>): void {
    const key = `${msg.frameId ?? 0}:${msg.doc}`;
    this.frameRows.set(key, msg.rows.map((r) => ({ ...r, id: `${key}:${r.id}` })));
    const learn = msg.learn;
    if (learn?.token) this.offerUndo({ verb: learn.verb, label: learn.label }, learn.token);
    else if (learn) this.setFlash({ learn: { verb: learn.verb, label: learn.label } }, LEARNED_FLASH_MS);
    else this.render();
  }

  private allRows(): FieldMatch[] {
    return [...this.engine.rows, ...[...this.frameRows.values()].flat()];
  }

  /**
   * The popup's Fill and the card's Fill again: sweep now, whatever the switch
   * says, and show the card. With the extension off this is the only way a page is
   * ever filled, so it also starts the watch — the user has asked for this page, and
   * a form that opens a moment later is part of what they asked for.
   */
  private async fillNow(): Promise<void> {
    await this.loadState();
    await this.loadDocs();
    this.wanted = true;
    this.running = true;
    this.engine.start();
    // A fresh look at everything still open, then anything new.
    this.engine.reconsider();
    this.engine.sweep();
    this.render();
    this.modal?.restore();
  }

  /* ---------------- Showing it ---------------- */

  /** The engine reported. A subframe passes it up; the top frame draws it. */
  private onReport(): void {
    if (!IS_TOP) { this.reportToTop(); return; }
    this.render();
  }

  private reportToTop(): void {
    if (this.frameTimer) return;
    this.frameTimer = setTimeout(() => {
      this.frameTimer = undefined;
      const learn = this.learnForTop;
      this.learnForTop = undefined;
      chrome.runtime.sendMessage({
        type: MSG.FRAME_REPORT,
        doc: this.doc,
        rows: this.engine.rows,
        ...(learn ? { learn } : {}),
      }).catch(() => {});
    }, FRAME_REPORT_MS);
  }

  /**
   * Whether to draw anything — the top frame's call, and the one place
   * `showActivePill` is read:
   *
   *   - the user asked, or the card already exists → it stays
   *   - the extension is on and `showActivePill` → the pill, on every page, so the
   *     user can always tell it is filling and learning
   *   - a queue tab → the pill, always: the queue is on it
   *   - something was filled → the pill
   *   - otherwise → nothing at all
   */
  private shouldShow(): boolean {
    if (!IS_TOP) return false;
    if (this.wanted || this.modal) return true;
    if (this.running && this.settings.fillAutomatically && this.settings.showActivePill) return true;
    if (this.queue.inQueue) return true;
    return this.allRows().some((r) => r.filled);
  }

  private render(): void {
    if (!this.shouldShow()) return;
    if (!this.modal) {
      this.modal = new FillerModal({
        onRerun: () => this.fillTab(),
        onNext: () => this.nextPosting(),
        onToggle: (on) => this.toggle(on),
        onClose: () => this.modal?.minimize(),
        onUndo: () => this.undo(),
        onStopQueue: () => this.stopQueue(),
        onLayoutChange: (layout) => { this.draggedLayout = layout; },
        onPillPlace: (place) => this.placePill(place),
      });
      if (!this.wanted) this.modal.minimize();
    }

    const rows = this.allRows();
    this.modal.render({
      siteName: hostOf(location.href),
      matches: rows,
      alreadyDone: this.alreadyDone,
      doneAt: this.doneAt,
      profileEmpty: this.profileEmpty(),
      on: this.settings.fillAutomatically,
      flash: this.flash,
      queue: this.queue.inQueue
        ? { active: !!this.queue.active, batchName: this.queue.batchName, progress: this.queue.progress ?? NO_PROGRESS }
        : undefined,
      layout: this.draggedLayout ?? this.settings.modalLayout,
      pill: pillPlacement(this.settings),
    });
    // Decided on every report, not when the card is made: the first sweep of a
    // page often fills nothing, and the form behind "Apply now" arrives later.
    if (this.settings.openCardWhenFilled && !this.autoOpened && rows.some((r) => r.filled)) {
      this.autoOpened = true;
      this.modal.restore();
    }
  }

  private profileEmpty(): boolean {
    const p = this.profile;
    return !Object.values(p.values).some((v) => v)
      && !(p.customFields ?? []).some((f) => f.value)
      && !this.cvFile && !this.coverFile;
  }

  private async recheckQueue(): Promise<void> {
    const state = await this.ask<QueueTabState>({ type: MSG.QUEUE_TAB });
    if (!state?.inQueue || this.queue.inQueue) return;
    this.queue = state;
    this.render();
  }

  private async refreshQueue(): Promise<void> {
    const state = await this.ask<QueueTabState>({ type: MSG.QUEUE_TAB });
    if (!state) return;
    if (!state.inQueue) {
      // Let go of — a Stop unmapped this tab, or the queue tab it came from closed:
      // no queue on the pill, no queue block, nothing more to watch. A paused page
      // that kept its pill only for the queue lets it go too.
      if (!this.queue.inQueue) return;
      this.queue = { inQueue: false };
      if (!this.running && !this.wanted) { this.dropCard(); return; }
      this.render();
      return;
    }
    this.queue = state;
    this.render();
  }

  /* ---------------- The card's actions ---------------- */

  /** Fill again, in every frame of the tab — an embedded form included. */
  private fillTab(): void {
    chrome.runtime.sendMessage({ type: MSG.FILL_TAB }).catch(() => void this.fillNow());
  }

  /**
   * The card's switch. Off is the popup's off: every tab on this browser stands
   * down, through the settings change (`onStorageChanged` → `pause`). This page is
   * the one that says so first.
   */
  /**
   * The pill was dragged and let go here. Kept on this browser for every page: the
   * other tabs hear the settings change and move theirs too. Held here at once, so
   * a render before the write lands does not put the pill back.
   */
  private placePill(place: PillPlace): void {
    this.settings = { ...this.settings, pillPlace: place };
    patchSettings({ pillPlace: place }).catch((e) => console.warn(LOG, 'could not keep the pill\'s place', e));
  }

  private toggle(on: boolean): void {
    if (!on) this.pausingHere = true;
    setFillingOn(on).catch((e) => console.warn(LOG, 'could not switch', e));
  }

  /**
   * Next →: mark this posting done; the background closes the tab and opens the
   * next. Refuses on a posting already done — there is nothing left for it to finish.
   */
  private nextPosting(): void {
    if (this.alreadyDone) return;
    chrome.runtime.sendMessage({ type: MSG.SESSION_SKIP, url: this.queue.url ?? location.href })
      .catch((e) => console.warn(LOG, 'skip failed', e));
  }

  /**
   * Stop the queue — from the card's queue block. Its tabs close, this one
   * included; the session's write to storage is what takes the queue off the pill
   * of the tabs it lets go of (an employer's form opened from one).
   */
  private stopQueue(): void {
    chrome.runtime.sendMessage({ type: MSG.SESSION_STOP }).catch((e) => console.warn(LOG, 'stop failed', e));
  }

  /* ---------------- Lesson hits ---------------- */

  private hitsInFlight = false;

  private countHits(ids: string[]): void {
    this.pendingHits.push(...ids);
    if (this.hitsTimer) return;
    this.hitsTimer = setTimeout(() => {
      this.hitsTimer = undefined;
      const batch = this.pendingHits.splice(0);
      this.hitsInFlight = true;
      void mutateLessons((list) => recordHits(list, batch))
        .then((list) => { this.lessons = list; })
        .catch((e) => console.warn(LOG, 'lesson hits not counted', e))
        .finally(() => { setTimeout(() => { this.hitsInFlight = false; }, 0); });
    }, HITS_FLUSH_MS);
  }

  /* ---------------- Helpers ---------------- */

  private async ask<T>(message: Message): Promise<T | undefined> {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch {
      return undefined;
    }
  }

  /**
   * Empty what was filled and start the report over. Reached only from the popup's
   * "Reset this page", where starting over is what the button is for — never from
   * the card, whose job is showing what was filled.
   */
  private reset(): void {
    this.bindChip?.hide();
    this.engine.reset();
    this.wanted = false;
    this.autoOpened = false;
    this.frameRows.clear();
    if (!IS_TOP) { this.reportToTop(); return; }
    this.dropCard();
    this.render();
  }
}

const controller = new Controller();
controller.init().catch((e) => console.error(LOG, 'init failed', e));
