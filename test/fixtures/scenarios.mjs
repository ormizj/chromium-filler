/**
 * The fixture scenario catalog — one entry per *addressable* test scenario, not
 * per file. A board serves several postings from one HTML page, so the posting,
 * not the page, is what gets a URL here.
 *
 * Plain ESM with no imports so `e2e/server.mjs` can load it under bare node; the
 * Playwright spec imports the same file, so no URL is written down twice.
 *
 * `expect` is the one-line outcome a human should see — it is what the generated
 * index page shows next to each link, and what the E2E spec asserts.
 *
 * Nothing here has a site config: there are none any more. Every page is filled by
 * the same engine, on the strength of what its inputs ask.
 */

/**
 * Three origins on one server. A lesson is global, so the second origin is what
 * proves it: a question taught on the board fills on the employer's ATS.
 */
export const HOSTS = {
  /** The job board the user browses. */
  board: 'http://localhost:5199',
  /** The employer's own ATS — a different site to the extension. */
  employer: 'http://127.0.0.1:5199',
  /** A third origin, for anything that needs one more. */
  tracker: 'http://127.0.0.1:5200',
};

/** Flow groups, in the order the index page and the printed summary show them. */
export const FLOWS = [
  { id: 'fill', title: 'Filling — every input that is recognised, as it appears' },
  { id: 'teach', title: 'Learning — questions the extension does not know yet, answered by you' },
  { id: 'safety', title: 'Left alone — forms that are none of its business' },
  { id: 'session', title: 'Queue session' },
];

const site = (host, file, query = '') => `${host}/sites/${file}.html${query}`;

export const ATS_URL = site(HOSTS.employer, 'ats-form');

export const SCENARIOS = [
  /* ---------------- Filling ---------------- */
  {
    id: 'slow-boards',
    flow: 'fill',
    title: 'SlowBoards — form injected ~2s after load',
    url: site(HOSTS.board, 'slow-boards'),
    expect: 'every field is filled as the form appears, CV attached',
  },
  {
    id: 'modal-lever',
    flow: 'fill',
    title: 'ModalLever — the form exists only once "Apply" is pressed, no ids',
    url: site(HOSTS.board, 'modal-lever'),
    expect: 'press Apply: the fields are filled as the modal opens; press "Add résumé": the CV goes in',
  },
  {
    id: 'cv-confirm',
    flow: 'fill',
    title: 'DialogATS — the CV upload lives in a dialog',
    url: site(HOSTS.board, 'cv-confirm'),
    expect: 'fills the form and drops the CV in the dialog; nothing is sent',
  },
  {
    id: 'chaos-form',
    flow: 'fill',
    title: 'ChaosForm — hashed ids, multi-step, one disguised field, one guessed',
    url: site(HOSTS.board, 'chaos-form'),
    expect: '"Where are you located?" is new — type your city and it is learned; the placeholder-only phone is to check',
  },
  {
    id: 'quick-plain',
    flow: 'fill',
    title: 'QuickBoard — a plain posting',
    url: site(HOSTS.board, 'quick-board', '?job=plain'),
    expect: 'fills in place; never follows the sidebar link',
  },
  {
    id: 'quick-uploads',
    flow: 'fill',
    title: 'QuickBoard — the cover letter is an upload, not a textarea',
    url: site(HOSTS.board, 'quick-board', '?job=uploads'),
    expect: 'each upload takes its own document: the CV to "Résumé", the cover letter to "Cover letter"',
  },
  {
    id: 'upload-widget',
    flow: 'fill',
    title: 'UploadKit — an upload box the site re-draws after taking the file',
    url: site(HOSTS.board, 'upload-widget'),
    expect: 'the CV is uploaded once, not once per re-draw; pressing Remove leaves the box empty',
  },
  {
    id: 'upload-clears',
    flow: 'fill',
    title: 'UploadKit — an upload box the site empties after taking the file',
    url: site(HOSTS.board, 'upload-widget', '?clear=1'),
    expect: 'the CV is uploaded once — not again when the page is looked at again, nor on Fill again',
  },
  {
    id: 'upload-draft',
    flow: 'fill',
    title: 'UploadKit — the page already holds the CV (a kept draft, a reload)',
    url: site(HOSTS.board, 'upload-widget', '?draft=1'),
    expect: 'nothing is uploaded; the card says cv.pdf is already on this page',
  },
  {
    id: 'upload-strict',
    flow: 'fill',
    title: 'StrictUpload — a widget that checks the file\'s type, and a photo box',
    url: site(HOSTS.board, 'upload-strict'),
    expect: 'the CV goes into "Résumé" as a PDF even when it was stored without a type; "Profile photo" is left empty',
  },
  {
    id: 'upload-late',
    flow: 'fill',
    title: 'LateUpload — an upload box that is not ready when the page shows it',
    url: site(HOSTS.board, 'upload-late'),
    expect: 'the CV goes in once the site has set its upload up: "Uploaded cv.pdf", no "Cannot read properties of undefined"',
  },
  {
    id: 'long-form',
    flow: 'fill',
    title: 'LongForm — a form that runs far past the fold',
    url: site(HOSTS.board, 'long-form'),
    expect: 'every box is filled, the last at the very bottom, and the page stays at its top',
  },
  {
    id: 'long-form-scrolls',
    flow: 'fill',
    title: 'LongForm — the site scrolls each box into view as it is focused',
    url: site(HOSTS.board, 'long-form', '?scroll=1'),
    expect: 'the page stays at its top all the same (holdScrollWhileFilling); off, it ends at the last box',
  },
  {
    id: 'phone-code',
    flow: 'fill',
    title: 'DialCode — the phone number as a dial-code list and the rest',
    url: site(HOSTS.board, 'phone-code'),
    expect: 'the list shows United States (+1); the box holds 555 123 4567, without the code',
  },
  {
    id: 'phone-prefix',
    flow: 'fill',
    title: 'PrefixHR — the phone number as a prefix list and the rest',
    url: site(HOSTS.board, 'phone-prefix'),
    expect: 'the list shows 020; the box holds 79460958',
  },
  {
    id: 'phone-us',
    flow: 'fill',
    title: 'ThreeBox — a US number in three boxes',
    url: site(HOSTS.board, 'phone-us'),
    expect: 'with a US number: 555 · 123 · 4567; with numbers that do not split that way, all three are left empty',
  },
  {
    id: 'latin-names',
    flow: 'fill',
    title: 'TwoScripts — the name in English and in Hebrew',
    url: site(HOSTS.board, 'latin-names'),
    expect: 'with a Latin and a Hebrew name kept: the English boxes hold Ada · Lovelace, the Hebrew ones אדה · לאבלייס',
  },
  {
    id: 'styled-controls',
    flow: 'fill',
    title: 'StyledHR — restyled radios, a select behind its widget, a web component, a login in the header',
    url: site(HOSTS.board, 'styled-controls'),
    expect: 'No is picked, London chosen, 7 years, email and phone filled, Last name inside the component filled; the header login stays empty',
  },
  {
    id: 'dropdowns',
    flow: 'fill',
    title: 'ListHR — lists a site drew: country names for a dial code, a typeahead, a list button, a datalist, places',
    url: site(HOSTS.board, 'dropdowns'),
    expect: 'with an Israeli number kept: Israel · 54-123-4567, Country Israel, 7 years, "No — I do not need sponsorship"; City is left for you — pick "London, UK" and it is filled on the next form',
  },
  {
    id: 'dropdowns-elsewhere',
    flow: 'fill',
    title: 'ListHR on another site — what you picked for City is filled',
    url: site(HOSTS.tracker, 'dropdowns'),
    expect: 'City holds "London, UK" once you picked it on the first site',
  },
  {
    id: 'ats-form',
    flow: 'fill',
    title: 'AcmeATS — an employer form on another origin',
    url: ATS_URL,
    expect: 'filled by the same engine, and by any lesson learned on the board; "Additional information" takes yours',
  },
  {
    id: 'embedded',
    flow: 'fill',
    title: 'Acme Careers — the ATS form embedded in an iframe from another origin',
    url: site(HOSTS.board, 'embedded'),
    expect: 'the form inside the frame is filled, and its rows are on the card the page draws',
  },

  /* ---------------- Teaching ---------------- */
  {
    id: 'questions',
    flow: 'teach',
    title: 'QuestionBoard — questions outside the built-in fields',
    url: site(HOSTS.board, 'questions'),
    expect: 'your own fields answer the years and the visa radio; typing your first name into "Preferred name" learns it for every site; replacing "Name" under Reference 1 stops filling it there only, and never changes your profile; your first LinkedIn answer is saved to the empty detail; click into "Tell us more about yourself" and press "Set field" to bind it; a tick box, the languages you tick and why you want to work here are remembered and filled on the employer\'s site',
  },

  /* ---------------- Left alone ---------------- */
  {
    id: 'login',
    flow: 'safety',
    title: 'SomeShop — a login form, a search box, a card number',
    url: site(HOSTS.board, 'login'),
    expect: 'nothing is filled; the pill says the extension is on, and nothing else appears',
  },

  /* ---------------- Session ---------------- */
  {
    id: 'queue-seed',
    flow: 'session',
    title: 'Queue seed — 12 postings, one per line',
    url: `${HOSTS.board}/queue-seed.txt`,
    expect: 'paste into Options → Queue → Import to drive a real session',
  },
];

/** How many postings `/queue-seed.txt` serves. */
export const QUEUE_SEED_SIZE = 12;

/** The seeded session URLs — distinct postings of one plain board. */
export function queueSeedUrls() {
  return Array.from(
    { length: QUEUE_SEED_SIZE },
    (_, i) => site(HOSTS.board, 'quick-board', `?job=plain&n=${i + 1}`),
  );
}

/** Look a scenario URL up by id. Throws rather than returning undefined: a typo'd id is a bug. */
export function urlFor(id) {
  const found = SCENARIOS.find((s) => s.id === id);
  if (!found) throw new Error(`unknown scenario: ${id}`);
  return found.url;
}

/** Scenarios of one flow, in catalog order. */
export function byFlow(flow) {
  return SCENARIOS.filter((s) => s.flow === flow);
}
