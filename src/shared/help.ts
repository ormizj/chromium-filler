/**
 * The one place the extension explains itself.
 *
 * Every surface that answers "what is this?" — the Settings toggles, the Help
 * tab, the review card's `?` — renders from this catalog. Written once, so the
 * words cannot drift apart between the card and the page that documents it.
 *
 * `SETTINGS_HELP` is `Record<keyof Settings, …>`: adding a setting fails
 * `npm run typecheck` until it has an explanation here.
 *
 * Style rules for the copy: address the user ("you"), say what the thing does
 * before what it is called, and prefer a concrete example to a definition.
 */

import type { Settings } from './types';
import type { LocalSetting, SyncDomain } from './syncUnits';

export interface HelpEntry {
  /** Heading shown above the explanation. */
  title: string;
  /** Plain-English "what this is", one to three sentences. */
  body: string;
  /**
   * A one-line form, for places that are a key rather than an explanation — the
   * options settings rows, where the reference puts a caption under every title.
   * The full `body` stays one tap away behind that row's `?`.
   */
  short?: string;
  /** "You need this when …" — whether to bother with it at all. */
  when?: string;
  /** A concrete value, shown in monospace. */
  example?: string;
}

/**
 * An entry with per-row lines — what `ui/help.ts` renders as a list under the
 * body. Nothing in the catalog uses rows today; the type stays because the
 * renderer is shared with the options page's reference tables.
 */
export interface GroupHelp extends HelpEntry {
  rows?: Array<{ label: string; body: string; example?: string }>;
}

/* ---------------- Behavior settings ---------------- */

export const SETTINGS_HELP: Record<keyof Settings, HelpEntry> = {
  fillAutomatically: {
    title: 'Fill and learn on this browser',
    short: 'Every page is filled as it loads, and what you type is learned.',
    body: 'Every input on every page goes past the extension. The ones it recognises are '
      + 'filled as the page loads — and when more appear, because you pressed “Apply now” '
      + 'or moved to the next page of a form, those are filled too. A box that already '
      + 'has something in it is never touched, and neither is one you have typed in. '
      + 'Login and sign-up forms, search boxes and card details are always left alone. '
      + 'This is the same switch as the one in the popup and on the card.',
    when: 'Turn it off while you are not applying for anything; press Fill in the popup to fill one page anyway.',
  },
  learnFromTyping: {
    title: 'Remember what you answer',
    short: 'Next time a question is asked, it gets the answer you gave it.',
    body: 'When you answer a question on a form and leave the box, the answer is remembered '
      + 'for that question, on every site: one of your details if it is one (your email in '
      + '“Preferred contact”), or a new answer of its own (“1 month” for “Notice period”). The '
      + 'pill says what it remembered, with an Undo. A detail you left empty takes your first '
      + 'answer, but one you have saved is never changed from a page — typing over it gives '
      + 'that question its own answer instead. An answer it remembered follows the next one '
      + 'you give. Tick boxes and long answers follow their own two settings. Nothing typed on '
      + 'a page where it recognised nothing is kept. New answers it remembered are under Profile → Your '
      + 'answers; the questions it linked to your details, and the ones it leaves to you, are on '
      + 'the Questions tab.',
    when: 'Turn it off to keep it from remembering anything new.',
  },
  learnTickBoxes: {
    title: 'Remember tick boxes',
    short: 'A box you tick is ticked again where the same question is asked.',
    body: 'A tick box is remembered for its own question, word for word — never because another '
      + 'box also said yes. Tick “I can work weekends” and the next form asking exactly that has '
      + 'it ticked; untick a box that was ticked for you and it is left unticked next time. A '
      + 'group of boxes (“Which languages do you speak?”) keeps the boxes you ticked, as one '
      + 'answer under Profile → Your answers. Consent boxes are remembered like any other: you '
      + 'still submit the form yourself.',
    when: 'Turn it off if you would rather tick every box yourself.',
  },
  learnLongAnswers: {
    title: 'Remember long answers',
    short: 'A paragraph you write is offered again where the same question is asked.',
    body: 'An answer written in a big box — “Why do you want to work here?”, a short bio — is '
      + 'remembered for that question, like a short one, and is under Profile → Your answers to '
      + 'read and change. Editing your cover letter or additional information after it was filled '
      + 'is not remembered: that is the letter tailored for one employer, and your saved one stays '
      + 'as it is.',
    when: 'Turn it off if your long answers are different for every employer.',
  },
  offerFieldMenu: {
    title: 'Show a field menu in the box you click',
    short: 'A chip beside the box lets you pick which of your details goes in it.',
    body: 'When you click into a box on a form, a small chip appears beside it saying what '
      + 'fills it — “Phone (local) ▾”, or “Set field ▾” for a question it did not know. '
      + 'Press it to choose one of your details for that box — the ones you chose last are '
      + 'at the top — or “Something else…” to answer it yourself. '
      + 'It remembers the choice on every site that asks the same question, and fills the '
      + 'box straight away if it is empty — it never writes over something you typed. '
      + 'The chip only appears on pages where it recognised something, so a chat or a '
      + 'search box elsewhere is left alone.',
    when: 'Turn it off if you would rather it only remembered what you type.',
  },
  splitPhoneNumbers: {
    title: 'Fill phone numbers split across boxes',
    short: 'A dial code, a prefix or an area code in its own box gets just that part.',
    body: 'Some forms ask for your number in pieces: a list of dial codes and then the '
      + 'number, a prefix like 054 and then the rest, or three boxes for 555 · 123 · 4567. '
      + 'Each box gets its part, read off the two numbers in your profile — nothing extra '
      + 'is saved. A number is split where you put spaces or dashes in it; one written as '
      + 'a single run of digits is split only where the numbering plan leaves no doubt '
      + '(US and Israeli numbers). A box too short for what would go in is left empty, '
      + 'never cut short.',
    when: 'Turn it off if a form’s number boxes are read wrongly; the field menu can still '
      + 'set any one of them.',
  },
  preferLatinNames: {
    title: 'Use your Latin name on English forms',
    short: 'A box that just says “First name” gets the spelling that matches the form.',
    body: 'If you keep your name in Latin letters as well as in its own script, a box that '
      + 'just says “First name”, “Last name” or “Full name” gets the Latin spelling when the '
      + 'question is in Latin letters, and your name as written when it is in another script. '
      + 'A box that says “in English” or “Latin” always gets the Latin spelling. Without a '
      + 'Latin name kept, nothing changes.',
    when: 'Turn it off if English forms should get your name as written.',
  },
  skipFilesOnForm: {
    title: 'Don’t attach a file twice',
    short: 'If the page already shows your CV or cover letter by name, it is not attached again.',
    body: 'Your CV and cover letter go into an upload at most once per page: once one is in, '
      + 'no other box on the page gets it, and if you remove it, it is not put back. With this '
      + 'on, the page itself is asked first — if it already shows your file by name, as a site '
      + 'does after it takes one (a draft it kept, a page reloaded after the upload, a file you '
      + 'attached yourself), the file is not attached again. The row in the review says which '
      + 'file the page showed. The field menu can still attach it to any box.',
    when: 'Turn it off if a site shows the name of a file it does not really have, and the '
      + 'upload is left empty.',
  },
  waitBeforeUploads: {
    title: 'Wait for the page before attaching files',
    short: 'Your CV and cover letter go in once the page has finished loading.',
    body: 'Some sites set up their upload boxes a moment after the page appears. A file '
      + 'attached before that fails on the site’s side, with an error such as “Cannot read '
      + 'properties of undefined”. With this on, your CV and cover letter wait until the page '
      + 'has loaded and been still for a second and a half — a few seconds at most — while '
      + 'everything else is filled at once. A file you pick from the field menu goes in '
      + 'straight away.',
    when: 'Turn it off if your files should go in the moment the page shows the box.',
  },
  holdScrollWhileFilling: {
    title: 'Keep the page still while filling',
    short: 'The page stays where you are while boxes further down are filled.',
    body: 'Some sites scroll a box into view the moment something is typed into it, or '
      + 'scroll a list into view as it opens. Filled from top to bottom, such a page used to '
      + 'end at its last box, right after it loaded. With this on, the page is put back where '
      + 'it was after each box is filled — unless you scrolled, pressed or typed in the '
      + 'meantime, which always wins.',
    when: 'Turn it off if a site needs to scroll as it is filled, and the page should follow it.',
  },
  readWebComponents: {
    title: 'Read forms built from web components',
    short: 'Boxes inside a site’s own components are filled and learned from too.',
    body: 'Some application forms are built from web components, whose boxes sit inside the '
      + 'component, out of sight of an ordinary look at the page. With this on, the extension '
      + 'looks inside them as well: their boxes are filled, named and learned from like any '
      + 'other. Its own card and chips are never looked into.',
    when: 'Turn it off if a site’s own widgets start getting filled where they should not be.',
  },
  fillDropdowns: {
    title: 'Pick from a site’s own lists',
    short: 'Lists a site drew itself are opened and the right choice picked, as you would.',
    body: 'Many forms draw their own lists instead of the browser’s: a button that opens a list '
      + 'of countries, a box that suggests places as you type. With this on, such a list is opened '
      + 'and the one choice your detail means is picked — “Israel” for +972, your country by any of '
      + 'its names — and the list is checked to show it. If no one choice fits, the box is left as '
      + 'it was and the review says so; pick it yourself and it is remembered for next time.',
    when: 'Turn it off if a site’s list opens and closes on its own while the page is filled.',
  },
  showActivePill: {
    title: 'Show the pill on every page',
    short: 'A small pill in the corner says filling is on, even where nothing was filled.',
    body: 'While the extension is on, a small pill sits in the corner of every page saying '
      + 'so — “On · learning” — and how much it filled. Press it to see the report, or to '
      + 'turn the extension off. With this off, the pill appears only on pages where '
      + 'something was filled.',
    when: 'Turn it off if you would rather see it only where it did something.',
  },
  openCardWhenFilled: {
    title: 'Open the review when a page is filled',
    short: 'The full card opens, not just the pill, wherever something was filled.',
    body: 'When the extension fills something on a page, the review card opens by itself, '
      + 'listing every question and what went in. With this off it waits folded to a '
      + 'small pill in the corner — press it to see the same card. Pages where nothing '
      + 'was filled get neither.',
    when: 'Turn it on if you want to check every fill as it happens.',
  },
  movablePill: {
    title: 'Move the pill by dragging it',
    short: 'Drag the pill anywhere and it sticks to the nearer side of the window.',
    body: 'When the pill covers something on a page, drag it out of the way. Let go and it '
      + 'slides to the nearer side of the window — left or right — at the height you left it, '
      + 'and stays there on every page in this browser until you move it again. A press that '
      + 'does not move still opens the review. With this off, the pill goes back to its corner.',
    when: 'Turn it off if you drag the pill by accident.',
  },
  pillPlace: {
    title: 'Where the pill sits',
    body: 'The side of the window the pill was last dragged to, and how far down. Set by '
      + 'dragging the pill on any page; kept on this browser only.',
  },
  keepInBrowser: {
    title: 'Keep queued links in the browser',
    short: 'A queued link never opens a phone app.',
    body: 'Some job links are app links rather than web links, and opening one hands the '
      + 'posting to a phone app, where nothing can be filled. With this on, a link that '
      + 'has a web address hidden inside it is opened at that address instead, and one '
      + 'with no web address at all is not opened.',
    when: 'Turn it off only if you would rather finish those applications in the app.',
  },
  queueTurnsOn: {
    title: 'Turn filling on for a queue',
    short: 'Starting a queue while filling is paused turns it on until the queue is over.',
    body: 'If the on/off switch is off when you start a queue, starting it turns the switch '
      + 'on, so the queue’s tabs are filled. Once the queue is over — it ran out, or you '
      + 'stopped it — and the last tab it opened has closed, an employer’s form opened from '
      + 'one included, the switch goes back off. If it was already on, it is left on.',
    when: 'Turn it off if a paused extension should stay paused, queue or not.',
  },
  queueKeepsGroup: {
    title: 'Keep the queue in its tab group',
    short: 'Postings open in the tab group the queue is in.',
    body: 'Start a queue from a tab that is in a tab group, or put the queue’s tabs into one '
      + 'while it runs, and every posting it opens after that joins the same group. Moving '
      + 'one tab out changes nothing; move them all and the queue goes with them. The '
      + 'browser removes a group when its last tab closes, so if you close the only tab in '
      + 'it, the next posting opens outside any group.',
    when: 'Turn it off to have postings open as ordinary tabs.',
  },
  openedTabsFinish: {
    title: 'Closing an opened posting marks it done',
    short: 'A tab that Open all new opened marks its posting done when you close it.',
    body: 'Postings → Open all new opens each waiting posting in a tab of its own, outside '
      + 'the queue. With this on, closing one of those tabs marks its posting done, just as '
      + 'closing a queue tab does. The Undo beside Open all new closes the tabs it opened '
      + 'without marking anything done, and sets back to New any you had already closed.',
    when: 'Turn it off to mark those postings done yourself.',
  },
  markStalePostings: {
    title: 'Set older batches apart',
    short: 'Done postings in batches older than your latest queue’s are shown as Stale.',
    body: 'Starting a queue on a batch draws a line. Done postings in that batch, or a newer '
      + 'one, are Done; done postings in older batches are Stale, with a filter of their own. '
      + 'Nothing about a posting changes — it is only how the list is shown — and Remove '
      + 'stale clears them out in one press, with an Undo.',
    when: 'Turn it off to see every finished posting as Done.',
  },
  sessionBatchSize: {
    title: 'Tabs at once',
    body: 'How many job tabs a queue keeps open. Finishing one — skipping it or closing it — '
      + 'opens the next, so 60 links never become 60 tabs.',
    when: 'Keep it at 1–2 on a phone, where more job pages will not fit in memory.',
  },
  queueCarriesOn: {
    title: 'Carry on to the next batch',
    short: 'When the batch you started is done, the queue goes on to the next one.',
    body: 'A queue runs one batch. With this on, when nothing in it is left to open, the queue '
      + 'carries on with the batch Start would offer next — the newest other batch with '
      + 'postings waiting — instead of ending.',
    when: 'Turn it on to work through everything waiting in one go.',
  },
  modalLayout: {
    title: 'Card size & position',
    short: 'Drag the card in the frame below to set where it opens and how big it is.',
    body: 'Where the review card sits on screen and how big it is. Drag the card to move it; '
      + 'drag its top-left corner to resize it, or its left or top edge to resize one way only. '
      + 'Edges snap to the screen edge and to the default gutter, and an edge that has run out '
      + 'of room lights up — clay against the screen, amber at the smallest usable size. With '
      + 'the keyboard, focus the card and use the arrow keys (hold Shift for 10px); focus a '
      + 'handle to resize with them instead. The frame is your screen to scale — the display '
      + 'less your browser’s tab strip, address bar and bookmarks bar, measured when this page '
      + 'loaded — so resizing this window does not change it. Preview at full size draws the '
      + 'card in this window, so in a window smaller than your screen it is clamped to fit. '
      + 'Dragging or resizing the card on a page moves it for that page only and leaves this '
      + 'default alone. Desktop only: at 640px wide and under, the card is always a full-width '
      + 'bottom sheet, so on a phone the frame stands in for a desktop screen.',
  },
  syncEnabled: {
    title: 'Sync this browser',
    short: 'This browser and your others stay the same — everything listed under “What syncs”.',
    body: 'Keeps the whole extension the same in two browsers: your job list, your '
      + 'details, your answers and the questions they fill, your CV and cover letter, and '
      + 'your settings — all of it listed under “What syncs”, along with the few things '
      + 'that stay on each browser. Both browsers connect to the same Google account, and '
      + 'the data is kept in a folder there that only this extension can see. Neither side '
      + 'overwrites the other: the two are combined, and where both changed the same thing '
      + 'the more recent change wins. It runs when you press Sync now, once when the '
      + 'browser starts, and — with “Sync automatically” on — a few seconds after you '
      + 'change anything that syncs, and when you open Options. Never on a timer.',
    when: 'You fill applications from more than one computer, or a computer and a phone.',
  },
  syncAutomatically: {
    title: 'Sync automatically',
    short: 'It syncs a few seconds after a change here, and when Options opens.',
    body: 'A few seconds after anything that syncs changes on this browser — a profile '
      + 'value, a setting, a lesson, your CV, a posting finished — it syncs by itself, and '
      + 'it syncs again when you open Options, so the other browser’s changes come in. '
      + 'Sync now still works whenever you want it. It never combines two different '
      + 'profile emails by itself — that waits for you to press Combine anyway.',
    when: 'Turn it off to sync only when you press Sync now (and once at browser start).',
  },
};

/* ---------------- What syncs ---------------- */

/** One line of the Sync tab's "What syncs" list. */
export interface ScopeLine {
  title: string;
  detail: string;
}

/**
 * The synced side of the list, one line per family of synced data. Keyed on
 * `SyncDomain` — the families `syncUnits.ts` sorts every synced value into — so a
 * new kind of synced data fails `npm run typecheck` until it is described here,
 * and the list cannot quietly fall behind what actually leaves the browser.
 *
 * `settings` is the heading; the settings themselves are listed under it by their
 * `SETTINGS_HELP` titles, generated from `SYNCED_SETTINGS`.
 */
export const SYNC_SCOPE_TEXT: Record<SyncDomain, ScopeLine> = {
  jobs: {
    title: 'Your job list',
    detail: 'Every posting — new or done, and the batch it is in — the batch your latest queue ran, '
      + 'and the batch new links go into.',
  },
  profile: { title: 'Your details', detail: 'Everything filled in under Profile → Your details.' },
  wordings: { title: 'Other ways sites ask', detail: 'The extra wordings you gave your details, on the Questions tab.' },
  customFields: { title: 'Your answers', detail: 'The ones you added and the ones it remembered, with their wordings.' },
  lessons: { title: 'The questions they fill', detail: 'Which answer each question gets — and the ones left to you.' },
  resume: { title: 'Your CV', detail: 'The file itself.' },
  coverLetter: { title: 'Your cover letter file', detail: 'The file itself.' },
  settings: { title: 'Your settings', detail: 'These, from the Settings tab:' },
};

/**
 * The other side: what stays on this browser. The local settings are keyed on
 * `LocalSetting`, so a setting moved to that list has to say here why it stays.
 */
export const LOCAL_SCOPE_TEXT: Record<LocalSetting, ScopeLine> = {
  modalLayout: {
    title: 'Where the card sits, and its size',
    detail: 'Measured against this screen — another screen needs its own.',
  },
  pillPlace: {
    title: 'Where the pill sits',
    detail: 'A spot on this screen — another screen needs its own.',
  },
  syncEnabled: { title: 'The “Sync this browser” switch', detail: 'Each browser decides for itself whether to sync.' },
  syncAutomatically: {
    title: 'The “Sync automatically” switch',
    detail: 'Each browser decides for itself whether to sync without a press.',
  },
  fillAutomatically: {
    title: 'The on/off switch',
    detail: 'Pausing it here leaves your other browsers filling.',
  },
};

/** What stays here that is not a setting at all. */
export const DEVICE_ONLY_TEXT: ScopeLine[] = [
  {
    title: 'Your Google OAuth client and the connected account',
    detail: 'Each browser has its own redirect address, and signs in for itself.',
  },
];

/* ---------------- Concepts ---------------- */

export type ConceptKey =
  | 'howItWorks' | 'neverSubmits' | 'learning' | 'fieldMenu' | 'customFields' | 'dots'
  | 'coverLetter' | 'leftAlone' | 'sessions' | 'batches' | 'queuePill' | 'done' | 'postings'
  | 'cleanup' | 'alreadyDone' | 'syncClient' | 'phoneParts' | 'latinNames';

/**
 * One numbered step of a guide the user follows with another site open beside it.
 * `link` is the page that step happens on, so nobody has to find it in a menu;
 * `showsRedirectUri` asks the surface to draw this browser's own redirect URI
 * there, because it is derived from the extension ID and cannot be written down.
 */
export interface GuideStep {
  title: string;
  body: string;
  link?: { label: string; href: string };
  showsRedirectUri?: boolean;
}

/**
 * Setting up sync, written for someone who has never opened Google Cloud. Every
 * button is named as Google draws it, and every step that happens on a Google page
 * links straight to that page. Rendered as the last section of the Help tab; the
 * Sync tab links here rather than carrying a second copy.
 */
export const SYNC_SETUP_STEPS: GuideStep[] = [
  {
    title: 'Open Google Cloud',
    body: 'Sign in with the Google account whose Drive should keep your synced data. If '
      + 'Google asks you to accept its terms of service, accept them. This is free: '
      + 'nothing here needs a billing account or a card.',
    link: { label: 'Open Google Cloud', href: 'https://console.cloud.google.com/' },
  },
  {
    title: 'Create a project',
    body: 'A project is just a folder for the next few settings. Give it any name — '
      + '“Job filler sync” is fine — and press Create. When it is ready, check that its '
      + 'name is the one shown in the project picker at the top of the page; every '
      + 'step below happens inside it.',
    link: { label: 'Create a project', href: 'https://console.cloud.google.com/projectcreate' },
  },
  {
    title: 'Turn on the Google Drive API',
    body: 'This lets the project store a file in your Drive. On the page that opens, '
      + 'press Enable. If the button says Manage instead, it is already on — go to the '
      + 'next step.',
    link: {
      label: 'Open the Drive API page',
      href: 'https://console.cloud.google.com/apis/library/drive.googleapis.com',
    },
  },
  {
    title: 'Set up the sign-in screen',
    body: 'This is the screen Google shows when you connect. Press Get started, then: '
      + 'App name — anything, for example “Job filler”; User support email — your own; '
      + 'Audience — External; Contact information — your own email again. Tick that '
      + 'you agree to the policy, press Continue, then Create.',
    link: { label: 'Open the sign-in screen settings', href: 'https://console.cloud.google.com/auth/overview' },
  },
  {
    title: 'Let your own account in',
    body: 'A new project only lets in the accounts you list. On the Audience page, '
      + 'under Test users, press Add users and enter the email you signed in with, '
      + 'then Save. Or press Publish app instead: you will see one “Google hasn\u2019t '
      + 'verified this app” warning the first time you connect, but you will not have '
      + 'to reconnect every seven days, which a test-only project requires.',
    link: { label: 'Open the Audience page', href: 'https://console.cloud.google.com/auth/audience' },
  },
  {
    title: 'Create the client',
    body: 'Set Application type to Web application and give it any name. Then find '
      + 'the box called Authorized redirect URIs — not the one above it called '
      + 'Authorized JavaScript origins — press Add URI, paste the address below, and '
      + 'press Create. It must match exactly, so use the Copy button rather than typing '
      + 'it.',
    link: { label: 'Create an OAuth client', href: 'https://console.cloud.google.com/auth/clients/create' },
    showsRedirectUri: true,
  },
  {
    title: 'Copy the Client ID and Client secret here',
    body: 'Google now shows the new client\u2019s Client ID and Client secret. Copy '
      + 'both — the secret is shown in full only this once, so download the JSON too if '
      + 'it offers. In the Sync tab, paste them into Client ID and Client secret under '
      + '“Google OAuth client”, and press Save client.',
  },
  {
    title: 'Connect',
    body: 'Press Connect in the Sync tab and choose the same Google account. If Google '
      + 'says it hasn\u2019t verified this app, that is expected — the app is your own '
      + 'project. Press Continue (or Advanced, then Go to the app\u2019s name), then '
      + 'Continue again to allow access to the app\u2019s own data in your Drive.',
  },
  {
    title: 'Sync for the first time',
    body: 'Check that “Sync this browser” is on — it is unless you turned it off — and press Sync '
      + 'now. If the account already holds someone else’s details — a different email in '
      + 'Your details — it stops and names both emails; press Combine anyway only if both '
      + 'are you.',
  },
  {
    title: 'Your other browser',
    body: 'Every browser has its own redirect address. On the second browser, open this '
      + 'guide again and copy its address from the Create the client step. In Google '
      + 'Cloud open the client you already made, add that address under Authorized '
      + 'redirect URIs as a second line, and Save. Then paste the same Client ID and '
      + 'Client secret into that browser\u2019s Sync tab, Connect with the same account, '
      + 'and press Sync now there too. Do not create a second project.',
    link: { label: 'Open your OAuth clients', href: 'https://console.cloud.google.com/auth/clients' },
  },
];

/**
 * What Google says when a step above went wrong, titled with Google's own words so
 * the user can match the message on their screen to the fix.
 */
export const SYNC_TROUBLESHOOTING: HelpEntry[] = [
  {
    title: '“Access blocked: This app\u2019s request is invalid”',
    body: 'Google did not recognise this browser\u2019s redirect address (its details '
      + 'say `redirect_uri_mismatch`). Either it was never added, or it went into '
      + 'Authorized JavaScript origins instead of Authorized redirect URIs, or a '
      + 'character is missing. Copy it again from the Create the client step, open your '
      + 'client in Google Cloud, put it under Authorized redirect URIs, Save, and wait a '
      + 'few minutes before pressing Connect again — Google can take up to five to '
      + 'pick up a change.',
  },
  {
    title: '“… has not completed the Google verification process”',
    body: 'The project is still in testing and the account you chose is not on its '
      + 'list (`access_denied`). Add that email under Test users on the Audience page, '
      + 'or press Publish app there — see Let your own account in.',
  },
  {
    title: '“The OAuth client was not found” or “invalid_client”',
    body: 'The Client ID or Client secret here does not match a client in Google Cloud '
      + '— usually a missing character or a space copied with it, or the client was '
      + 'deleted. Copy both again from your client\u2019s page and press Save client. '
      + 'If the secret can no longer be shown, add a new secret to the same client.',
  },
  {
    title: '“Google Drive API has not been used in project …”',
    body: 'The Drive API is not turned on for this project. Do the Turn on the Google '
      + 'Drive API step — and check the project picker at the top shows the same '
      + 'project the client is in — then press Sync now again.',
  },
  {
    title: 'It asks me to connect again every week',
    body: 'Google ends the sign-in of a test-only project after seven days. Press '
      + 'Publish app on the Audience page and connect once more; it then lasts.',
  },
  {
    title: 'It works in one browser and is blocked in the other',
    body: 'The second browser has its own redirect address, and only the first one is '
      + 'on the client. Do the Your other browser step.',
  },
];

export const CONCEPT_HELP: Record<ConceptKey, HelpEntry> = {
  howItWorks: {
    title: 'How it works',
    body: 'Every input on every page goes past the extension. It reads what each one asks '
      + '— the label, or the words written above the box — and checks it against what it '
      + 'has learned, its own knowledge of the common fields, and the wordings you gave '
      + 'your own fields. What it is sure of is filled straight away and outlined green; '
      + 'what it only suspects is outlined yellow and left for you; what it does not know '
      + 'you answer yourself, and your answer is remembered for the next form that asks. '
      + 'When more fields appear — a form opening, the next page of one — the '
      + 'same happens to them. Then you read it over and press the site\'s own Submit '
      + 'button. While it is on, a small pill in the corner of every page says so.',
  },
  neverSubmits: {
    title: 'Nothing is ever sent for you',
    body: 'The extension fills and reports; it never presses a site\'s Submit button, '
      + 'however confident it is. Read the card, fix what it flagged, then submit on the '
      + 'site yourself.',
  },
  learning: {
    title: 'How it learns',
    short: 'Answer a question once, and the next form that asks it gets the same answer.',
    body: 'There is nothing to teach. When you answer a question and leave the box, the next '
      + 'form that asks the same question — on any site — gets what you left in it. If your '
      + 'answer is one of your details (your email in “Preferred contact”), the question is '
      + 'linked to that detail (see Questions → Also asked as); if it is something new (“1 month” for “Notice period”, “Yes” '
      + 'for “Are you over 18?”), it is kept as an answer of its own, under Profile → Your '
      + 'answers. The pill says what it remembered, with an Undo for a few seconds. A detail you '
      + 'have saved is never changed from a page — typing over it gives that question its own '
      + 'answer, and a detail you left empty takes your first one. An answer it remembered '
      + 'follows the next one you give (“Updated · Notice period”). Empty a box it filled, and '
      + 'it stops filling that question (Questions → Won’t fill). To say what a box is yourself, click into it and press '
      + 'the chip beside it.',
    when: 'Long text and tick boxes are never kept — a paragraph written for one employer is '
      + 'wrong for the next, and one “Yes” would tick every consent box. Nor is anything typed '
      + 'on a page where it recognised nothing. Undo takes back what it just learned; a '
      + 'question it had never seen is then left to you. Every answer is under Profile, and every '
      + 'question it fills or leaves alone is on the Questions tab, where any of it can be '
      + 'changed or removed.',
  },
  fieldMenu: {
    title: 'Choosing what fills a box',
    short: 'Click into a box, press the chip beside it, and pick one of your details.',
    body: 'When you click into a box on a form, a chip beside it says what fills it — '
      + '“Phone (local) ▾”, or “Set field ▾” for a question it does not know yet. Press it '
      + 'for a menu of your details and answers that this box can take, the ones you chose '
      + 'most recently first, and pick one: the box '
      + 'is filled with it if it is empty, or still holds what the extension put there, and '
      + 'the question is remembered on every site that asks it. “Something else…” is for a '
      + 'box none of them answers: a wrong value it put there comes out and is not filled '
      + 'again, and what you type in the box instead is remembered for that question. '
      + 'Your profile is never changed from the menu.',
    when: 'An upload hidden behind a site\'s own “Upload CV” button cannot be clicked into, '
      + 'so it has no chip. The chip only appears on pages where something was recognised.',
  },
  customFields: {
    title: 'Your answers',
    short: 'Answers to the questions your details do not cover — added by you, or remembered.',
    body: 'Each card is one answer and the questions it fills. The ones it remembered from '
      + 'your answers on forms are marked so; their value follows the next answer you give. '
      + 'Add one yourself for anything you get asked often — years of experience, notice '
      + 'period, whether you need sponsorship — and give it the ways sites word the question '
      + 'under “Fills questions like”: a question containing any of those words is answered '
      + 'with it — typed into a box, chosen in a drop-down, or ticked in a yes/no. Remove a '
      + 'question from a card and that question is left for you again.',
    example: 'Years of experience → 7',
  },
  dots: {
    title: 'What the dots mean',
    short: 'Green is done, yellow is worth a look, grey is a question it does not know yet.',
    body: 'Green: the answer is in the box — filled now, already there, or typed by you. '
      + 'Yellow: the extension has a guess, or knows the question but has nothing in your '
      + 'profile for it — type the answer, or add the value in Options. Grey: a question it '
      + 'does not recognise yet — answer it yourself, and the answer is remembered for the '
      + 'next form that asks. The same colours outline the fields on the page.',
  },
  leftAlone: {
    title: 'What is never touched',
    short: 'Login forms, search boxes, card details, and anything you typed.',
    body: 'A form with a password box in it, a search box, card numbers, one-time codes — '
      + 'none of them are ever filled, on any site. Nor is a box that already has '
      + 'something in it, or one you have typed in: what is on the page beats what is in '
      + 'your profile.',
  },
  sessions: {
    title: 'Queue sessions',
    short: 'A fixed number of job tabs at a time, one batch at a time.',
    body: 'A queue runs one batch, keeping a fixed number of its job tabs open — not all of '
      + 'them. Each one you finish, by closing or skipping it, opens the next posting waiting '
      + 'in the batch. Stop it from a queue tab’s chip, the review card, the popup or here: '
      + 'Stop closes the tabs the queue opened and opens nothing more, and their postings stay '
      + 'waiting — anything half typed on those pages is lost. A form you opened from one of '
      + 'them stays open. Start the batch again and it carries on, its count where it was.',
    when: 'A queue left running is remembered across a browser restart, but it does not '
      + 're-open anything on its own: press Stop and then Start to pick it up.',
  },
  batches: {
    title: 'Batches',
    short: 'The links you add between one queue and the next, worked through together.',
    body: 'New links go into a batch, named by the day it began. After you start a queue, the '
      + 'next links you add begin a new batch, and the ones after them join it. To keep adding '
      + 'to an earlier batch, pick it in Add to: links keep going there until you start a queue '
      + 'again. A batch whose postings are all done is finished, and takes no more. Start offers the batch your last queue ran while anything in it is waiting, '
      + 'else the newest batch with postings waiting — and you can pick any other. The Batch '
      + 'filter under Postings and under Clean up names every batch and where it stands: '
      + 'running, in progress, not started, finished or stale. Pick one to see its postings.',
    when: 'Stale postings are the done ones in batches older than the one your latest queue ran.',
  },
  queuePill: {
    title: 'The queue on a posting',
    short: 'A tab the queue opened shows how far through the batch you are, and Next → to move on.',
    body: 'On a tab the queue opened, the pill in the corner carries the queue beside what '
      + 'was filled — “5 filled · Queue 9/60” — so you can tell a posting from the queue from '
      + 'a page you opened yourself. A tab opened from it — the employer\'s own form behind '
      + '“Apply on company website” — carries it too. Next → marks this posting Done and '
      + 'opens the next one, the same as closing the tab. Tap the pill to open the review '
      + 'card: its queue block names the batch and what is open and waiting, and holds Stop '
      + 'queue — the tabs the queue opened close, and their postings stay waiting.',
  },
  done: {
    title: 'New and Done',
    short: 'A posting is waiting, or you have finished with it.',
    body: 'Every posting is New until you finish it, then Done. Closing a tab the queue '
      + 'opened marks its posting Done and opens the next one; so does Next →. Closing a tab '
      + 'that Open all new opened marks its posting Done too. You can also set any posting '
      + 'either way from its row in Options → Queue, or every one the list shows with Mark all done. Only you set it: the '
      + 'extension cannot see a site\'s Submit button being pressed, so it never claims an '
      + 'application went in.',
    when: 'You want to know what the two words in the queue mean.',
  },
  postings: {
    title: 'Postings',
    short: 'Narrow the list by status, site, words in the link, dates or batch, then open the new ones, mark them done, or set each posting\'s status.',
    body: 'Set the filters you need; a posting is listed only if it passes all of them. Open all '
      + 'new opens the waiting postings the list shows, each in a tab of its own — never the '
      + 'batch a running queue is working through, which opens its own — and closing one of '
      + 'those tabs marks its posting Done, as closing a queue tab does. Mark all done marks '
      + 'every waiting posting the list shows Done at once. Either asks first when it would '
      + 'take more than ten, and has an Undo beside it for a few seconds: the Undo of an open '
      + 'closes the tabs it opened and sets back to New any you had already closed. Set a '
      + 'posting New or Done from its row. To remove many at once, use Clean up.',
    when: 'Finding a posting again, or opening one site\'s postings without a queue.',
  },
  cleanup: {
    title: 'Clean up the queue',
    short: 'Pick postings by status, site, words in the link, dates or batch, check the list, then remove them.',
    body: 'Set the filters you need; a posting is listed only if it passes all of them. The list '
      + 'is exactly what Remove takes — untick a row to keep it. Remove asks first, and can be '
      + 'undone.',
    when: 'A site you have stopped applying through, an old paste, or a pile of finished postings.',
  },
  alreadyDone: {
    title: 'This posting is already done',
    short: 'You finished it earlier; Next has nothing left to do.',
    body: 'Your job database has this page down as done — you closed its queue tab, '
      + 'pressed Next →, or marked it by hand. The form is still filled, in case you are '
      + 'looking at it again on purpose, but Next is retired: there is nothing left for it '
      + 'to finish. If you are not done with it, set it back to New in Options → Queue.',
  },
  /**
   * The one thing sync cannot ship with: a Google OAuth client. It is a Google
   * Cloud console errand, so the steps are numbered and name the exact screens —
   * and the redirect URI is shown beside this in the page, because it is the
   * only value that has to be copied *out* of here and into Google.
   */
  syncClient: {
    title: 'Your Google OAuth client',
    short: 'Sync talks to your own Google project, so you create the client once.',
    // The why, not the how: the numbered steps are SYNC_SETUP_STEPS, rendered as
    // their own section at the bottom of Help. Both used to live in this one
    // paragraph, which is how a user got as far as Connect with the redirect URI
    // pasted into the wrong box and nothing saying which box was right.
    body: 'Sync stores everything it shares in your own Google Drive, through a Google Cloud '
      + 'project you own — nothing passes through anyone else — so the one-time errand is '
      + 'creating the client it signs in with. It is free and takes about ten minutes; '
      + 'the step-by-step guide, with a link to each Google Cloud page and the address '
      + 'this browser needs, is “Setting up sync” at the bottom of the Help tab. The '
      + 'email in Your details is checked on every sync: if the account holds a different '
      + 'one, nothing is combined until you press Combine anyway, because '
      + 'picking the wrong account in Google\'s chooser is a single misclick. The secret '
      + 'is not really a secret in an installed extension — Google requires it here and '
      + 'assumes anyone with the extension can read it; the redirect URI and PKCE are '
      + 'what actually protect it.',
    when: 'You want two browsers to stay the same without moving a backup file by hand.',
  },
  phoneParts: {
    title: 'Your number in parts',
    short: 'How a form that asks for your number in pieces gets each piece.',
    body: 'Some forms ask for a dial code, a prefix or an area code in a box of its own. '
      + 'Those parts are read off the two numbers above — nothing extra is saved. The '
      + 'country code is what comes before the first space of the international number; '
      + 'the prefix is the first group of the local one, and the rest follows. To split '
      + 'it differently, move the space or dash.',
    when: 'A number written as one run of digits is split only for US and Israeli '
      + 'numbers, whose lengths are fixed. Any other is left unsplit, and those boxes '
      + 'are left empty rather than filled with a guess.',
  },
  latinNames: {
    title: 'Your name in Latin letters',
    short: 'For a name written in another script: the spelling English forms want.',
    body: 'If your name is written in Hebrew, Cyrillic, Arabic or another script, keep its '
      + 'Latin spelling here as well — the one on your passport. A box that says “in English” '
      + 'or “Latin” gets it, and so does a box that just says “First name” when the form asks '
      + 'in Latin letters. A form that asks in another script gets your name as written.',
    when: 'If your name is already in Latin letters, leave these empty: everything gets the '
      + 'name above.',
  },
  coverLetter: {
    title: 'A cover letter as text or as a file',
    short: 'Fill in either or both — whichever the site asks for is the one used.',
    body: 'Sites are split on this: some give you a box to type into, some want a '
      + 'document uploaded, and you cannot tell which until the form is in front of '
      + 'you. So both live here. The text fills a cover-letter box you would have '
      + 'typed into; the file is attached to a cover-letter upload. Fill in whichever '
      + 'you expect to need, or both — nothing is ever sent for you.',
    when: 'The file is only ever attached to an upload the page names as a cover '
      + 'letter. An unlabelled file input is treated as the CV, never as this — '
      + 'attaching the wrong document is worse than leaving a row for you to fill.',
  },
};

/** The filters of Options → Queue → Clean up, each explained behind its own `?`. */
export type CleanupFilterKey = 'status' | 'match' | 'keep' | 'added' | 'batch';

/**
 * How each Clean up filter decides, in the words its `?` opens on. Typed by the
 * filter, so a new one fails typecheck until it is explained. Exact about the
 * matching (`shared/cleanup.ts`): these say what a press of Remove will take.
 */
export const CLEANUP_HELP: Record<CleanupFilterKey, HelpEntry> = {
  status: {
    title: 'Status',
    body: 'New postings are still waiting. Stale ones are done, in a batch older than the one '
      + 'your latest queue ran; Done ones are the rest of the finished. The number on each chip '
      + 'is how many postings that choice would take.',
  },
  match: {
    title: 'Link has',
    body: 'Takes every posting whose link contains any of these words, separated by commas. '
      + 'Capitals and accents do not matter, and a word also matches inside a longer one: dev '
      + 'takes developer too. Leave it empty to take every posting.',
    example: 'linkedin, indeed',
  },
  keep: {
    title: 'Keep if',
    body: 'Keeps a posting when the part of its link after the site name contains any of these '
      + 'words. With remote, remotework.co.il/jobs/remote-dev is kept, but '
      + 'remotework.co.il/jobs/123 is not.',
    when: 'You are clearing out a site but want a few of its postings. For a single posting, '
      + 'untick its row instead.',
    example: 'remote, senior',
  },
  added: {
    title: 'Added',
    body: 'Takes postings added between these two days, both included. Leave a box empty for no '
      + 'limit on that side, or tap a chip such as Last 7 days.',
  },
  batch: {
    title: 'Batch',
    body: 'Takes only the postings in one batch — the links added between one queue and the '
      + 'next, or into a batch you picked in Add to. Each is listed by the day it began, with '
      + 'how many of its links are left.',
    when: 'Clearing out a round you are finished with, without touching the others.',
  },
};

/** The filters of Options → Queue → Postings: Clean up's, every one, in its order. */
export type PostingsFilterKey = CleanupFilterKey;

/**
 * How each Postings filter narrows the list — the same matching as Clean up's
 * (`cleanupMatches`), worded for a list that shows rather than one that removes.
 * What the list shows is also what Open all new opens and Mark all done marks (its waiting ones).
 */
export const POSTINGS_HELP: Record<PostingsFilterKey, HelpEntry> = {
  status: {
    title: 'Status',
    body: 'New postings are still waiting. Stale ones are done, in a batch older than the one '
      + 'your latest queue ran; Done ones are the rest of the finished. The number on each chip '
      + 'is how many postings that choice would show.',
  },
  match: {
    title: 'Link has',
    body: 'Shows every posting whose link contains any of these words, separated by commas. '
      + 'Capitals and accents do not matter, and a word also matches inside a longer one: dev '
      + 'shows developer too. Tap a site under the box to add it. Leave it empty to show every '
      + 'posting.',
    example: 'linkedin, indeed',
  },
  keep: {
    title: 'Leave out if',
    body: 'Hides a posting when the part of its link after the site name contains any of these '
      + 'words — Clean up\'s Keep if, on this list. With senior, remotework.co.il/jobs/senior-dev '
      + 'is left out, but remotework.co.il/jobs/123 is not.',
    when: 'Opening a site\'s postings but not all of them: Open all new opens only what shows.',
    example: 'senior, intern',
  },
  added: {
    title: 'Added',
    body: 'Shows postings added between these two days, both included. Leave a box empty for no '
      + 'limit on that side, or tap a chip such as Last 7 days.',
  },
  batch: {
    title: 'Batch',
    body: 'Shows only the postings in one batch — the links added between one queue and the '
      + 'next, or into a batch you picked in Add to. Each is listed by the day it began, with '
      + 'how many links it has and where it stands: running, in progress, not started, '
      + 'finished or stale.',
    when: 'Opening one round\'s postings by hand, or seeing how far it got.',
  },
};

/**
 * The dot key, as rows rather than prose — a colour is explained by showing the
 * colour next to its meaning, not by naming it in a paragraph. `status` matches
 * the `.cf-dot` modifier classes in primitives.css.
 */
export const DOT_LEGEND: Array<{ status: 'high' | 'low' | 'none'; label: string }> = [
  { status: 'high', label: 'the answer is in the box' },
  { status: 'low', label: 'a guess, or nothing in your profile for it' },
  { status: 'none', label: 'a question it does not know yet' },
];
