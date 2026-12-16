/**
 * Per-page harness bootstrap. Loaded by dev/frame.html with `?page=…`:
 *
 *   popup | options  — pulls the REAL page HTML + stylesheet and runs the REAL
 *                      popup.ts / options.ts against the mocked `chrome.*`.
 *   modal            — renders the REAL shadow-DOM review card over a fake job
 *                      posting, with representative data; `&queue=1` makes it a
 *                      queue tab (the pill's queue and Next →, the card's queue block).
 *                      The pill can be dragged; `&pill=left|right-top` starts it
 *                      moved to a side.
 *   bind             — the REAL field chip beside a box on a fake posting, and its
 *                      menu (`&state=closed|open|new|ignored|empty`).
 *
 * The shadow surfaces are here because they are otherwise only reachable by
 * loading the built extension into a browser and driving a real site — which
 * makes iterating on them, or checking them at phone width, far too slow.
 *
 * `&state=…` picks WHICH rendering the surface is showing — most of them are
 * otherwise reachable only by driving a real site, or by pressing something a
 * screenshot cannot press. `test/fixtures/scenarios.mjs` is the same list of
 * flows, as real pages.
 */

import './mock-chrome';
import type { FieldMatch, Profile } from '../src/shared/types';
import { DEFAULT_MODAL_LAYOUT } from '../src/shared/modalLayout';
import type { PillPlace } from '../src/shared/pillPlace';
import {
  FillerModal, type ModalCallbacks, type ModalData, type QueueLine,
} from '../src/content/modal/modal';
import { BindChip } from '../src/content/bindChip';
import { highlight } from '../src/content/fill';
import { bindChoices } from '../src/shared/binding';
import { BIND_TEXT } from '../src/shared/labels';

type Page = 'popup' | 'options' | 'modal' | 'bind';
/** Which flow the surface is rendering — see `MODAL_STATES`. */
type State = string;

const params = new URLSearchParams(location.search);
const page = (params.get('page') as Page) || 'popup';
const state: State = params.get('state') || 'default';

/* ---------------- Real extension pages ---------------- */

async function bootPage(name: 'popup' | 'options'): Promise<void> {
  const base = `/src/${name}`;
  const html = await (await fetch(`${base}/${name}.html`)).text();
  const doc = new DOMParser().parseFromString(html, 'text/html');

  // Re-attach the page's own stylesheet(s) with absolute hrefs.
  for (const link of Array.from(doc.querySelectorAll('link[rel="stylesheet"]'))) {
    const href = link.getAttribute('href') || '';
    const abs = href.startsWith('.') ? `${base}/${href.replace(/^\.\//, '')}` : href;
    const el = document.createElement('link');
    el.rel = 'stylesheet';
    el.href = abs;
    document.head.appendChild(el);
  }

  // Inject the markup (innerHTML does NOT run the page's <script>, so popup.ts /
  // options.ts run exactly once — via the dynamic import below).
  document.body.innerHTML = doc.body.innerHTML;

  // The Profile and Questions tabs' sections, by deep link — the same `#tab&at=` routes the
  // extension itself uses, so the harness lands where a real link would.
  const deepLinks: Record<string, string> = {
    profile: 'profile',
    // Your answers: the ones the user made and the ones remembered from forms.
    answers: 'profile&at=custom-section',
    'custom-fields': 'profile&at=custom-section',
    // The Questions tab: the other questions the built-in details fill, folded.
    questions: 'questions',
    'also-asked': 'questions&at=also-section',
    // The questions set aside, with Fill again.
    'wont-fill': 'questions&at=wontfill-section',
    // Months of applying in (a seed of its own, see mock-chrome.ts): each list past
    // one page — ten shown, Show more, the search box.
    'questions-long': 'questions',
    'answers-long': 'profile&at=custom-section',
    // The two stored documents: the seeded cover letter with Preview · Download, no CV.
    documents: 'profile&at=cv-section',
    // The Postings view: All · New · Done · Stale chips, the Stale tile, Remove
    // stale, the batch cards above the chips (all five states with &queue=running).
    postings: 'queue&at=postings-section',
    // Open all new past ten: the confirm with its count; and one press done, the
    // "Opened n postings" line with its Undo (hover it to keep it).
    'postings-confirm': 'queue&at=postings-section',
    'postings-result': 'queue&at=postings-section',
    // The Queue view: Start's batch picker in the session panel, and Add to.
    batches: 'queue&at=urls-section',
    'add-to': 'queue&at=import-section',
    // Clean up: "linkedin" typed into Link has, one row unticked; and right after
    // its Remove, the line with the Undo.
    cleanup: 'queue&at=cleanup-section',
    'cleanup-removed': 'queue&at=cleanup-section',
    // The Sync tab, at its "What syncs" lists.
    sync: 'sync&at=sync-scope-heading',
  };
  if (name === 'options' && deepLinks[state]) history.replaceState(null, '', `#${deepLinks[state]}`);

  await import(/* @vite-ignore */ `${base}/${name}.ts`);

  // The Queue tab right after one press of "Add to queue", over the list the links
  // just joined: the line beside the button with its Undo. It goes on its own
  // after ADD_RESULT_MS — hover it to keep it for a screenshot.
  if (state === 'queue-added') {
    const add = async () => {
      const paste = document.getElementById('urls-paste') as HTMLTextAreaElement | null;
      if (!paste) return;
      paste.value = [
        'Saw these today: https://jobs.acme.test/postings/2001 and',
        'https://careers.widget.dev/postings/2002, plus https://boards.example/postings/1000 again.',
      ].join('\n');
      document.getElementById('add-urls')?.click();
    };
    if (document.body.dataset.ready) void add();
    else new MutationObserver((_, obs) => {
      if (!document.body.dataset.ready) return;
      obs.disconnect();
      void add();
    }).observe(document.body, { attributes: true, attributeFilter: ['data-ready'] });
  }

  // Clean up as a user leaves it: a site typed into "Link has" and one match
  // unticked — and, for `cleanup-removed`, Remove pressed (its line goes after
  // ADD_RESULT_MS; hover it to keep it for a screenshot).
  if (state === 'cleanup' || state === 'cleanup-removed') {
    const clean = () => {
      const match = document.getElementById('cleanup-match') as HTMLInputElement | null;
      if (!match) return;
      match.value = 'linkedin';
      match.dispatchEvent(new Event('input', { bubbles: true }));
      const tick = document.querySelector<HTMLInputElement>('#cleanup-list .cleanup-tick');
      if (tick) {
        tick.checked = false;
        tick.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (state === 'cleanup-removed') {
        document.getElementById('cleanup-remove')?.click();
        document.getElementById('cleanup-really')?.click();
      }
    };
    if (document.body.dataset.ready) clean();
    else new MutationObserver((_, obs) => {
      if (!document.body.dataset.ready) return;
      obs.disconnect();
      clean();
    }).observe(document.body, { attributes: true, attributeFilter: ['data-ready'] });
  }

  // Postings → Open all new pressed: past ten it asks (`postings-confirm`); the
  // answer given, the result line with its Undo (`postings-result`).
  if (state === 'postings-confirm' || state === 'postings-result') {
    const press = () => {
      document.getElementById('open-new')?.click();
      if (state !== 'postings-result') return;
      // The press reads storage before it asks; answer once the confirm is up.
      setTimeout(() => {
        if (!document.getElementById('postings-confirm')?.hidden) document.getElementById('postings-really')?.click();
      }, 100);
    };
    if (document.body.dataset.ready) press();
    else new MutationObserver((_, obs) => {
      if (!document.body.dataset.ready) return;
      obs.disconnect();
      press();
    }).observe(document.body, { attributes: true, attributeFilter: ['data-ready'] });
  }

  // Help → Setting up sync, reached the way a user reaches it: the Sync tab's
  // button, pressed once options.ts has finished booting and wired it.
  if (state === 'sync-guide') {
    const press = () => document.getElementById('sync-guide-open')?.click();
    if (document.body.dataset.ready) press();
    else new MutationObserver((_, obs) => {
      if (!document.body.dataset.ready) return;
      obs.disconnect();
      press();
    }).observe(document.body, { attributes: true, attributeFilter: ['data-ready'] });
  }
}

/* ---------------- Shadow-DOM surfaces ---------------- */

/** A plausible posting behind the sheet, so it is judged in context. */
function fakePosting(): void {
  document.body.style.cssText =
    'margin:0;padding:20px;font:15px/1.6 system-ui,sans-serif;background:#fff;color:#111827';
  // The controls carry real handles — `for`/`id`, a `name`, a file input — so it is
  // a fair stand-in for a job form: a posting whose fields nothing can identify is not one.
  const field = 'width:100%;padding:8px;border:1px solid #d1d5db;border-radius:6px';
  const lbl = 'display:block;margin:16px 0 4px;font-weight:600';
  document.body.innerHTML = `
    <h1 style="font-size:24px;margin:0 0 12px">Staff Platform Engineer</h1>
    <p style="color:#4b5563">Acme is hiring a Staff Platform Engineer to own the
    deployment pipeline end to end. You will work across infrastructure, developer
    tooling, and release engineering.</p>
    <label for="full_name" style="${lbl}">Full name</label>
    <input id="full_name" name="full_name" style="${field}" value="Ada Lovelace" />
    <label for="email" style="${lbl}">Email</label>
    <input id="email" name="email" type="email" style="${field}" value="ada@example.com" />
    <label for="phone" style="${lbl}">Phone</label>
    <input id="phone" name="phone" style="${field}" />
    <label for="cover_letter" style="${lbl}">Cover letter</label>
    <textarea id="cover_letter" name="cover_letter" rows="4" style="${field}">I love building widgets.</textarea>
    <label for="resume" style="${lbl}">Résumé / CV</label>
    <input id="resume" name="resume" type="file" style="margin-top:4px" />
  `;
}

let nextRow = 1;
const match = (
  question: string,
  field: string | undefined,
  confidence: FieldMatch['confidence'],
  filled: boolean,
  extra: Partial<FieldMatch> = {},
): FieldMatch => ({
  id: `r${nextRow++}`,
  question,
  kind: 'text',
  field,
  fieldLabel: field ? (LABELS[field] ?? field) : undefined,
  confidence,
  filled,
  source: confidence === 'none' ? 'none' : 'heuristic',
  required: false,
  ...extra,
});

const LABELS: Record<string, string> = {
  fullName: 'Full name', email: 'Email', phone: 'Phone', city: 'City', country: 'Country',
  coverLetter: 'Cover letter', resume: 'Résumé / CV', firstName: 'First name', c_exp: 'Years of experience',
};

const SESSION: QueueLine = {
  active: true,
  batchName: 'Dec 5',
  progress: { total: 60, queued: 46, inFlight: 5, done: 9, ratio: 9 / 60 },
};

/**
 * The report a filled posting produces — one row of every shape, in the order
 * the engine settles them at the first sweep: new, then to check, then filled.
 * The card renders this verbatim.
 */
const REPORT: FieldMatch[] = [
  match('How did you hear about us?', undefined, 'none', false, { required: true }),
  match('Where are you based?', undefined, 'none', false),
  // A guess with something to fill it with — left for the user to type.
  match('Mobile', 'phone', 'low', false, { kind: 'tel', valueToFill: '+1 555 123 4567' }),
  match('Résumé / CV', 'resume', 'high', true, { kind: 'file', valueToFill: 'ada-lovelace-cv.pdf' }),
  match('Cover letter', 'coverLetter', 'high', true, { kind: 'textarea', valueToFill: 'I love building widgets.' }),
  match('Email', 'email', 'high', true, { kind: 'email', valueToFill: 'ada@example.com' }),
  match('Full name', 'fullName', 'high', true, { valueToFill: 'Ada Lovelace' }),
  match('Years of experience', 'c_exp', 'high', true, { source: 'keyword', valueToFill: '7' }),
];

const BASE_MODAL: ModalData = {
  siteName: 'jobs.acme.test',
  matches: REPORT,
  on: true,
  // What a fresh install gets. Without it the card falls back to the CSS
  // defaults, which is a size no real user would ever see.
  layout: DEFAULT_MODAL_LAYOUT,
};

/**
 * A report of realistic length: a long application form. The body scroll and the
 * row rhythm only misbehave at length, and a nine-row report proves nothing.
 */
const LONG_REPORT: FieldMatch[] = [
  ...REPORT,
  match('Phone', 'phone', 'high', true, { kind: 'tel', valueToFill: '+1 555 123 4567' }),
  match('LinkedIn profile', 'linkedin', 'high', true, { kind: 'url', valueToFill: 'linkedin.com/in/ada' }),
  match('Portfolio', 'website', 'low', false, { kind: 'url', valueToFill: 'ada.dev' }),
  match('City', 'city', 'high', true, { valueToFill: 'London' }),
  match('Notice period', undefined, 'none', false),
  match('Salary expectation', undefined, 'none', false, { kind: 'number' }),
  match('Do you need visa sponsorship?', 'c_visa', 'high', true, { kind: 'radio', source: 'keyword', valueToFill: 'No' }),
  match('Pronouns', undefined, 'none', false, { kind: 'select' }),
  match('Anything else we should know?', undefined, 'none', false, { kind: 'textarea' }),
];

/**
 * One entry per rendering the card can be in — most of them reachable on a real
 * page only by typing into it, which a screenshot cannot do.
 */
const MODAL_STATES: Record<string, Partial<ModalData>> = {
  default: {},
  // A full-length form: the state that exercises the body scroll.
  long: { matches: LONG_REPORT },
  // Dragged into the right-hand edge and tall enough to be pinned top and bottom:
  // the flush rule in one screenshot. Desktop width only.
  flush: {
    matches: LONG_REPORT,
    layout: { right: 0, bottom: 0, width: 460, height: 4000 },
  },
  // Confident matches the control would not take — a <select> with no matching
  // option. Reads as "to check", never as filled.
  'failed-fill': {
    matches: [
      match('Full name', 'fullName', 'high', true, { valueToFill: 'Ada Lovelace' }),
      match('Country', 'country', 'high', false, { kind: 'select', valueToFill: 'US' }),
      match('Phone', 'phone', 'high', false, { kind: 'tel' }),
      match('City', 'city', 'high', false, { kind: 'text', kept: true, valueToFill: 'London' }),
    ],
  },
  // What answering does to the report: a question linked to one of the user's
  // details, a new answer remembered under its own question, a long answer that was
  // not kept, one set aside because they emptied our fill, and a first answer saved
  // into an empty detail.
  learned: {
    matches: [
      match('Tell us why you want this job', undefined, 'none', false, { kind: 'textarea', answered: true }),
      match('Where are you based?', 'city', 'high', false, { source: 'lesson', learned: true, answered: true, valueToFill: 'London' }),
      match('Notice period', 'c_notice', 'high', false, { source: 'lesson', learned: true, answered: true, fieldLabel: 'Notice period', valueToFill: '1 month' }),
      match('Last employer', undefined, 'none', false, { learned: true, ignored: true, answered: true }),
      match('LinkedIn profile', 'linkedin', 'high', false, { kind: 'url', answered: true, saved: true, fieldLabel: 'LinkedIn', valueToFill: 'linkedin.com/in/ada' }),
      ...REPORT.slice(2),
    ],
  },
  // The always-on pill on a page with nothing to fill: "On · learning". Folded,
  // because that is how every page shows it.
  watching: { matches: [] },
  // What an answer just taught, named on the pill with Undo beside it — a new answer
  // remembered, a remembered answer updated, a question left to the user. `&open=1`
  // shows the same note in the open card's footer.
  remembered: { flash: { learn: { verb: 'remembered', label: 'Notice period' }, undo: true } },
  updated: { flash: { learn: { verb: 'updated', label: 'Notice period' }, undo: true } },
  'wont-fill': { flash: { learn: { verb: 'wontFill', label: 'Expected salary' }, undo: true } },
  // A choice from the field chip, named for a moment — no Undo: the menu is where
  // it is changed.
  'just-learned': { flash: { learn: { verb: 'remembered', label: 'City' } } },
  // The card's switch just turned the extension off: the pill says so, then goes.
  paused: { on: false, flash: { paused: true } },
  // Fields that arrived after the first sweep — the form behind "Apply now".
  'appeared-later': {
    matches: [
      ...REPORT.slice(3),
      match('Do you need visa sponsorship?', 'c_visa', 'high', true, { kind: 'radio', source: 'keyword', valueToFill: 'No', later: true }),
      match('Notice period', undefined, 'none', false, { later: true }),
      match('Salary expectation', undefined, 'none', false, { later: true, kind: 'number' }),
    ],
  },
  // A posting the database already has as applied.
  'already-done': { alreadyDone: true, doneAt: Date.UTC(2026, 4, 12) },
  // A page full of questions none of which are known yet.
  nothing: {
    matches: [
      match('Preferred name', undefined, 'none', false),
      match('Pronouns', undefined, 'none', false, { kind: 'select' }),
      match('Notice period', undefined, 'none', false),
      match('', undefined, 'none', false, { kind: 'checkbox' }),
    ],
  },
  // An empty profile: the banner that blames the profile, not the page.
  empty: { matches: [match('Email', 'email', 'high', false, { kind: 'email' })], profileEmpty: true },
  // No inputs on the page yet at all.
  bare: { matches: [] },
};

/**
 * Everything the real controller does, as a log line. Shared with the `pills`
 * state below, which needs a second modal purely to have a second pill.
 */
function modalCallbacks(self: () => FillerModal | undefined): ModalCallbacks {
  return {
    onRerun: () => console.log('[harness] fill again'),
    onNext: () => console.log('[harness] next'),
    onToggle: (on) => console.log('[harness] switch', on),
    onClose: () => self()?.minimize(),
    onUndo: () => console.log('[harness] undo'),
    onStopQueue: () => console.log('[harness] stop queue'),
    onFold: (c) => console.log('[harness] modal folded', c),
    onLayoutChange: (l) => console.log('[harness] layout', l),
    onPillPlace: (p) => console.log('[harness] pill placed', p),
  };
}

function bootModal(): void {
  fakePosting();
  let modal: FillerModal;
  modal = new FillerModal(modalCallbacks(() => modal));
  // The pill states are the folded card; the rest open on the report.
  // The learning notes are pill states too, unless `&open=1` asks for the open card's note.
  // `&fold=1` folds any state — a queue tab's pill on a posting already done.
  const pillStates = ['pill-only', 'watching', 'just-learned', 'paused'];
  const noteStates = ['remembered', 'updated', 'wont-fill'];
  if (params.get('fold') === '1' || pillStates.includes(state)
    || (noteStates.includes(state) && params.get('open') !== '1')) modal.minimize();

  modal.render({
    ...BASE_MODAL,
    ...(MODAL_STATES[state] ?? {}),
    // `&off=1`: the switch is off — a queue tab keeps its pill, saying Paused.
    ...(params.get('off') === '1' ? { on: false } : {}),
    queue: harnessQueue(),
    pill: { movable: true, place: harnessPillPlace() },
  });
}

/**
 * `&pill=left` is a pill the user dragged to the left side, halfway down;
 * `&pill=right-top` one dragged to the right near the top. Without it the pill is
 * in its corner — and can be dragged here, as on a page.
 */
function harnessPillPlace(): PillPlace | null {
  switch (params.get('pill')) {
    case 'left': return { side: 'left', y: 0.5 };
    case 'right-top': return { side: 'right', y: 0.1 };
    default: return null;
  }
}

/**
 * `&queue=1` (or `?session=1`) is a queue tab: the pill carries the queue and Next →,
 * the open card its queue block with Next → and Stop queue. `&queue=over` is the
 * last tab of a batch that has run out — no Stop. `&batch=long` names the batch with
 * a time too ("Dec 5, 02:05 PM") — two batches began that day — its longest name.
 */
function harnessQueue(): QueueLine | undefined {
  const queue = params.get('queue') ?? (params.get('session') === '1' ? '1' : null);
  if (!queue) return undefined;
  return {
    ...SESSION,
    active: queue !== 'over',
    ...(params.get('batch') === 'long' ? { batchName: 'Dec 5, 02:05 PM' } : {}),
  };
}

/**
 * The field chip beside the box the user is in — the one control the extension puts
 * on someone else's page, reachable on a real one only by clicking into a box. The
 * other recognised boxes keep their name chips, so the stand-in is seen in context.
 */
const BIND_PROFILE: Profile = {
  values: {
    fullName: 'Ada Lovelace', email: 'ada@example.com', phone: '+1 555 123 4567', phoneLocal: '020 7946 0958',
    city: 'London', additionalInfo: 'Available from March. Happy to relocate within the EU.',
  },
  customFields: [{ id: 'c_notice', label: 'Notice period', kind: 'text', value: '1 month', keywords: [] }],
};

/** The user's picks in the chip (`chosenRecency`), newest first: a long menu leads with them. */
const BIND_RECENT = ['c_notice', 'phone'];

interface BindView {
  box: 'local_phone' | 'more';
  label: string;
  open?: boolean;
  ignored?: boolean;
  nothing?: boolean;
  /** No picks made yet: a long menu is the search and its hint alone. */
  noPicks?: boolean;
  /** Typed into the menu's search. */
  query?: string;
}

const BIND_STATES: Record<string, BindView> = {
  closed: { box: 'local_phone', label: 'Phone (local)' },
  open: { box: 'local_phone', label: 'Phone (local)', open: true },
  new: { box: 'more', label: BIND_TEXT.setField, open: true },
  ignored: { box: 'more', label: BIND_TEXT.notFilled, open: true, ignored: true },
  empty: { box: 'more', label: BIND_TEXT.setField, open: true, nothing: true },
  search: { box: 'more', label: BIND_TEXT.setField, open: true, query: 'lon' },
  long: { box: 'more', label: BIND_TEXT.setField, open: true, noPicks: true },
};

function bootBind(): void {
  fakePosting();
  const field = 'width:100%;padding:8px;border:1px solid #d1d5db;border-radius:6px;box-sizing:border-box';
  const lbl = 'display:block;margin:16px 0 4px;font-weight:600';
  // One phone box, the local one, so the menu's local → international move is the subject.
  document.querySelector('label[for="phone"]')?.remove();
  document.getElementById('phone')?.remove();
  document.getElementById('cover_letter')!.insertAdjacentHTML('afterend', `
    <label for="local_phone" style="${lbl}">Local phone</label>
    <input id="local_phone" name="local_phone" type="tel" style="${field}" value="020 7946 0958" />
    <label for="more" style="${lbl}">Tell us more about yourself</label>
    <textarea id="more" name="more" rows="3" style="${field}"></textarea>
  `);
  for (const [id, label] of [['full_name', 'Full name'], ['email', 'Email'], ['cover_letter', 'Cover letter'], ['local_phone', 'Phone (local)']]) {
    highlight(document.getElementById(id)!, 'high', label);
  }

  const view = BIND_STATES[state] ?? BIND_STATES.closed;
  const box = document.getElementById(view.box)!;
  box.focus();
  const chip = new BindChip();
  chip.show(box, view.label, {
    menu: () => ({
      choices: view.nothing ? [] : bindChoices(BIND_PROFILE, view.box === 'more' ? 'textarea' : 'tel', {}),
      current: view.box === 'local_phone' ? 'phoneLocal' : undefined,
      recent: view.noPicks ? [] : BIND_RECENT,
    }),
    pick: (target) => console.log('[harness] field chosen', target),
    somethingElse: () => console.log('[harness] something else'),
    openOptions: () => console.log('[harness] open options'),
  }, view.label === BIND_TEXT.setField);
  if (view.open) {
    requestAnimationFrame(() => {
      const host = document.getElementById('chromium-filler-bind-host')!;
      host.shadowRoot!.querySelector<HTMLButtonElement>('.cf-bchip')!.click();
      const search = host.shadowRoot!.querySelector<HTMLInputElement>('.cf-search');
      if (search && view.query) {
        search.value = view.query;
        search.dispatchEvent(new Event('input'));
      }
    });
  }
}

const BOOT: Record<Page, () => void | Promise<void>> = {
  popup: () => bootPage('popup'),
  options: () => bootPage('options'),
  modal: bootModal,
  bind: bootBind,
};

// Resolve the booter BEFORE calling it: `BOOT[page]?.() ?? bootPage('popup')`
// falls through for every void booter, since they return undefined too.
const boot = BOOT[page] ?? BOOT.popup;
Promise.resolve(boot()).catch((e) => console.error('[harness] failed to boot', page, e));
