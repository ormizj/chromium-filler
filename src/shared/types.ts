/**
 * Core data model shared across content script, popup, options, and background.
 */

import type { ModalLayout } from './modalLayout';
import type { PillPlace } from './pillPlace';

/** Every user-profile field the filler knows how to place. `resume` is the CV file. */
export type FieldKey =
  | 'firstName'
  | 'lastName'
  | 'fullName'
  // The same three in Latin letters, for a user whose name is written in another
  // script — what an English form wants (`shared/nameScript.ts`).
  | 'firstNameLatin'
  | 'lastNameLatin'
  | 'fullNameLatin'
  | 'email'
  | 'phone'
  | 'phoneLocal'
  | PhonePartKey
  | 'linkedin'
  | 'github'
  | 'website'
  | 'portfolio'
  | 'address'
  | 'city'
  | 'state'
  | 'zip'
  | 'country'
  | 'coverLetter'
  | 'additionalInfo'
  | 'resume';

/**
 * The parts of a phone number some forms ask for in separate boxes. **Derived, never
 * stored**: each is read off `phone` and `phoneLocal` (`shared/phoneParts.ts`), so
 * none of them is a key of `Profile.values`.
 */
export type PhonePartKey =
  | 'phoneCountryCode'
  | 'phoneAfterCode'
  | 'phonePrefix'
  | 'phoneAfterPrefix'
  | 'phoneLocalPrefix'
  | 'phoneLocalSuffix';

/** Text-valued field keys the user keeps (everything except the CV file and the derived parts). */
export type TextFieldKey = Exclude<FieldKey, 'resume' | PhonePartKey>;

export interface Profile {
  /** Value for each built-in text field the user has provided. */
  values: Partial<Record<TextFieldKey, string>>;
  /**
   * Extra wordings for the built-in fields, on top of the keyword tables in
   * `fieldKeys.ts` — "Given name" for First name on the one board that says so.
   */
  keywords?: Partial<Record<FieldKey, string[]>>;
  /** The fields the user made — see `CustomField`. */
  customFields?: CustomField[];
}

/**
 * The documents that can be uploaded to a form. Both are device state — see
 * `cvStore.ts`. The cover letter is *also* a `TextFieldKey`: a site takes it as
 * a file or as prose, and the user may supply either or both.
 */
export type DocKind = 'resume' | 'coverLetter';

/**
 * A document as `chrome.storage.local` holds it, base64 and all — which is also
 * exactly how sync carries it (`syncUnits.ts`).
 */
export interface StoredDoc {
  name: string;
  type: string;
  dataBase64: string;
  /** When this file was uploaded (`setDoc`). Absent on a file stored before 0.2.1. */
  uploadedAt?: number;
}

/** A stored document, kept in chrome.storage.local (base64-encoded bytes) plus its metadata. */
export interface CvFile {
  name: string;
  type: string;
  /** Raw file bytes. */
  data: ArrayBuffer;
  /** When it was uploaded — or, for an older file, when it last changed. */
  uploadedAt?: number;
}

/**
 * A field the user defined themselves, for the questions the built-in twenty-one do
 * not cover — "Years of experience", "Do you need sponsorship?", a salary figure.
 *
 * It is matched by its `keywords`: whole phrases compared against what an input
 * asks (`shared/questionText.ts`), the user's own wording rather than a regex. The
 * label of a field the user made counts as a keyword too, so a field named "Notice
 * period" answers a box labelled "Notice period" with nothing else configured.
 *
 * A field can also be an answer the extension *remembered* from a page (`learned`):
 * the user answered a question nothing else held, and the answer was kept for that
 * question (`learning.ts`). Its lessons say which questions it fills.
 */
export interface CustomField {
  /** `c_` + random — never a `FieldKey`, so the two id spaces cannot meet. */
  id: string;
  label: string;
  /**
   * How the value is edited in Options. Filling does not branch on it: a `yesNo`
   * value is the text "Yes" or "No", which a `<select>`, a radio group or a
   * checkbox each know how to take.
   */
  kind: CustomFieldKind;
  value: string;
  /** Extra question wordings this field answers, beyond its label. */
  keywords: string[];
  /**
   * Remembered from an answer on a page, not made in Options. Its `label` is the
   * question it was learned from — a name, **never a wording**: a remembered answer
   * called "Name" must not fill every box that says "name" (`keywordMatch`). It fills
   * the questions its lessons name, and its value follows the latest answer typed
   * over it — unlike a field the user made, which a page never changes.
   */
  learned?: true;
  /** When it was added — Options lists answers newest first. Absent on older fields. */
  createdAt?: number;
}

/** `choices`: the answer to a group of tick boxes — one choice per line. */
export type CustomFieldKind = 'text' | 'longText' | 'yesNo' | 'choices';

/**
 * What a report row or a lesson can point at: one of the built-in fields, or one
 * the user made. Custom ids always start with `c_`.
 */
export type FieldId = FieldKey | string;

/** What kind of control an input is, as far as matching and filling care. */
export type InputKind =
  | 'text' | 'email' | 'tel' | 'url' | 'number' | 'date'
  | 'textarea' | 'select' | 'radio' | 'checkbox' | 'file' | 'editable'
  /** A button that opens a list to pick one from — a dropdown the site drew (`isListButton`). */
  | 'listbox'
  /** Tick boxes sharing a name: one question, any number of answers ("select all that apply"). */
  | 'checkboxes';

/**
 * What identifies one input well enough to recognise it again — on this page and
 * on any other site that asks the same question the same way.
 *
 * Only the parts a lesson actually needed are stored (`shared/inputSignature.ts`
 * adds them strongest-first until exactly one input on the page matches), and a
 * lesson matches an input only when *every* stored part is equal. That is the
 * whole collision rule: a lesson taught on "Name" under "Reference 1" carries the
 * section, so it can never fill the "Name" under "Reference 2".
 */
export interface InputSignature {
  /** The normalized question — see `fingerprint` in questionText.ts. */
  question: string;
  kind: InputKind;
  /** Normalized `name` attribute, when the page gave one that looks stable. */
  name?: string;
  /** The nearest legend or heading above the input, normalized. */
  section?: string;
  /** For a select or radio group: its option labels, normalized and joined. */
  options?: string;
  /** Last resort: which of several otherwise-identical inputs, in page order. */
  index?: number;
  /**
   * Only for an input the page says nothing about — no question, no usable name.
   * A lesson keyed on "an unlabelled text box" alone would match one on every site
   * in the world, so it is pinned to the host it was taught on. Never set when the
   * input has words of its own: those lessons are global.
   */
  host?: string;
}

/** What a lesson says an input is. */
export type LessonTarget = { field: FieldId } | { ignore: true };

/**
 * Something the user taught the extension about one input. Global — a lesson is
 * keyed on the input, never on the site, so it applies wherever that input turns up.
 */
export interface Lesson {
  id: string;
  signature: InputSignature;
  target: LessonTarget;
  /** The question as the page worded it, for Options — the signature is normalized. */
  label: string;
  /** Where it was taught, for Options only. Never part of matching. */
  taughtOn?: string;
  createdAt: number;
  /** How many pages it has filled since. */
  hits: number;
  /** Picked by the user in the field chip — what the chip's menu lists as recent. */
  chosen?: true;
}

/**
 * What the extension just learned from an answer, as the pill and the card name it
 * for a moment, with an Undo beside it: an answer remembered (or a question linked to
 * one of the user's values), an answer it had remembered updated, or a question left
 * to the user. Worded in `labels.ts`.
 */
export type LearnVerb = 'remembered' | 'updated' | 'wontFill';

export interface LearnNote {
  verb: LearnVerb;
  /** The answer's name — or, for `wontFill`, the question's. */
  label: string;
}

export type MatchConfidence = 'high' | 'low' | 'none';
/**
 * How an input was recognised: a lesson the user taught, the built-in heuristics,
 * a keyword the user wrote, or not at all.
 */
export type MatchSource = 'lesson' | 'heuristic' | 'keyword' | 'none';

/**
 * One row of the review report: one input on the page, and what became of it.
 *
 * A row per *input*, not per profile field. The report used to list the fields
 * the profile could supply and say which of them the page had; now it lists what
 * the page asks and says which of them the extension could answer — which is the
 * only shape in which "this question was not recognised, teach it" can be a row.
 */
export interface FieldMatch {
  /** Stable for the life of the page — the row's handle for every callback. */
  id: string;
  /** What the input asks, as the page words it (not normalized). */
  question: string;
  kind: InputKind;
  /** The field it was matched to. Absent: not recognised — answered by hand, it may be learned. */
  field?: FieldId;
  /** That field's name, for display — a custom field carries its own. */
  fieldLabel?: string;
  source: MatchSource;
  confidence: MatchConfidence;
  /** The value that was (or would be) filled, for display. */
  valueToFill?: string;
  filled: boolean;
  required: boolean;
  /** Joined the report after the first sweep — a form that appeared later. */
  later?: boolean;
  /**
   * Recognised, and left alone because the input already held a value — typed by
   * the user, restored by the browser or set by the site. Counts as done.
   */
  kept?: boolean;
  /** Learned on this page a moment ago, from what the user typed — tagged "Learned". */
  learned?: boolean;
  /**
   * The user answered it themselves — whatever is in the box now is theirs. Counts
   * as done: a question the user filled in needs nothing more from anyone.
   */
  answered?: boolean;
  /**
   * The profile had nothing for this detail, and took the first answer the user typed
   * here — tagged "Saved". Never a detail that held a value.
   */
  saved?: boolean;
  /**
   * An upload for a document already attached once on this page — left empty, because
   * a site that re-draws its upload box after taking the file would otherwise be sent
   * the same file again, and again. Counts as done.
   */
  attachedOnce?: boolean;
  /**
   * …because the page already showed the document by name when we went to attach it
   * — the site had it before us (`settings.skipFilesOnForm`). Set with `attachedOnce`.
   */
  shownOnForm?: boolean;
  /**
   * An upload whose `accept` does not take the document — what it does take, in a few
   * words (`acceptList`). Never handed the file: the site would refuse it ("this input
   * does not support…"). Left for the user, so a box that does take it still can.
   */
  refused?: string;
  /** A lesson says to leave this question alone. Stays in place, needs nothing. */
  ignored?: boolean;
}

/**
 * A posting is waiting (`new`) or finished (`done`). Nothing else: the extension
 * never submits, so it cannot tell "applied" from "skipped" from "looked and
 * moved on" — `done` is the user's own word, set by closing a queue tab,
 * by Skip, or by hand in Options. Never by a timer
 * or a heuristic. Earlier builds' six statuses are mapped on read
 * (`LEGACY_STATUS` in `jobUrls.ts`).
 */
export type JobUrlStatus = 'new' | 'done';

/**
 * A status as it appears in the log — deliberately *open*, and the openness is
 * load-bearing for sync.
 *
 * Two things widen it beyond `JobUrlStatus`:
 *
 * `'deleted'` is a tombstone. Sync merges two databases by unioning their logs,
 * and a union can only grow, so a removed posting would come back on the next
 * sync. Recording the removal as another timestamped event means it needs no
 * special merge rule — it wins if it is newest, and a later un-delete beats it.
 * It is never rendered as a status; a tombstoned entry is simply not shown.
 *
 * `(string & {})` — which keeps literal autocomplete while accepting any string
 * — is forward compatibility, and it can only be bought *now*. A peer running a
 * newer build may log a status this one has never heard of, and whether that
 * survives is decided by code in the *older* build, which is frozen the moment
 * it is installed. So an unrecognised status is carried through the log
 * untouched rather than validated away, and `npm run typecheck` fails on any
 * consumer that assumes the set is closed.
 */
export type JobLogStatus = JobUrlStatus | 'deleted' | (string & {});

export interface JobStatusEvent {
  status: JobLogStatus;
  at: number;
  /**
   * On a `new` event only: the batch this add joined, when that is not the add's own
   * moment (`at`). A batch's id is the time of its first add, so the event that
   * starts a batch carries nothing extra; a later add into it says which (`batchOf`).
   */
  batch?: number;
}

export interface JobUrlEntry {
  id: string;
  /** The job URL — the unique key for the database. */
  url: string;
  note?: string;
  /**
   * The current status — a *cache* of `history`, which is the truth. Sync
   * re-derives it from the merged log, so it is safe for a build that does not
   * recognise the newest event to render it plainly and move on: the log still
   * carries it, and a build that does understand it will derive the same value.
   */
  status: JobLogStatus;
  addedAt: number;
  updatedAt: number;
  /** Full status-transition log (most recent last). */
  history: JobStatusEvent[];
}

export interface JobUrlStats {
  total: number;
  new: number;
  /** Done, in the batch the latest queue ran or a newer one (see `jobView`). */
  done: number;
  /** Done, in a batch older than the one the latest queue ran. */
  stale: number;
}

/** Re-exported so `types.ts` stays the one import for the data model. */
export type { ModalLayout } from './modalLayout';

export interface Settings {
  /**
   * Fill every page as it loads, and every input that appears on it afterwards —
   * and learn from what the user types there.
   *
   * The engine runs on every site — there is no per-site setup any more — so this is
   * the one switch over all of it: the popup's switch and the card's both write it
   * (`setFillingOn`). Off, nothing is filled, learned or drawn until the popup's
   * Fill is pressed on a page. Stays on this browser (`LOCAL_SETTINGS`): pausing
   * the laptop is not pausing the phone.
   */
  fillAutomatically: boolean;
  /**
   * Remember what the user answers: next time, the same question gets what they left
   * in it — one of their values, or an answer kept for that question. A saved detail
   * is never overwritten from a page; an empty one takes the first answer. See
   * `learning.ts`.
   */
  learnFromTyping: boolean;
  /**
   * Remember tick boxes too: a lone one for its exact question (ticked is Yes; our tick
   * taken off is left off), and a group's ticked boxes as one answer. Read in one place:
   * `learningPolicy` — and the Controller asks it whether to take a group at all.
   */
  learnTickBoxes: boolean;
  /**
   * Remember long answers too — text areas, rich text, anything past a short answer —
   * except an edit of our fill of a saved long detail. Read in one place: `learningPolicy`.
   */
  learnLongAnswers: boolean;
  /**
   * Clicking into a box offers a small field chip beside it — "Phone (local) ▾",
   * "Set field ▾" — whose menu says what fills that box: one of the values the user
   * keeps, or nothing. See `content/bindChip.ts`.
   */
  offerFieldMenu: boolean;
  /**
   * Read a phone number a form asks for in parts — a dial-code list and the rest, a
   * prefix and the rest, a US area code, exchange and line — and fill each box with
   * its part of the user's number (`shared/phoneParts.ts`). Off, those boxes are read
   * as before. Read in one place: the Controller's `splitPhones`.
   */
  splitPhoneNumbers: boolean;
  /**
   * A box that just says "First name" (or last, or full) and asks in Latin letters
   * takes the Latin spelling of the name, when the profile keeps one; a box asked in
   * another script takes the name as written. Off, such a box always takes the name
   * as written. Read in one place: the Controller's `latinNames`.
   */
  preferLatinNames: boolean;
  /**
   * Before attaching the CV or the cover letter, look for its file name on the page:
   * a page that shows it already has it — a draft the site kept, a page reloaded after
   * the upload, a file attached by hand — and no box on it gets it again, nor after
   * the user removes it. Off, only what this page load attached itself counts. Read in
   * one place: the Controller's `skipFilesOnForm`.
   */
  skipFilesOnForm: boolean;
  /**
   * Hold the CV and cover letter back until the page has loaded and been still for a
   * moment: an upload widget may not be ready when the page first shows it (Greenhouse
   * fetches each box's upload target after it mounts), and a file handed over before
   * then fails on the site's side. Read in one place: the Controller's
   * `waitBeforeUploads`.
   */
  waitBeforeUploads: boolean;
  /**
   * Keep the page where the user left it while the extension fills it: after each
   * write, put the window's scroll back if the site scrolled to the box (a focus
   * handler, a dropdown opening) and the user did not scroll meanwhile. Read in one
   * place: the Controller's `holdScroll`.
   */
  holdScrollWhileFilling: boolean;
  /**
   * Read the forms inside web components — the shadow roots some application forms
   * are built from (SmartRecruiters, UI5, Shoelace), invisible to an ordinary look at
   * the page. Read in one place: the Controller's `webComponents`.
   */
  readWebComponents: boolean;
  /**
   * Work the dropdowns a site drew instead of a native list — a button that opens a
   * list, a box that suggests as it is typed in, a box with a list of its own: open
   * it, pick the one choice the value means, and check it took. Off, such a box is
   * typed into as text and a list button is left alone. Read in one place: the
   * Controller's `dropdowns`.
   */
  fillDropdowns: boolean;
  /**
   * Keep the pill on every page while the extension is on, so the user can always
   * see that it is filling and learning — not only once something was filled.
   */
  showActivePill: boolean;
  /**
   * Open the review card expanded, once, on a page where something was filled.
   * Off by default: the card then waits folded to its pill, because a card over a
   * shop's checkout, opened because its address form was filled, is the extension
   * talking over a page nobody asked it about.
   */
  openCardWhenFilled: boolean;
  /**
   * The page pill can be dragged anywhere and, let go, sticks to the nearer left or
   * right edge at that height — like a floating button in an app. The spot is
   * `pillPlace`. Off, the pill stays in its corner. Read in one place:
   * `pillPlacement` in `shared/pillPlace.ts`.
   */
  movablePill: boolean;
  /**
   * Where the user left the page pill — its side and its height as a fraction of
   * the window — or `null` for the stylesheet's corner. Written by a drop on any
   * page. Stays on this browser (`LOCAL_SETTINGS`): a phone and a laptop want
   * different spots.
   */
  pillPlace: PillPlace | null;
  /**
   * Only ever open a queued link as a web page — never let one hand off to a phone
   * app. An `intent://` entry is opened at the `browser_fallback_url` it carries;
   * one with no web address at all is not opened. Off hands the link over as
   * written, for someone who would rather finish in the app.
   *
   * Read in exactly one place — `navigableUrl` in `shared/appLink.ts`.
   */
  keepInBrowser: boolean;
  /**
   * How many job tabs a queue keeps open at once (the name predates batches — it is
   * not one). The queue refills back up to this number as you finish each one, so a
   * 60-link batch never becomes 60 tabs. Lower it to 1–2 on mobile.
   */
  sessionBatchSize: number;
  /**
   * When the batch a queue was started on has nothing left waiting, carry on with
   * the next batch that has — the one Start would offer next — instead of ending.
   * Off by default: one Start, one batch. Read only by `carryOnBatch`.
   */
  queueCarriesOn: boolean;
  /**
   * Starting a queue while the switch (`fillAutomatically`) is off turns it on for
   * the queue, and back off once the queue is over — it ended, and the last tab it
   * opened (an employer's form opened from one included) has closed. A queue tab that fills nothing is not a queue. The switch is
   * left alone when it was already on. Read in one place: `fillingForQueue` in
   * `background/session.ts`.
   */
  queueTurnsOn: boolean;
  /**
   * A posting the queue opens joins the browser tab group the queue is in: the one
   * Start was pressed from, or the one its tabs were put into since. Read in one
   * place: `queueGroup` in `background/session.ts`.
   */
  queueKeepsGroup: boolean;
  /**
   * Closing a tab that Postings → Open all new opened marks its posting done, as
   * closing a queue tab does. Read in one place: `finishesOpenedTabs` in
   * `background/session.ts`.
   */
  openedTabsFinish: boolean;
  /**
   * Show done postings in a batch older than the one the latest queue ran as
   * **Stale**, with a filter of their own (Options → Queue → Postings) and Remove
   * stale. A view only: nothing is stored differently. Read only by `staleBefore`.
   */
  markStalePostings: boolean;
  /**
   * Where the review card sits, and how big it is, on desktop.
   *
   * The simulator in Options → Settings is the only thing that writes it: dragging
   * or resizing the card on a page moves it for that page alone, because a nudge to
   * see the field underneath is not a preference.
   * Ignored under 640px, where the card is a full-width bottom sheet.
   * See `shared/modalLayout.ts` — every read is clamped to the viewport.
   */
  modalLayout: ModalLayout;
  /**
   * Keep this browser in step with another through a Google Drive folder only this
   * extension can see: the job list, the profile, the custom fields, the lessons,
   * the CV and cover letter, and every setting not in `LOCAL_SETTINGS`.
   *
   * On by default. That does not make a request on its own: nothing is sent until
   * the user enters an OAuth client in Options → Sync and presses Connect.
   * Stays on this browser (`LOCAL_SETTINGS`).
   */
  syncEnabled: boolean;
  /**
   * Sync by itself: a few seconds after anything that syncs changes here, and when
   * Options opens — on top of Sync now and the sync at browser start. Off, only
   * those two run. Never confirms the first merge on its own. Stays on this browser
   * (`LOCAL_SETTINGS`); read in one place, `syncIfReady` in `background/sync.ts`.
   */
  syncAutomatically: boolean;
}

/** Everything persisted in chrome.storage.local (the CV bytes are stored separately, also in chrome.storage.local). */
export interface StoredState {
  profile: Profile;
  lessons: Lesson[];
  jobUrls: JobUrlEntry[];
  settings: Settings;
}
