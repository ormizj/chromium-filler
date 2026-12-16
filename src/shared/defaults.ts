import type { Profile, Settings, StoredState } from './types';
import { DEFAULT_MODAL_LAYOUT } from './modalLayout';

export const DEFAULT_PROFILE: Profile = {
  values: {},
  keywords: {},
  customFields: [],
};

export const DEFAULT_SETTINGS: Settings = {
  fillAutomatically: true,
  // On: every answer it remembers is named on the pill, with Undo beside it.
  learnFromTyping: true,
  learnTickBoxes: true,
  learnLongAnswers: true,
  // On: the chip appears only in the box the user is in, and only on a form.
  offerFieldMenu: true,
  // On: a part of the number in its own box is the one thing a whole number cannot fill.
  splitPhoneNumbers: true,
  // On: it does nothing until a Latin name is kept, and then it is what an English form wants.
  preferLatinNames: true,
  // On: a second copy of the CV is never what an employer wants; a false match only
  // leaves a box empty, with its row saying which file the page showed.
  skipFilesOnForm: true,
  // On: a second and a half is nothing beside a CV the site failed to take.
  waitBeforeUploads: true,
  // On: a page that jumps to its last box as it loads is one the user has to scroll
  // back up before they can read it.
  holdScrollWhileFilling: true,
  readWebComponents: true,
  fillDropdowns: true,
  // On: the extension reads every page while it is on, so it should say so.
  showActivePill: true,
  // Off: a pill in the corner says the page was filled without covering it.
  openCardWhenFilled: false,
  // On: a pill that covers a site's own button is one the user has to be able to move.
  movablePill: true,
  pillPlace: null,
  // On: filling is impossible inside a phone app, so this is the only setting under
  // which a queued posting can be filled at all.
  keepInBrowser: true,
  // Two: a phone cannot hold more job pages in memory, and on a laptop two tabs
  // is still one to work in and one loading behind it.
  sessionBatchSize: 2,
  queueCarriesOn: false,
  // On: a queue started with the switch off would open tabs that fill nothing.
  queueTurnsOn: true,
  // On: a queue put in a group is one the user wants in one place.
  queueKeepsGroup: true,
  openedTabsFinish: true,
  // On: a list of every posting ever finished buries this batch's.
  markStalePostings: true,
  modalLayout: DEFAULT_MODAL_LAYOUT,
  // On: it does nothing at all until a client is entered and an account
  // connected, so the first request is still one the user asked for.
  syncEnabled: true,
  // On: a change made here should reach the other browser without a press.
  syncAutomatically: true,
};

export const DEFAULT_STATE: StoredState = {
  profile: DEFAULT_PROFILE,
  lessons: [],
  jobUrls: [],
  settings: DEFAULT_SETTINGS,
};
