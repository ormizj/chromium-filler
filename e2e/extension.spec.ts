/**
 * End-to-end: load the real built extension into Chromium and run it against the
 * fixture scenarios. If these pass, the fill engine works on genuinely nasty
 * markup — late forms, modal forms, hashed ids, a form in another origin's
 * iframe — what it learns from your typing carries across sites, nothing is ever
 * filled where it must not be, the on/off switch reaches every tab, and the queue
 * knows its tabs.
 *
 * There are no site configs: every page is filled by the same engine. URLs come
 * from `test/fixtures/scenarios.mjs` (via `urlFor`), the same catalog the fixture
 * server prints and indexes.
 *
 * Prereq: `npm run build` (loads dist/). Extensions require a persistent context.
 */
import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import type { JobUrlEntry } from '../src/shared/types';
import { MSG } from '../src/shared/messages';
import { ACTION_LABELS, BIND_TEXT, learnText } from '../src/shared/labels';
import type { Locator } from '@playwright/test';
import { HOSTS, queueSeedUrls, urlFor } from '../test/fixtures/scenarios.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(DIR, '../dist');
const HEADED = process.env.PW_HEADED === '1';

const PROFILE = {
  values: {
    firstName: 'Ada', lastName: 'Lovelace', fullName: 'Ada Lovelace',
    email: 'ada@example.com', phone: '+1 555 123 4567', phoneLocal: '020 7946 0958', city: 'London',
    coverLetter: 'I love building widgets.',
    additionalInfo: 'Available from March.',
  },
  keywords: {},
  customFields: [
    { id: 'c_years', label: 'Years of experience', kind: 'text', value: '7', keywords: [] },
    { id: 'c_visa', label: 'Visa sponsorship', kind: 'yesNo', value: 'No', keywords: [] },
  ],
};

let context: BrowserContext;
let extId: string;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  // Loudly, not `test.skip`: a run with no `dist/` must not report success.
  if (!fs.existsSync(path.join(DIST, 'manifest.json'))) {
    throw new Error(
      `No built extension at ${DIST}. Run \`npm run build\` before \`npm run test:e2e\`.`,
    );
  }

  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: !HEADED,
    args: [
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
    ],
  });

  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 30_000 });
  extId = new URL(sw.url()).host;

  // Seed profile / settings (+ a CV via the real options file input).
  const opts = await context.newPage();
  await opts.goto(`chrome-extension://${extId}/src/options/options.html`);
  await opts.waitForFunction(() => document.body.dataset.ready === '1');
  await opts.evaluate(async ({ profile }) => {
    await chrome.storage.local.set({ profile, lessons: [], settings: {} });
  }, { profile: PROFILE });
  await opts.setInputFiles('#cv-input', {
    name: 'cv.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test cv'),
  });
  await opts.setInputFiles('#cover-input', {
    name: 'cover.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test cover'),
  });
  await opts.waitForTimeout(400);
  await opts.close();
});

test.afterAll(async () => {
  await context?.close();
});

/* ---------------- Extension-storage helpers ---------------- */

/**
 * Run something on an extension page, where the `chrome.*` APIs are available.
 *
 * Waits for the options page to finish booting first. `load` fires while `main`
 * is still awaiting its reads — so a helper that writes storage the instant the
 * page loads can be overtaken by a render of the state from before it ran.
 */
async function onExtensionPage<T>(fn: (page: Page) => Promise<T>): Promise<T> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extId}/src/options/options.html`);
  await page.waitForFunction(() => document.body.dataset.ready === '1');
  try {
    return await fn(page);
  } finally {
    await page.close();
  }
}

async function readJobUrls(): Promise<JobUrlEntry[]> {
  return onExtensionPage((page) => page.evaluate(
    async () => ((await chrome.storage.local.get('jobUrls')).jobUrls ?? []) as JobUrlEntry[],
  ));
}

/** What the database says about one URL, or nothing if it has never heard of it. */
async function statusOf(url: string): Promise<string | undefined> {
  return (await readJobUrls()).find((e) => e.url === url)?.status;
}

async function patchSettings(patch: Record<string, unknown>): Promise<void> {
  await onExtensionPage((page) => page.evaluate(async (p) => {
    const current = (await chrome.storage.local.get('settings')).settings ?? {};
    await chrome.storage.local.set({ settings: { ...current, ...p } });
  }, patch));
}

/** Poll the job-URL database until `check` passes (the link is written async). */
async function waitForJobUrl(
  url: string,
  check: (entry: JobUrlEntry) => boolean,
  timeoutMs = 20_000,
): Promise<JobUrlEntry> {
  const deadline = Date.now() + timeoutMs;
  let last: JobUrlEntry | undefined;
  while (Date.now() < deadline) {
    last = (await readJobUrls()).find((e) => e.url === url);
    if (last && check(last)) return last;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`job URL never matched: ${url} (last seen: ${JSON.stringify(last)})`);
}

/**
 * Open the review card. Off the queue it starts folded to its pill — it only
 * appears at all because something was filled — so a test that reads the card
 * presses the pill first, the way a user does.
 */
async function openCard(page: Page): Promise<void> {
  const card = page.locator('.cf-card');
  if (await card.count()) return;
  // The pill's own button: while a saved answer's Undo sits beside it, `.cf-pill` is
  // the pair, and a press on its middle could land on Undo.
  await page.locator('button.cf-pill, .cf-pill-main').click({ timeout: 20_000 });
  await expect(card).toBeVisible();
}

/** The field chip beside the box the user is in. */
function fieldChip(page: Page): Locator {
  return page.locator('#chromium-filler-bind-host .cf-bchip');
}

/** One choice in the field chip's menu. */
function menuItem(page: Page, label: string | RegExp): Locator {
  return page.locator('#chromium-filler-bind-host .cf-bmenu button', { hasText: label });
}

/**
 * Choose a value in the open field menu, the way a user reaches one that is not
 * listed: a long menu shows only recent picks, so type its name into the search first.
 */
async function choose(page: Page, label: string): Promise<void> {
  const search = page.locator('#chromium-filler-bind-host .cf-search');
  if (await search.count()) await search.fill(label);
  await menuItem(page, label).first().click();
}

/** The report row whose question is `question`. */
function row(page: Page, question: string | RegExp) {
  return page.locator('.cf-report .cf-row', { has: page.locator('.cf-field b', { hasText: question }) });
}

/**
 * The user answering a question: type into the box, then leave it. CDP's typing is
 * a trusted event, and Tab's blur fires the trusted `change` the extension learns on.
 */
async function answer(box: Locator, value: string): Promise<void> {
  await box.fill(value);
  await box.press('Tab');
}

/** Show the view of its tab's section switch that holds `sectionId`, as a user does. */
async function showSection(page: Page, sectionId: string): Promise<void> {
  await page.locator(`.seg-btn[data-sections~="${sectionId}"]`).click();
}

async function setLessons(lessons: unknown[]): Promise<void> {
  await onExtensionPage((p) => p.evaluate(async (l) => { await chrome.storage.local.set({ lessons: l }); }, lessons));
}

async function readLessons(): Promise<Array<{ label: string; target: unknown; signature: Record<string, unknown> }>> {
  return onExtensionPage((p) => p.evaluate(async () => (await chrome.storage.local.get('lessons')).lessons ?? []));
}

/** The lesson for one question, as soon as it is stored. */
async function lessonFor(label: string) {
  let found: Awaited<ReturnType<typeof readLessons>>[number] | undefined;
  await expect.poll(async () => {
    found = (await readLessons()).find((l) => l.label === label);
    return !!found;
  }, { timeout: 10_000 }).toBe(true);
  return found!;
}

interface StoredField { id: string; label: string; kind: string; value: string; keywords: string[]; learned?: boolean }

async function readProfile(): Promise<{ values: Record<string, string>; customFields: StoredField[] }> {
  return onExtensionPage((p) => p.evaluate(async () => (await chrome.storage.local.get('profile')).profile));
}

/** Put the seeded profile back — a test that saves a first answer changes it. */
async function resetProfile(): Promise<void> {
  await onExtensionPage((p) => p.evaluate(async (profile) => { await chrome.storage.local.set({ profile }); }, PROFILE));
}

/** Forget every lesson, and every answer remembered from a page. */
async function clearLearning(): Promise<void> {
  await onExtensionPage((p) => p.evaluate(async () => {
    const { profile } = await chrome.storage.local.get('profile');
    const kept = profile
      ? { profile: { ...profile, customFields: (profile.customFields ?? []).filter((f: { learned?: boolean }) => !f.learned) } }
      : {};
    await chrome.storage.local.set({ lessons: [], ...kept });
  }));
}

/** The answers remembered from pages, as stored. */
async function learnedFields(): Promise<StoredField[]> {
  return ((await readProfile()).customFields ?? []).filter((f) => f.learned);
}

const filesIn = (page: Page, sel: string) => page.locator(sel).evaluate(
  (el) => [...((el as HTMLInputElement).files ?? [])].map((f) => f.name),
);

/* ---------------- Filling ---------------- */

test('SlowBoards: fills the late-injected form + attaches CV, with no config at all', async () => {
  const page = await context.newPage();
  await page.goto(urlFor('slow-boards'));

  await expect(page.locator('#first_name')).toHaveValue('Ada', { timeout: 20_000 });
  await expect(page.locator('#last_name')).toHaveValue('Lovelace');
  await expect(page.locator('#email')).toHaveValue('ada@example.com');
  await expect(page.locator('#phone')).toHaveValue('+1 555 123 4567');
  // Documents wait for the page to be still (`waitBeforeUploads`): poll for it.
  await expect.poll(() => filesIn(page, '#resume-file'), { timeout: 10_000 }).toEqual(['cv.pdf']);

  await page.close();
});

test('ModalLever: fields that appear only after "Apply" are filled as they appear', async () => {
  const page = await context.newPage();
  await page.goto(urlFor('modal-lever'));
  // Nothing to fill yet: the form does not exist until the button is pressed.
  await page.waitForTimeout(800);
  await expect(page.locator('#modal-form')).toHaveCount(0);

  await page.click('#apply-btn');
  await expect(page.getByLabel('Full name')).toHaveValue('Ada Lovelace', { timeout: 10_000 });
  await expect(page.getByLabel('Email address')).toHaveValue('ada@example.com');

  // And a second wave: the upload is injected by its own button.
  await page.click('#add-resume');
  await expect.poll(() => filesIn(page, '#resume-hidden'), { timeout: 10_000 }).toEqual(['cv.pdf']);
  await page.close();
});

/**
 * The cover letter is two things, and the page decides which. Most sites give
 * you a box to type into; some want a document. Both are held in the profile,
 * and neither is any use on the site that asks for the other.
 *
 * Two uploads side by side is the case that matters: the CV's "fall back to the
 * first file input" is what makes an unlabelled upload work at all, and it must
 * not reach across and take a control the page has clearly named.
 */
test('QuickBoard: a cover-letter upload takes the cover letter, not the CV', async () => {
  const page = await context.newPage();
  try {
    await page.goto(urlFor('quick-uploads'));
    await expect(page.locator('#email')).toHaveValue('ada@example.com');

    const attached = (sel: string) => page.locator(sel).evaluate(
      (el) => [...((el as HTMLInputElement).files ?? [])].map((f) => f.name),
    );
    await expect.poll(() => attached('#resume-file'), { timeout: 10_000 }).toEqual(['cv.pdf']);
    expect(await attached('#cover')).toEqual(['cover.pdf']);
  } finally {
    await page.close();
  }
});

/**
 * The upload loop. A widget that re-draws a fresh `<input type=file>` after taking
 * the file — and again on Remove — used to be filled on every re-draw: the CV sent
 * over and over, and the user's Remove undone at once. Each document goes in once.
 */
test('UploadKit: the CV is uploaded once, and the site\'s Remove sticks', async () => {
  const page = await context.newPage();
  const uploads = () => page.evaluate(() => (window as unknown as { __uploads: number }).__uploads);
  try {
    await page.goto(urlFor('upload-widget'));
    await expect(page.locator('#uploaded')).toHaveText('cv.pdf', { timeout: 20_000 });
    // Long enough for several sweeps over the re-drawn box.
    await page.waitForTimeout(2_000);
    expect(await uploads()).toBe(1);

    await page.click('#remove');
    await page.waitForTimeout(2_000);
    expect(await filesIn(page, '#resume')).toEqual([]);
    await expect(page.locator('#uploaded')).toHaveCount(0);
    expect(await uploads()).toBe(1);
  } finally {
    await page.close();
  }
});

/*
 * "This input does not support …": a CV stored with no type (a phone's picker, a cloud
 * drive) reached the site as application/octet-stream, and a widget that checks the
 * type refused it — the same PDF picked by hand went in. It goes in as a PDF now, and
 * never into a box that takes images only.
 */
test('StrictUpload: a CV stored without a type goes in as a PDF, and never into the photo box', async () => {
  const stored = await onExtensionPage((page) => page.evaluate(async () => {
    const { cv } = await chrome.storage.local.get('cv');
    await chrome.storage.local.set({ cv: { ...cv, type: '' } });
    return cv;
  }));
  const page = await context.newPage();
  try {
    await page.goto(urlFor('upload-strict'));
    await expect(page.locator('#resume-msg')).toHaveText('Uploaded cv.pdf', { timeout: 20_000 });
    expect(await page.evaluate(() => (window as unknown as { __refused: number }).__refused)).toBe(0);
    expect(await filesIn(page, '#photo')).toEqual([]);
  } finally {
    await page.close();
    await onExtensionPage((p) => p.evaluate(async (cv) => { await chrome.storage.local.set({ cv }); }, stored));
  }
});

/*
 * "Cannot read properties of undefined (reading 'uploadFile')": Greenhouse sets each
 * upload box up with a request made after the form mounts, and a CV handed over before
 * it returns failed on the site's side — and, on record as attached, was never tried
 * again. Documents wait for the page to load and be still (`waitBeforeUploads`).
 */
test('LateUpload: the CV waits until the site can take it', async () => {
  const page = await context.newPage();
  try {
    await page.goto(urlFor('upload-late'));
    await expect(page.locator('#resume-msg')).toHaveText('Uploaded cv.pdf', { timeout: 20_000 });
    const counts = await page.evaluate(() => {
      const w = window as unknown as { __failed: number; __uploads: number };
      return { failed: w.__failed, uploads: w.__uploads };
    });
    expect(counts).toEqual({ failed: 0, uploads: 1 });
  } finally {
    await page.close();
  }
});

test('LateUpload: with the wait off, the site is too early — the failure the wait is for', async () => {
  await patchSettings({ waitBeforeUploads: false });
  const page = await context.newPage();
  try {
    await page.goto(urlFor('upload-late'));
    await expect(page.locator('#resume-msg')).toContainText('Cannot read properties of undefined', { timeout: 20_000 });
  } finally {
    await patchSettings({ waitBeforeUploads: true });
    await page.close();
  }
});

/*
 * The page jumped to its bottom as it loaded: each fill visited its box (focus, write,
 * blur), and the focus scrolled it into view — the last box filled was the lowest.
 * Our visits never scroll now, and a site that scrolls on focus itself is put back.
 */
test('LongForm: filling a long form leaves the page at its top', async () => {
  const page = await context.newPage();
  try {
    await page.goto(urlFor('long-form'));
    await expect(page.locator('#last_name')).toHaveValue('Lovelace');
    await expect(page.locator('#first_name')).toHaveValue('Ada');
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  } finally {
    await page.close();
  }
});

test('LongForm: a site that scrolls each box into view is put back', async () => {
  const page = await context.newPage();
  try {
    await page.goto(urlFor('long-form-scrolls'));
    await expect(page.locator('#last_name')).toHaveValue('Lovelace');
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  } finally {
    await page.close();
  }
});

test('LongForm: with the hold off, that site ends at its last box — the jump the hold is for', async () => {
  await patchSettings({ holdScrollWhileFilling: false });
  const page = await context.newPage();
  try {
    await page.goto(urlFor('long-form-scrolls'));
    await expect(page.locator('#last_name')).toHaveValue('Lovelace');
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(1000);
  } finally {
    await patchSettings({ holdScrollWhileFilling: true });
    await page.close();
  }
});

/*
 * The other widget: it takes the file, lists it, and empties the same box. The attach
 * is on record from the moment the file was handed over, so nothing that looks at the
 * page again — a profile change in Options, a lesson learned, Fill again — sends it twice.
 */
test('UploadKit: a box the site empties after taking the CV is not sent it again', async () => {
  const page = await context.newPage();
  const uploads = () => page.evaluate(() => (window as unknown as { __uploads: number }).__uploads);
  // The page lists the name it took, which `skipFilesOnForm` would also catch: off,
  // so this holds the attach record on its own.
  await patchSettings({ skipFilesOnForm: false });
  try {
    await page.goto(urlFor('upload-clears'));
    await expect(page.locator('#uploaded')).toHaveText('cv.pdf', { timeout: 20_000 });
    expect(await filesIn(page, '#resume')).toEqual([]);
    expect(await uploads()).toBe(1);

    // A change in storage makes every tab look again at what is still open.
    await onExtensionPage((p) => p.evaluate(async () => {
      const { profile } = await chrome.storage.local.get('profile');
      await chrome.storage.local.set({ profile: { ...profile, values: { ...profile.values, city: 'Elsewhere' } } });
    }));
    await page.waitForTimeout(1_500);
    expect(await uploads()).toBe(1);

    await openCard(page);
    // Attached — not "Not attached yet", which is what an emptied box used to read as.
    await expect(row(page, 'Résumé').locator('small')).toHaveText(/· cv\.pdf$/);
    await page.locator('.cf-footer-actions > button', { hasText: 'Fill again' }).click();
    await page.waitForTimeout(1_500);
    expect(await uploads()).toBe(1);
  } finally {
    await patchSettings({ skipFilesOnForm: true });
    await resetProfile();
    await page.close();
  }
});

/*
 * A page that already shows the CV — a draft the site kept, a reload after the upload —
 * has it. Neither its box nor any other gets it again.
 */
test('UploadKit: a page that already shows the CV is not sent it', async () => {
  const page = await context.newPage();
  const uploads = () => page.evaluate(() => (window as unknown as { __uploads: number }).__uploads);
  try {
    await page.goto(urlFor('upload-draft'));
    await expect(page.locator('#email')).toHaveValue('ada@example.com', { timeout: 20_000 });
    await page.waitForTimeout(1_500);
    expect(await uploads()).toBe(0);
    expect(await filesIn(page, '#resume')).toEqual([]);

    await openCard(page);
    await expect(row(page, 'Résumé').locator('small')).toHaveText(/cv\.pdf is already on this page/);
  } finally {
    await page.close();
  }
});

/*
 * A phone number asked for in parts. Each box gets its part of the user's number —
 * read off the two numbers in the profile, never stored — and a box too short for a
 * whole number never gets one.
 */
test('DialCode: a dial-code list takes the code, the box beside it the number without it', async () => {
  const page = await context.newPage();
  try {
    await page.goto(urlFor('phone-code'));
    await expect(page.locator('#name')).toHaveValue('Ada Lovelace', { timeout: 20_000 });
    await expect(page.locator('#code')).toHaveValue('US');
    await expect(page.locator('#number')).toHaveValue('555 123 4567');
  } finally {
    await page.close();
  }
});

test('PrefixHR: a prefix list takes the prefix, the short box the digits after it', async () => {
  const page = await context.newPage();
  try {
    await page.goto(urlFor('phone-prefix'));
    await expect(page.locator('#email')).toHaveValue('ada@example.com', { timeout: 20_000 });
    await expect(page.locator('#prefix')).toHaveValue('020');
    await expect(page.locator('#rest')).toHaveValue('79460958');
  } finally {
    await page.close();
  }
});

test('ThreeBox: a US number fills three boxes; one that does not split that way fills none', async () => {
  const page = await context.newPage();
  const boxes = () => Promise.all(['#area', '#exchange', '#line'].map((s) => page.locator(s).inputValue()));
  try {
    // The seeded local number is a UK one: 020 · 7946 · 0958 does not go into 3/3/4,
    // so none of it goes in — and the whole number is never squeezed into a box.
    await page.goto(urlFor('phone-us'));
    await expect(page.locator('#email')).toHaveValue('ada@example.com', { timeout: 20_000 });
    await page.waitForTimeout(1_000);
    expect(await boxes()).toEqual(['', '', '']);

    await onExtensionPage((p) => p.evaluate(async (profile) => {
      await chrome.storage.local.set({
        profile: { ...profile, values: { ...profile.values, phone: '+1 (555) 123-4567', phoneLocal: '(555) 123-4567' } },
      });
    }, PROFILE));
    await page.reload();
    await expect(page.locator('#area')).toHaveValue('555', { timeout: 20_000 });
    expect(await boxes()).toEqual(['555', '123', '4567']);
  } finally {
    await page.close();
    await resetProfile();
  }
});

test('TwoScripts: the English boxes take the Latin name, the Hebrew ones the name as written', async () => {
  const page = await context.newPage();
  try {
    await onExtensionPage((p) => p.evaluate(async (profile) => {
      await chrome.storage.local.set({
        profile: {
          ...profile,
          values: {
            ...profile.values,
            firstName: 'אדה', lastName: 'לאבלייס', fullName: 'אדה לאבלייס',
            firstNameLatin: 'Ada', lastNameLatin: 'Lovelace', fullNameLatin: 'Ada Lovelace',
          },
        },
      });
    }, PROFILE));
    await page.goto(urlFor('latin-names'));
    await expect(page.locator('#email')).toHaveValue('ada@example.com', { timeout: 20_000 });
    await expect(page.locator('#en-first')).toHaveValue('Ada');
    await expect(page.locator('#en-last')).toHaveValue('Lovelace');
    await expect(page.locator('#he-first')).toHaveValue('אדה');
    await expect(page.locator('#he-last')).toHaveValue('לאבלייס');
  } finally {
    await page.close();
    await resetProfile();
  }
});

test('ChaosForm: the disguised city is new; typing your city learns it, without moving a row', async () => {
  await clearLearning();
  const page = await context.newPage();
  await page.goto(urlFor('chaos-form'));

  await expect(page.getByLabel('Given name')).toHaveValue('Ada', { timeout: 20_000 });
  await expect(page.getByLabel('Family name')).toHaveValue('Lovelace');
  await expect(page.getByLabel('Email address')).toHaveValue('ada@example.com');
  // Step 2 is only shown once "Next" is pressed — a class flip, not new markup —
  // and its fields are filled as it appears.
  await page.click('#next-btn');
  await expect(page.getByLabel('Cover letter')).toHaveValue('I love building widgets.', { timeout: 10_000 });
  await expect.poll(async () => (await filesIn(page, 'input[type=file]')).length, { timeout: 10_000 }).toBe(1);

  await expect(page.getByLabel('Where are you located?')).toHaveValue('');
  await openCard(page);
  const city = row(page, 'Where are you located?');
  await expect(city.locator('.cf-dot.none')).toBeVisible();
  // Nothing to press: the report only reports.
  await expect(city.locator('button')).toHaveCount(0);

  // Answered with the profile's city, it is learned in place — the row does not move,
  // and the box keeps exactly what was typed.
  const before = await page.locator('.cf-report .cf-row .cf-field b').allTextContents();
  await answer(page.getByLabel('Where are you located?'), 'london');
  await expect(city.locator('.cf-tag')).toHaveText(ACTION_LABELS.learned);
  await expect(page.getByLabel('Where are you located?')).toHaveValue('london');
  expect(await page.locator('.cf-report .cf-row .cf-field b').allTextContents()).toEqual(before);
  expect((await lessonFor('Where are you located?')).target).toEqual({ field: 'city' });
  await page.close();

  // The next visit fills it.
  const again = await context.newPage();
  await again.goto(urlFor('chaos-form'));
  await expect(again.getByLabel('Given name')).toHaveValue('Ada', { timeout: 20_000 });
  await again.click('#next-btn');
  await expect(again.getByLabel('Where are you located?')).toHaveValue('London', { timeout: 10_000 });
  await again.close();
  await clearLearning();
});

test('ChaosForm: typing the value a guess would have filled makes the guess a lesson', async () => {
  await clearLearning();
  const page = await context.newPage();
  await page.goto(urlFor('chaos-form'));
  await expect(page.getByLabel('Email address')).toHaveValue('ada@example.com', { timeout: 20_000 });
  const phone = page.locator('input[placeholder="Phone"]');
  await expect(phone).toHaveValue('');

  await openCard(page);
  const r = row(page, 'Phone');
  await expect(r.locator('.cf-dot.low')).toBeVisible();
  await answer(phone, '+1 555 123 4567');
  await expect(r.locator('.cf-tag')).toHaveText(ACTION_LABELS.learned);
  expect((await lessonFor('Phone')).target).toEqual({ field: 'phone' });
  await page.close();
  await clearLearning();
});

/* ---------------- Learning ---------------- */

test('Questions: your own fields answer a box, and a yes/no radio group', async () => {
  const page = await context.newPage();
  await page.goto(urlFor('questions'));
  await expect(page.locator('#q-years')).toHaveValue('7', { timeout: 20_000 });
  await expect(page.locator('#visa-no')).toBeChecked();
  await expect(page.locator('#q-given')).toHaveValue('Ada');
  await page.close();
});

test('Questions: a question learned on one site fills the same question on another', async () => {
  await clearLearning();
  const board = await context.newPage();
  await board.goto(urlFor('questions'));
  await expect(board.locator('#q-email')).toHaveValue('ada@example.com', { timeout: 20_000 });
  await expect(board.locator('#q-preferred')).toHaveValue('');
  // Typing without leaving the box learns nothing yet.
  await board.locator('#q-preferred').fill('Ada');
  await board.waitForTimeout(500);
  expect((await readLessons()).some((l) => l.label === 'Preferred name')).toBe(false);
  await board.locator('#q-preferred').press('Tab');
  expect((await lessonFor('Preferred name')).target).toEqual({ field: 'firstName' });
  await board.close();

  // The same page from a different origin: a different site to the extension.
  const ats = await context.newPage();
  await ats.goto(`${HOSTS.employer}/sites/questions.html`);
  await expect(ats.locator('#q-preferred')).toHaveValue('Ada', { timeout: 20_000 });
  await ats.close();
  await clearLearning();
});

test('Questions: typing over a filled value never changes your profile — the question gets its own answer, narrowly', async () => {
  await clearLearning();
  const page = await context.newPage();
  try {
    await page.goto(urlFor('questions'));
    // A bare "Name" reads as your full name, so the first one is filled with it —
    // and here that is wrong: it is a referee's name.
    await expect(page.locator('#ref1-name')).toHaveValue('Ada Lovelace', { timeout: 20_000 });
    // Every recognised box is named on the page, not only on a queue tab. (Scrolled
    // to: each fill focuses its box, which leaves the page at the last one written.)
    await page.locator('#q-given').scrollIntoViewIfNeeded();
    await expect(page.locator('[data-cf-tag]', { hasText: 'First name' })).toBeVisible();

    await answer(page.locator('#ref1-name'), 'Grace Hopper');
    await expect(page.locator('.cf-pill-text')).toHaveText('Remembered · Name');
    const lesson = await lessonFor('Name');
    // Only that box: an answer over a built-in's fill keeps every part of the input.
    expect(lesson.signature.section).toBe('reference 1');
    const [field] = await learnedFields();
    expect(field).toMatchObject({ label: 'Name', value: 'Grace Hopper', learned: true });
    expect(lesson.target).toEqual({ field: field.id });
    expect((await readProfile()).values.fullName).toBe('Ada Lovelace');
    await expect(page.locator('#ref1-name')).toHaveValue('Grace Hopper');
    await page.close();

    const again = await context.newPage();
    await again.goto(urlFor('questions'));
    await expect(again.locator('#ref1-name')).toHaveValue('Grace Hopper', { timeout: 20_000 });
    await again.close();
  } finally {
    if (!page.isClosed()) await page.close();
    await resetProfile();
    await clearLearning();
  }
});

test('Questions: an empty detail takes your first answer, with an Undo that empties it again', async () => {
  await clearLearning();
  const page = await context.newPage();
  try {
    await page.goto(urlFor('questions'));
    await expect(page.locator('#q-email')).toHaveValue('ada@example.com', { timeout: 20_000 });
    await expect(page.locator('#q-linkedin')).toHaveValue('');

    await answer(page.locator('#q-linkedin'), 'linkedin.com/in/ada');
    await expect.poll(async () => (await readProfile()).values.linkedin).toBe('linkedin.com/in/ada');
    await expect(page.locator('.cf-pill-text')).toHaveText('Remembered · LinkedIn');
    // Into the empty detail, not a new answer of its own.
    expect(await learnedFields()).toEqual([]);
    await openCard(page);
    await expect(row(page, 'LinkedIn profile').locator('.cf-tag')).toHaveText(ACTION_LABELS.learned);

    // Undo: the detail is empty again, and that box is set aside.
    await page.locator('.cf-undo').click();
    await expect.poll(async () => (await readProfile()).values.linkedin ?? '').toBe('');
    expect((await lessonFor('LinkedIn profile')).target).toEqual({ ignore: true });
    await expect(page.locator('#q-linkedin')).toHaveValue('linkedin.com/in/ada');
  } finally {
    if (!page.isClosed()) await page.close();
    await resetProfile();
    await clearLearning();
  }
});

test('Questions: the international number typed over the local one moves the box — the profile is untouched', async () => {
  await clearLearning();
  const page = await context.newPage();
  try {
    await page.goto(urlFor('questions'));
    await expect(page.locator('#q-local-phone')).toHaveValue('020 7946 0958', { timeout: 20_000 });
    // Written another way than the profile has it: still the same number.
    await answer(page.locator('#q-local-phone'), '+1 (555) 123-4567');
    expect((await lessonFor('Local phone')).target).toEqual({ field: 'phone' });
    const { values } = await readProfile();
    expect(values.phone).toBe('+1 555 123 4567');
    expect(values.phoneLocal).toBe('020 7946 0958');
  } finally {
    if (!page.isClosed()) await page.close();
    await resetProfile();
    await clearLearning();
  }
});

test('Learning: a tick box, a group of them and a long answer are remembered — and filled on another site', async () => {
  await clearLearning();
  const page = await context.newPage();
  const why = 'I rebuilt our ingestion pipeline on streaming, and cut the time from event to dashboard from hours to seconds.';
  try {
    await page.goto(urlFor('questions'));
    await expect(page.locator('#q-email')).toHaveValue('ada@example.com', { timeout: 20_000 });
    // Not a detail of the user's: nothing fills it.
    await expect(page.locator('#q-why')).toHaveValue('');
    await page.locator('#q-weekends').check();
    await page.locator('#lang-en').check();
    await page.locator('#lang-he').check();
    await answer(page.locator('#q-why'), why);
    await expect.poll(async () => (await learnedFields()).map((f) => [f.label, f.kind, f.value]).sort(), { timeout: 10_000 })
      .toEqual([
        ['Describe a project you are proud of', 'longText', why],
        ['I can work weekends', 'yesNo', 'Yes'],
        ['Which languages do you speak?', 'choices', 'English\nHebrew'],
      ]);
    await page.close();

    const ats = await context.newPage();
    await ats.goto(`${HOSTS.employer}/sites/questions.html`);
    await expect(ats.locator('#q-weekends')).toBeChecked({ timeout: 20_000 });
    await expect(ats.locator('#lang-en')).toBeChecked();
    await expect(ats.locator('#lang-he')).toBeChecked();
    await expect(ats.locator('#lang-fr')).not.toBeChecked();
    await expect(ats.locator('#q-why')).toHaveValue(why);
    // Our tick taken off is left off next time.
    await ats.locator('#q-weekends').uncheck();
    await expect.poll(async () => (await learnedFields()).find((f) => f.label === 'I can work weekends')?.value, { timeout: 10_000 })
      .toBe('No');
    await ats.close();
  } finally {
    if (!page.isClosed()) await page.close();
    await clearLearning();
  }
});

/* ---------------- The field chip ---------------- */

test('Field chip: a question it did not know is bound to one of your details — and filled on the next form', async () => {
  await clearLearning();
  const page = await context.newPage();
  try {
    await page.goto(urlFor('questions'));
    await expect(page.locator('#q-email')).toHaveValue('ada@example.com', { timeout: 20_000 });
    await expect(fieldChip(page)).toHaveCount(0);

    await page.locator('#q-more').click();
    await expect(fieldChip(page).locator('.cf-bchip-text')).toHaveText(BIND_TEXT.setField);
    await fieldChip(page).click();
    await choose(page, 'Additional information');
    await expect(page.locator('#q-more')).toHaveValue('Available from March.');
    await expect(fieldChip(page)).toBeHidden();
    expect((await lessonFor('Tell us more about yourself')).target).toEqual({ field: 'additionalInfo' });
    await page.close();

    const again = await context.newPage();
    await again.goto(urlFor('questions'));
    await expect(again.locator('#q-more')).toHaveValue('Available from March.', { timeout: 20_000 });
    await again.close();
  } finally {
    if (!page.isClosed()) await page.close();
    await clearLearning();
  }
});

test('Field chip: moving the local phone box to the international number replaces our own fill', async () => {
  await clearLearning();
  const page = await context.newPage();
  try {
    await page.goto(urlFor('questions'));
    await expect(page.locator('#q-local-phone')).toHaveValue('020 7946 0958', { timeout: 20_000 });
    await page.locator('#q-local-phone').click();
    await expect(fieldChip(page).locator('.cf-bchip-text')).toHaveText('Phone (local)');
    await fieldChip(page).click();
    await expect(menuItem(page, 'Phone (local)')).toHaveAttribute('aria-checked', 'true');
    await choose(page, 'Phone (international)');
    await expect(page.locator('#q-local-phone')).toHaveValue('+1 555 123 4567');
    expect((await lessonFor('Local phone')).target).toEqual({ field: 'phone' });
    expect((await readProfile()).values.phoneLocal).toBe('020 7946 0958');
  } finally {
    if (!page.isClosed()) await page.close();
    await clearLearning();
  }
});

test('Field chip: "Something else…" takes a wrong fill out, and learns what you type instead', async () => {
  await clearLearning();
  const page = await context.newPage();
  try {
    await page.goto(urlFor('questions'));
    await expect(page.locator('#ref1-name')).toHaveValue('Ada Lovelace', { timeout: 20_000 });
    await page.locator('#ref1-name').click();
    await fieldChip(page).click();
    await expect(menuItem(page, BIND_TEXT.somethingElse)).toHaveAttribute('role', 'menuitem');
    await menuItem(page, BIND_TEXT.somethingElse).click();
    await expect(page.locator('#ref1-name')).toHaveValue('');
    await expect(page.locator('#ref1-name')).toBeFocused();
    await expect(fieldChip(page)).toBeHidden();
    await expect(page.locator('.cf-pill-text')).toHaveText(learnText({ verb: 'wontFill', label: 'Name' }));
    await expect.poll(async () => (await lessonFor('Name'))?.target).toEqual({ ignore: true });

    // The referee's name, typed: it replaces "Won't fill" for this box, and nowhere else.
    await answer(page.locator('#ref1-name'), 'Grace Hopper');
    await expect(page.locator('.cf-pill-text')).toHaveText(learnText({ verb: 'remembered', label: 'Name' }));
    const [field] = await learnedFields();
    expect(field).toMatchObject({ value: 'Grace Hopper' });
    await expect.poll(async () => (await readLessons()).filter((l) => l.label === 'Name').map((l) => l.target))
      .toEqual([{ field: field.id }]);
    await page.close();

    const again = await context.newPage();
    await again.goto(urlFor('questions'));
    await expect(again.locator('#ref1-name')).toHaveValue('Grace Hopper', { timeout: 20_000 });
    await expect(again.locator('#ref2-name')).toHaveValue('Ada Lovelace');
    await again.close();
  } finally {
    if (!page.isClosed()) await page.close();
    await clearLearning();
  }
});

test('Field chip: a long menu leads with your own picks — never what was learned from typing — and searches the rest', async () => {
  await clearLearning();
  const page = await context.newPage();
  try {
    await page.goto(urlFor('questions'));
    await expect(page.locator('#q-local-phone')).toHaveValue('020 7946 0958', { timeout: 20_000 });
    const listed = page.locator('#chromium-filler-bind-host .cf-bmenu [role="menuitemradio"]');
    const search = page.locator('#chromium-filler-bind-host .cf-search');
    const hint = page.locator('#chromium-filler-bind-host .cf-bmenu-hint');

    // An answer learned from typing is no pick.
    await answer(page.locator('#q-notice'), '1 month');
    await expect(page.locator('.cf-pill-text')).toHaveText('Remembered · Notice period');

    await page.locator('#q-more').click();
    await fieldChip(page).click();
    await expect(search).toBeFocused();
    await expect(listed).toHaveCount(0);
    await expect(hint).toHaveText(/^Type to find one of your \d+ details\.$/);
    // Part of a value finds it; Enter takes it.
    await search.fill('7946');
    await expect(listed).toHaveCount(1);
    await expect(listed.first()).toContainText('Phone (local)');
    await page.keyboard.press('Escape');
    await expect(search).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(page.locator('#q-more')).toBeFocused();
    await page.keyboard.press('Escape');

    await page.locator('#q-local-phone').click();
    await fieldChip(page).click();
    await search.fill('international');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await lessonFor('Local phone'))?.target).toEqual({ field: 'phone' });
    expect((await lessonFor('Local phone')).chosen).toBe(true);
    await expect(page.locator('#q-local-phone')).toBeFocused();

    await page.locator('#q-more').click();
    await fieldChip(page).click();
    await expect(listed).toHaveCount(1);
    await expect(listed.first()).toContainText('Phone (international)');
  } finally {
    if (!page.isClosed()) await page.close();
    await clearLearning();
  }
});

test('Questions: an answer no field holds is remembered, and the next form that asks gets it', async () => {
  await clearLearning();
  const page = await context.newPage();
  try {
    await page.goto(urlFor('questions'));
    await expect(page.locator('#q-email')).toHaveValue('ada@example.com', { timeout: 20_000 });
    await expect(page.locator('#q-notice')).toHaveValue('');
    await answer(page.locator('#q-notice'), '1 month');
    await expect(page.locator('.cf-pill-text')).toHaveText('Remembered · Notice period');
    const [field] = await learnedFields();
    expect(field).toMatchObject({ label: 'Notice period', kind: 'text', value: '1 month' });
    expect((await lessonFor('Notice period')).target).toEqual({ field: field.id });
    await openCard(page);
    await expect(row(page, 'Notice period').locator('.cf-tag')).toHaveText(ACTION_LABELS.learned);
    await page.close();

    // Another site asking the same question gets the same answer.
    const ats = await context.newPage();
    await ats.goto(`${HOSTS.employer}/sites/questions.html`);
    await expect(ats.locator('#q-notice')).toHaveValue('1 month', { timeout: 20_000 });

    // A different answer there: the remembered one follows it — the same answer, updated.
    await answer(ats.locator('#q-notice'), '2 weeks');
    await expect(ats.locator('.cf-pill-text')).toHaveText('Updated · Notice period');
    await expect.poll(async () => (await learnedFields()).map((f) => [f.id, f.value]))
      .toEqual([[field.id, '2 weeks']]);
    await ats.close();

    // Options lists it under Your answers, marked, with the question it fills.
    const opts = await context.newPage();
    await opts.goto(`chrome-extension://${extId}/src/options/options.html#profile&at=custom-section`);
    await opts.waitForFunction(() => document.body.dataset.ready === '1');
    const card = opts.locator(`.custom-card[data-field="${field.id}"]`);
    await expect(card).toHaveClass(/is-learned/);
    await expect(card.locator('.chip-learned')).toContainText('“Notice period”');
    await opts.close();
  } finally {
    if (!page.isClosed()) await page.close();
    await clearLearning();
  }
});

test('Questions: Undo forgets a remembered answer and leaves the question to you', async () => {
  await clearLearning();
  const page = await context.newPage();
  try {
    await page.goto(urlFor('questions'));
    await expect(page.locator('#q-email')).toHaveValue('ada@example.com', { timeout: 20_000 });
    await answer(page.locator('#q-notice'), '1 month');
    await expect(page.locator('.cf-pill-text')).toHaveText('Remembered · Notice period');
    await page.locator('.cf-undo').click();
    await expect.poll(async () => (await learnedFields()).length).toBe(0);
    await expect.poll(async () => (await readLessons()).find((l) => l.label === 'Notice period')?.target)
      .toEqual({ ignore: true });
    await expect(page.locator('#q-notice')).toHaveValue('1 month');
    // The box is the user's on this page: answering again teaches nothing.
    await answer(page.locator('#q-notice'), '3 months');
    await page.waitForTimeout(500);
    expect(await learnedFields()).toEqual([]);
    await page.close();

    const again = await context.newPage();
    await again.goto(urlFor('questions'));
    await expect(again.locator('#q-email')).toHaveValue('ada@example.com', { timeout: 20_000 });
    await again.waitForTimeout(500);
    await expect(again.locator('#q-notice')).toHaveValue('');
    await again.close();
  } finally {
    if (!page.isClosed()) await page.close();
    await clearLearning();
  }
});

test('Questions: a "Yes" is remembered for its own question, and for no other', async () => {
  await clearLearning();
  const page = await context.newPage();
  try {
    await page.goto(urlFor('questions'));
    await expect(page.locator('#q-email')).toHaveValue('ada@example.com', { timeout: 20_000 });
    // A press, as a user makes it: a script's selectOption is not trusted, and is not learned from.
    await page.locator('#adult-yes').click();
    await expect(page.locator('.cf-pill-text')).toHaveText('Remembered · Are you over 18?');
    const [field] = await learnedFields();
    expect(field).toMatchObject({ kind: 'yesNo', value: 'Yes' });
    // The visa question is still the visa field's — a "Yes" links nothing else.
    expect((await readLessons()).map((l) => l.label)).toEqual(['Are you over 18?']);
    await page.close();

    const again = await context.newPage();
    await again.goto(urlFor('questions'));
    await expect(again.locator('#adult-yes')).toBeChecked({ timeout: 20_000 });
    await again.close();
  } finally {
    if (!page.isClosed()) await page.close();
    await clearLearning();
  }
});

test('Questions: a box you typed in is never written over, even by a new lesson', async () => {
  await setLessons([]);
  const page = await context.newPage();
  await page.goto(urlFor('questions'));
  await expect(page.locator('#q-email')).toHaveValue('ada@example.com', { timeout: 20_000 });
  await page.locator('#q-preferred').fill('Countess');

  // A lesson for that question arrives — as if taught on another tab.
  await setLessons([{
    id: 'l1', signature: { question: 'preferred name', kind: 'text' }, target: { field: 'firstName' },
    label: 'Preferred name', createdAt: Date.now(), hits: 0,
  }]);
  await page.waitForTimeout(800);
  await expect(page.locator('#q-preferred')).toHaveValue('Countess');
  await page.close();
  await clearLearning();
});

/* ---------------- Left alone ---------------- */

test('Login: a login form, a search box and a card number are never touched', async () => {
  const page = await context.newPage();
  await page.goto(urlFor('login'));
  await page.waitForTimeout(1500);
  for (const sel of ['#s-q', '#l-email', '#l-pass', '#cc']) await expect(page.locator(sel)).toHaveValue('');
  // Nothing filled: the one mark is the pill saying the extension is on.
  await expect(page.locator('.cf-pill')).toHaveText('On · learning');
  await expect(page.locator('.cf-card')).toHaveCount(0);
  // And typing in a login form teaches nothing.
  await answer(page.locator('#l-email'), 'ada@example.com');
  await page.waitForTimeout(500);
  expect(await readLessons()).toEqual([]);
  // Nor does clicking into a box there offer the field chip: none of it is a form of ours.
  await page.locator('#s-q').click();
  await page.locator('#l-email').click();
  await expect(fieldChip(page)).toHaveCount(0);
  await page.close();
});

test('Fill: restyled controls, a select behind its widget and a web component are filled; the header login is not', async () => {
  const page = await context.newPage();
  await page.goto(urlFor('styled-controls'));
  await expect(page.locator('#email')).toHaveValue('ada@example.com', { timeout: 20_000 });
  // An invalid type is the text box the browser draws.
  await expect(page.locator('#phone')).toHaveValue('+1 555 123 4567');
  // The radio hidden behind its pill, and the select behind its widget.
  await expect(page.locator('#visa-no')).toBeChecked();
  await expect(page.locator('#city')).toHaveValue('London');
  // "-- Select --" with a real value is a prompt, not an answer.
  await expect(page.locator('#years')).toHaveValue('7');
  // Inside the web component's shadow root.
  await expect(page.locator('apply-extra #ln')).toHaveValue('Lovelace');
  // The page-wide form's login block is left alone.
  await expect(page.locator('#login-email')).toHaveValue('');
  await page.close();
});

test('Dropdowns: lists a site drew are picked from — Israel for +972 — and a pick the user makes is learned', async () => {
  await clearLearning();
  await onExtensionPage((p) => p.evaluate(async (profile) => {
    await chrome.storage.local.set({
      profile: { ...profile, values: { ...profile.values, phone: '+972 54-123-4567', phoneLocal: '054-123-4567', country: 'Israel' } },
    });
  }, PROFILE));
  const page = await context.newPage();
  try {
    await page.goto(urlFor('dropdowns'));
    // A dial-code list that shows only countries: the country, never "+972" typed.
    await expect(page.locator('#dial')).toHaveValue('972', { timeout: 20_000 });
    await expect(page.locator('#num')).toHaveValue('54-123-4567');
    // A typeahead shows the pick beside its emptied box.
    await expect(page.locator('.rs__single-value')).toHaveText('Israel', { timeout: 10_000 });
    await expect(page.locator('#country-in')).toHaveValue('');
    // A list button.
    await expect(page.locator('#years')).toHaveText('7', { timeout: 10_000 });
    // A datalist: its option, not the bare "No".
    await expect(page.locator('#visa')).toHaveValue('No — I do not need sponsorship');
    // Places: two Londons, so nothing is picked and nothing left typed.
    await page.waitForTimeout(3_500);
    await expect(page.locator('#city')).toHaveValue('');
    await expect(page.locator('.pac-item')).toHaveCount(0);

    // The user picks one: it is remembered for this question.
    await page.locator('#city').click();
    await page.locator('#city').pressSequentially('Lon');
    await page.locator('.pac-item', { hasText: 'London, UK' }).first().click();
    await expect(page.locator('#city')).toHaveValue('London, UK');
    await expect.poll(async () => (await learnedFields()).map((f) => f.value), { timeout: 10_000 }).toContain('London, UK');
    await page.close();

    const elsewhere = await context.newPage();
    await elsewhere.goto(urlFor('dropdowns-elsewhere'));
    await expect(elsewhere.locator('#city')).toHaveValue('London, UK', { timeout: 20_000 });
    await elsewhere.close();
  } finally {
    if (!page.isClosed()) await page.close();
    await resetProfile();
    await clearLearning();
  }
});

/* ---------------- On / off ---------------- */

test('Switch: off in the popup pauses every tab; on brings them back', async () => {
  const page = await context.newPage();
  const popup = await context.newPage();
  try {
    await page.goto(urlFor('quick-plain'));
    await expect(page.locator('#email')).toHaveValue('ada@example.com', { timeout: 20_000 });
    await expect(page.locator('.cf-pill')).toBeVisible();

    await popup.goto(`chrome-extension://${extId}/src/popup/popup.html`);
    await expect(popup.locator('#on')).toBeChecked();
    // The popup is a tab of its own here, with no page behind it to report on —
    // so the switch is all there is to read on it.
    // Pressed where a user presses it — the track — as the Sync switch is below.
    await popup.locator('#on + .switch-track').click();
    await expect(popup.locator('#on')).not.toBeChecked();

    // The open tab stands down: no pill, no marks; what was filled stays filled.
    await expect(page.locator('.cf-pill')).toHaveCount(0);
    await expect(page.locator('#email')).toHaveValue('ada@example.com');

    // A page opened while paused is not filled.
    const paused = await context.newPage();
    await paused.goto(urlFor('quick-uploads'));
    await paused.waitForTimeout(1200);
    await expect(paused.locator('#email')).toHaveValue('');
    await expect(paused.locator('.cf-pill')).toHaveCount(0);

    // On again: it fills, live.
    await popup.locator('#on + .switch-track').click();
    await expect(popup.locator('#on')).toBeChecked();
    await expect(paused.locator('#email')).toHaveValue('ada@example.com', { timeout: 10_000 });
    await expect(paused.locator('.cf-pill')).toBeVisible();
    await paused.close();
  } finally {
    await patchSettings({ fillAutomatically: true });
    await popup.close();
    await page.close();
  }
});

test('Switch: the card\'s switch is the popup\'s — it says "Paused", then goes', async () => {
  const page = await context.newPage();
  try {
    await page.goto(urlFor('quick-plain'));
    await openCard(page);
    await page.locator('.cf-header .cf-switch .switch-track').click();
    await expect(page.locator('.cf-pill')).toContainText('Paused');
    await expect(page.locator('.cf-pill')).toHaveCount(0, { timeout: 10_000 });
    const on = await onExtensionPage((p) => p.evaluate(
      async () => (await chrome.storage.local.get('settings')).settings?.fillAutomatically,
    ));
    expect(on).toBe(false);
  } finally {
    await patchSettings({ fillAutomatically: true });
    await page.close();
  }
});

/* ---------------- Embedded forms ---------------- */

test('Embedded: a form in another origin\'s iframe is filled, and its rows are on the page\'s card', async () => {
  const page = await context.newPage();
  try {
    await page.goto(urlFor('embedded'));
    const frame = page.frameLocator('#ats-frame');
    await expect(frame.locator('#ats-email')).toHaveValue('ada@example.com', { timeout: 20_000 });
    await expect(frame.locator('#ats-first')).toHaveValue('Ada');
    await expect(frame.locator('#ats-comments')).toHaveValue('Available from March.');
    // Two numbers: a box that says only "Phone" takes the international one.
    await expect(frame.locator('#ats-phone')).toHaveValue('+1 555 123 4567');
    await expect(frame.locator('#ats-phone-local')).toHaveValue('020 7946 0958');
    // Drawn once, by the top frame, never inside the iframe.
    await expect(frame.locator('.cf-pill')).toHaveCount(0);
    await expect(page.locator('.cf-pill')).toContainText('filled');
    await openCard(page);
    await expect(page.locator('.cf-report')).toContainText('Email address');
  } finally {
    await page.close();
  }
});

/* ---------------- Popup ---------------- */

test('Popup: opens at a usable width (no vw sliver) and renders cleanly', async () => {
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));

  // Mimic the toolbar popup's constrained initial layout viewport: a vw-based
  // width collapses the panel to a blank sliver here (the original bug).
  await page.setViewportSize({ width: 40, height: 300 });
  await page.goto(`chrome-extension://${extId}/src/popup/popup.html`);
  await expect(page.locator('.wrap')).toBeVisible();

  const box = await page.locator('.wrap').boundingBox();
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(300); // regression guard for the sliver
  await expect(page.locator('#primary')).toBeVisible();
  expect(errors).toEqual([]);
  await page.close();
});

test('Popup: Queue and Options share one row beside the switch, and Queue opens the importer', async () => {
  const page = await context.newPage();
  await page.setViewportSize({ width: 360, height: 600 });
  await page.goto(`chrome-extension://${extId}/src/popup/popup.html`);
  await expect(page.locator('.links')).toBeVisible();
  await expect(page.locator('#teach')).toHaveCount(0);
  await expect(page.locator('header #on-switch')).toBeVisible();

  const tops: number[] = [];
  for (const id of ['#open-queue', '#open-options']) {
    const box = await page.locator(id).boundingBox();
    expect(box, id).not.toBeNull();
    tops.push(Math.round(box!.y));
  }
  expect(new Set(tops).size, 'the row wrapped into a column').toBe(1);

  const importer = context.waitForEvent('page');
  await page.locator('#open-queue').click();
  const importPage = await importer;
  await importPage.waitForLoadState();
  await expect(importPage.locator('#tab-queue')).toHaveAttribute('aria-selected', 'true');
  await expect(importPage.locator('#urls-paste')).toBeFocused();
  await expect(importPage.locator('#import-section')).toBeInViewport();
  await importPage.close();
  await page.close();
});

/* ---------------- Queue ---------------- */

test('Session: the queue marks its tabs, and closing one finishes it and opens the next', async () => {
  test.setTimeout(120_000);
  const BATCH = 2;
  const urls = queueSeedUrls();
  await onExtensionPage((page) => page.evaluate(async (list) => {
    const now = Date.now();
    await chrome.storage.local.set({
      jobUrls: list.map((url, i) => ({
        id: `seed-${i}`, url, status: 'new', addedAt: now, updatedAt: now,
        history: [{ status: 'new', at: now }],
      })),
    });
  }, urls));

  const jobTabs = (): Page[] => context.pages().filter((p) => p.url().includes('quick-board.html?job=plain&n='));
  const waitFor = async (predicate: () => boolean, what: string, timeoutMs = 30_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (predicate()) return;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`timed out waiting for ${what}`);
  };

  try {
    await onExtensionPage((page) => page.evaluate(
      ([type, batchSize]) => chrome.runtime.sendMessage({ type, batchSize }),
      [MSG.SESSION_START, BATCH] as [string, number],
    ));
    await waitFor(() => jobTabs().length === BATCH, `${BATCH} job tabs`);

    // A queue tab carries the queue on the card's pill, folded — it opens by itself
    // only with "Open the review when a page is filled" on.
    const first = jobTabs()[0];
    await first.waitForLoadState();
    await expect(first.locator('.cf-pill-queue')).toContainText('Queue', { timeout: 20_000 });
    await expect(first.locator('#email')).toHaveValue('ada@example.com');
    await expect(first.locator('.cf-pill')).toBeVisible({ timeout: 20_000 });
    await expect(first.locator('.cf-card')).toHaveCount(0);

    // Closing it finishes the posting and opens the next.
    const closedUrl = first.url();
    await first.close();
    await waitFor(() => jobTabs().length === BATCH && !jobTabs().some((p) => p.url() === closedUrl), 'a replacement posting');
    await waitForJobUrl(closedUrl, (e) => e.status === 'done');
  } finally {
    await onExtensionPage((page) => page.evaluate(
      (type) => chrome.runtime.sendMessage({ type }), MSG.SESSION_STOP as string,
    ));
    await Promise.all(jobTabs().map((p) => p.close()));
  }

  // A page the queue did not open has a pill with no queue on it, and no Next.
  const plain = await context.newPage();
  await plain.goto(urlFor('quick-uploads'));
  await expect(plain.locator('#email')).toHaveValue('ada@example.com', { timeout: 20_000 });
  await expect(plain.locator('.cf-pill')).toBeVisible({ timeout: 20_000 });
  await expect(plain.locator('.cf-pill-queue')).toHaveCount(0);
  await expect(plain.locator('[data-k="queue:next"]')).toHaveCount(0);
  await plain.close();
});

test('Session: a new queue counts only itself, and turns a paused extension on until it is over', async () => {
  test.setTimeout(120_000);
  // The last two: the session test before this one never opens them, so a
  // finish of its tabs landing late cannot mark these done.
  const urls = queueSeedUrls().slice(-2);
  const long = Date.now() - 2 * 86_400_000;
  // Yesterday's queue, finished: it must not be in today's total.
  await seedJobUrls([
    ...['https://yesterday.example/1', 'https://yesterday.example/2'].map((url) => jobEntry(url, {
      status: 'done', addedAt: long, updatedAt: long + 1000,
      history: [{ status: 'new', at: long }, { status: 'done', at: long + 1000 }],
    })),
    ...batchEntries(urls),
  ]);
  await patchSettings({ fillAutomatically: false, queueTurnsOn: true });
  const switchOn = () => onExtensionPage((page) => page.evaluate(
    async () => ((await chrome.storage.local.get('settings')).settings as { fillAutomatically: boolean }).fillAutomatically,
  ));

  const jobTabs = (): Page[] => context.pages().filter((p) => p.url().includes('quick-board.html?job=plain&n='));
  const waitFor = async (predicate: () => boolean | Promise<boolean>, what: string, timeoutMs = 30_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await predicate()) return;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`timed out waiting for ${what}`);
  };

  try {
    await onExtensionPage((page) => page.evaluate(
      ([type, batchSize]) => chrome.runtime.sendMessage({ type, batchSize }),
      [MSG.SESSION_START, 2] as [string, number],
    ));
    await waitFor(() => jobTabs().length === 2, '2 job tabs');
    expect(await switchOn()).toBe(true);

    const [first, second] = jobTabs();
    await first.waitForLoadState();
    // Filled, because starting the queue turned the switch on — and counted out
    // of this queue's two postings, not the four in the database.
    await expect(first.locator('#email')).toHaveValue('ada@example.com', { timeout: 20_000 });
    await expect(first.locator('.cf-pill-queue')).toHaveText('Queue 0/2', { timeout: 20_000 });

    // Finishing one moves the other tab's count without a reload.
    await first.close();
    await expect(second.locator('.cf-pill-queue')).toHaveText('Queue 1/2', { timeout: 20_000 });

    // The last tab closing ends the queue — and the switch goes back off.
    await second.close();
    await waitFor(async () => !(await switchOn()), 'the switch to go back off');
  } finally {
    await onExtensionPage((page) => page.evaluate(
      (type) => chrome.runtime.sendMessage({ type }), MSG.SESSION_STOP as string,
    ));
    await Promise.all(jobTabs().map((p) => p.close()));
    await patchSettings({ fillAutomatically: true });
  }
});

test('Session: a posting the queue opens joins the tab group the queue is in', async () => {
  test.setTimeout(150_000);
  const urls = queueSeedUrls().slice(0, 5);
  await seedJobUrls(batchEntries(urls));

  const jobTabs = (): Page[] => context.pages().filter((p) => p.url().includes('quick-board.html?job=plain&n='));
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extId}/src/options/options.html`);
  await options.waitForFunction(() => document.body.dataset.ready === '1');
  const optionsTab = () => options.evaluate(async () => (await chrome.tabs.getCurrent())!);
  /** The group of each tab the queue has open, asked of the browser itself. */
  const queueGroups = () => options.evaluate(async () => {
    const { queueTabs = {} } = await chrome.storage.session.get('queueTabs') as { queueTabs?: Record<string, string> };
    // A tab just closed may still be in the map for a moment.
    const tabs = await Promise.all(Object.keys(queueTabs).map((id) => chrome.tabs.get(Number(id)).catch(() => undefined)));
    return tabs.flatMap((t) => (t ? [t.groupId] : []));
  });
  const start = (batchSize: number) => options.evaluate(
    ([type, size]) => chrome.runtime.sendMessage({ type, batchSize: size }),
    [MSG.SESSION_START, batchSize] as [string, number],
  );
  const replaced = async (closed: string) => {
    await expect.poll(() => jobTabs().length > 0 && !jobTabs().some((p) => p.url() === closed), { timeout: 30_000 }).toBe(true);
  };

  try {
    // Started from a tab in a group: the posting opens in it.
    const group = await options.evaluate(async () => (
      chrome.tabs.group({ tabIds: (await chrome.tabs.getCurrent())!.id! })
    ));
    await start(1);
    await expect.poll(queueGroups, { timeout: 30_000 }).toEqual([group]);

    // Closed by hand with no other queue tab left: the group is not forgotten with it.
    let url = jobTabs()[0].url();
    await jobTabs()[0].close();
    await replaced(url);
    await expect.poll(queueGroups, { timeout: 30_000 }).toEqual([group]);

    // The queue's tabs moved into a group of their own: the next ones follow.
    await start(2);
    const own = await options.evaluate(async () => {
      const { queueTabs = {} } = await chrome.storage.session.get('queueTabs') as { queueTabs?: Record<string, string> };
      return chrome.tabs.group({ tabIds: Object.keys(queueTabs).map(Number) as [number, ...number[]] });
    });
    expect(own).not.toBe(group);
    await expect.poll(queueGroups, { timeout: 30_000 }).toEqual([own, own]);
    url = jobTabs()[0].url();
    await jobTabs()[0].close();
    await replaced(url);
    await expect.poll(queueGroups, { timeout: 30_000 }).toEqual([own, own]);

    // Next → too.
    const tab = jobTabs()[0];
    url = tab.url();
    await tab.bringToFront();
    await tab.locator('.cf-pill-pair [data-k="queue:next"]').click({ timeout: 20_000 });
    await replaced(url);
    await expect.poll(queueGroups, { timeout: 30_000 }).toEqual([own, own]);
    expect((await optionsTab()).groupId).toBe(group);
  } finally {
    await options.evaluate((type) => chrome.runtime.sendMessage({ type }), MSG.SESSION_STOP as string);
    await Promise.all(jobTabs().map((p) => p.close()));
    await options.close();
  }
});

test('Session: Next on the pill finishes a posting; Stop in the card closes the queue\'s tabs, their postings stay waiting, and Start carries the batch on', async () => {
  test.setTimeout(150_000);
  const urls = queueSeedUrls().slice(0, 3);
  await seedJobUrls(batchEntries(urls));

  const jobTabs = (): Page[] => context.pages().filter((p) => p.url().includes('quick-board.html?job=plain&n='));
  const waitFor = async (predicate: () => boolean, what: string, timeoutMs = 30_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (predicate()) return;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  const count = (p: Page) => p.locator('.cf-pill-queue');
  const start = () => onExtensionPage((page) => page.evaluate(
    ([type, batchSize]) => chrome.runtime.sendMessage({ type, batchSize }),
    [MSG.SESSION_START, 1] as [string, number],
  ));
  const nextPosting = async (closedUrl: string) => {
    await waitFor(() => jobTabs().length === 1 && jobTabs()[0].url() !== closedUrl, 'the next posting');
    const tab = jobTabs()[0];
    await tab.waitForLoadState();
    return tab;
  };

  try {
    await start();
    await waitFor(() => jobTabs().length === 1, 'the first job tab');
    const first = jobTabs()[0];
    await first.waitForLoadState();
    await expect(count(first)).toHaveText('Queue 0/3', { timeout: 20_000 });

    // Closing a posting finishes it and opens the next, and the count goes on.
    const firstUrl = first.url();
    await first.close();
    const second = await nextPosting(firstUrl);
    await expect(count(second)).toHaveText('Queue 1/3', { timeout: 20_000 });

    // Next →, the pill's own half: one press, the posting done, the next one open.
    // No Stop on the pill — that is in the card.
    const secondUrl = second.url();
    const next = second.locator('.cf-pill-pair [data-k="queue:next"]');
    await expect(next).toHaveText('Next →');
    await expect(second.locator('.cf-pill-pair [data-k="queue:stop"]')).toHaveCount(0);
    await next.click();
    await waitForJobUrl(secondUrl, (e) => e.status === 'done');
    const third = await nextPosting(secondUrl);
    await expect(count(third)).toHaveText('Queue 2/3', { timeout: 20_000 });
    const thirdUrl = third.url();

    // Stop, from the card the pill opens: the tab closes, and its posting is not done.
    await third.locator('.cf-pill-main').click();
    const stop = third.locator('.cf-queue-block [data-k="queue:stop"]');
    await expect(stop).toHaveText('Stop queue');
    await expect(third.locator('.cf-queue-block [data-k="queue:next"]')).toBeVisible();
    await stop.click();
    await waitFor(() => jobTabs().length === 0, 'the queue tab to close');
    await new Promise((r) => setTimeout(r, 2_000));
    expect(jobTabs()).toHaveLength(0);
    // Closed by hand and Next'ed are done; the one Stop closed is still waiting.
    const statuses = Object.fromEntries((await readJobUrls()).map((e) => [e.url, e.status]));
    expect(statuses[firstUrl]).toBe('done');
    expect(statuses[secondUrl]).toBe('done');
    expect(statuses[thirdUrl]).toBe('new');
    const state = await onExtensionPage((page) => page.evaluate(
      (type) => chrome.runtime.sendMessage({ type }), MSG.SESSION_STATE as string,
    )) as { active: boolean; progress: { done: number; total: number } };
    expect(state).toMatchObject({ active: false, progress: { done: 2, total: 3 } });

    // Start again: the same batch, its count where it was, the stopped posting first.
    await start();
    await waitFor(() => jobTabs().length === 1, 'the queue to start again');
    const again = jobTabs()[0];
    expect(again.url()).toBe(thirdUrl);
    await again.waitForLoadState();
    await expect(count(again)).toHaveText('Queue 2/3', { timeout: 20_000 });
  } finally {
    await onExtensionPage((page) => page.evaluate(
      (type) => chrome.runtime.sendMessage({ type }), MSG.SESSION_STOP as string,
    ));
    await new Promise((r) => setTimeout(r, 2_000));
    await Promise.all(jobTabs().map((p) => p.close().catch(() => {})));
  }
});

/* ---------------- Getting-started checklist ---------------- */

test('Options: a checklist “Go →” lands on the section it names, not just its tab', async () => {
  // Switching tab is not an answer on its own: the CV upload is the second
  // section of the Profile tab, and both queue steps point at the tab the
  // checklist is already on — those two used to be visible no-ops. The sticky
  // topbar is the other half of it, so the assertion is not "in the viewport"
  // but "below the bar", which is the part a bare scrollIntoView gets wrong.
  const KEYS = ['profile', 'cv', 'jobUrls', 'gettingStartedDismissed'];
  const saved = await onExtensionPage((p) => p.evaluate(
    (keys) => chrome.storage.local.get(keys), KEYS,
  ));

  const page = await context.newPage();
  try {
    // A first-run store: every step undone, so every Go button renders.
    await onExtensionPage((p) => p.evaluate(async (keys) => {
      await chrome.storage.local.remove(keys);
    }, KEYS));

    await page.setViewportSize({ width: 1100, height: 720 });
    await page.goto(`chrome-extension://${extId}/src/options/options.html`);
    await expect(page.locator('#start-steps .startstep')).toHaveCount(5);

    /** Distance from the bottom of the sticky topbar to the top of `id`. */
    const gapUnderBar = (id: string) => page.evaluate((target) => {
      const bar = document.querySelector('.topbar')!.getBoundingClientRect();
      return document.getElementById(target)!.getBoundingClientRect().top - bar.bottom;
    }, id);

    const go = (step: number) => page.locator(`#start-steps li:nth-child(${step}) .startstep-go`);

    // Step 2 — a different tab, and the second section on it.
    await go(2).click();
    await expect(page.locator('#tab-profile')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#cv-section')).toBeInViewport();
    expect(await gapUnderBar('cv-section'), 'not behind the topbar').toBeGreaterThanOrEqual(0);
    await expect(page.locator('#cv-input')).toBeFocused();

    // Step 3 — same tab. The scroll is the entire effect, so assert it moved.
    await page.locator('#tab-queue').click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await go(3).click();
    await expect(page.locator('#urls-paste')).toBeFocused();
    await expect(page.locator('#tab-queue')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#import-section')).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY), 'the page moved').toBeGreaterThan(0);
  } finally {
    await page.close();
    await onExtensionPage((p) => p.evaluate(async ({ keys, prev }) => {
      await chrome.storage.local.remove(keys);
      await chrome.storage.local.set(prev);
    }, { keys: KEYS, prev: saved }));
  }
});

/* ---------------- Settings rows ---------------- */

test('Options: a settings row keeps its disclosure inside the card', async () => {
  // `.setrow.stacked` turns the row's flex axis vertical but every length in it
  // was written for a row: with `flex-wrap: wrap` still on, `.setrow-help`'s
  // `flex-basis: 100%` — of the card's *height*, in a column — could not fit
  // beside its siblings and wrapped into a second **column**, so the explanation
  // left the card entirely and hung off its right-hand edge over the page.
  //
  // jsdom evaluates neither the cascade nor layout, so nothing but a real browser
  // can see this. Both columns of the settings grid are checked.
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`chrome-extension://${extId}/src/options/options.html`);
    await page.waitForFunction(() => document.body.dataset.ready === '1');
    await page.locator('#tab-settings').click();

    for (const [id, section] of [['open-card-filled', 'settings-section'], ['keep-in-browser', 'queue-settings-section']]) {
      await showSection(page, section);
      const row = page.locator(`#${id}`).locator('xpath=ancestor::*[contains(@class,"setrow")][1]');
      await row.locator('.cf-help-btn').click();
      const panel = row.locator('.cf-help');
      await expect(panel).toBeVisible();

      const [outer, inner] = await Promise.all([row.boundingBox(), panel.boundingBox()]);
      expect(inner!.x, `${id}: the panel starts inside its row`)
        .toBeGreaterThanOrEqual(outer!.x - 1);
      expect(inner!.x + inner!.width, `${id}: and ends inside it`)
        .toBeLessThanOrEqual(outer!.x + outer!.width + 1);
      expect(inner!.y + inner!.height, `${id}: the row grew to hold it`)
        .toBeLessThanOrEqual(outer!.y + outer!.height + 1);
    }
  } finally {
    await page.close();
  }
});

test('Options: a switch sits on its title line, not below it', async () => {
  // The caption used to live *inside* the row's text block, which made that block
  // two lines tall — and `align-items: center` then centred the control against
  // both of them, so every toggle on this page rode half a line below the title
  // it belongs to. The caption is a line of the row now. Geometry, so this is
  // only visible here.
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`chrome-extension://${extId}/src/options/options.html`);
    await page.waitForFunction(() => document.body.dataset.ready === '1');
    await page.locator('#tab-settings').click();

    const row = page.locator('#fill-auto').locator('xpath=ancestor::*[contains(@class,"setrow")][1]');
    await expect(row.locator('.setrow-caption')).toBeVisible();
    const [title, control] = await Promise.all([
      row.locator('.setrow-text').boundingBox(),
      row.locator('.switch').boundingBox(),
    ]);
    const centre = (b: { y: number; height: number }) => b.y + b.height / 2;
    expect(Math.abs(centre(control!) - centre(title!)), 'switch centred on the title')
      .toBeLessThanOrEqual(2);
  } finally {
    await page.close();
  }
});

/* ---------------- Review-modal layout simulator ---------------- */

test('Options: resizing the window leaves the configured layout and its ratios alone', async () => {
  // The simulator's frame is a scale model of the user's screen, and the card is a
  // fraction of it. Neither is a fact about the options window — so dragging that
  // window to a new size must move nothing. It used to write the clamped layout
  // back on every repaint, so one short window permanently shrank a card that had
  // been configured on a big screen.
  const chosen = { right: 24, bottom: 32, width: 520, height: 700 };
  await patchSettings({ modalLayout: chosen });

  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`chrome-extension://${extId}/src/options/options.html`);
    await page.locator('#tab-settings').click();
    await showSection(page, 'panels-section');
    // A visible card is not a measured frame. `paint` runs at the initial
    // `scale = 1`, so the card carries a full-size inline box — and passes
    // `toBeVisible()` — while `measure` has still not given the frame a height:
    // it bails on a hidden panel, and the ResizeObserver that re-runs it lands a
    // frame after the tab is shown. Sampling the baseline in that gap reads `#sim`
    // as its two border pixels, i.e. a "ratio" of 640/2, which every later
    // measurement then fails to match.
    await expect
      .poll(() => page.evaluate(() => document.getElementById('sim')!.getBoundingClientRect().height))
      .toBeGreaterThan(100);

    const shape = () => page.evaluate(() => {
      const f = document.getElementById('sim')!.getBoundingClientRect();
      const c = document.getElementById('sim-card')!.getBoundingClientRect();
      return {
        frame: f.width / f.height,
        cardW: c.width / f.width,
        cardH: c.height / f.height,
      };
    });
    const before = await shape();

    for (const [w, h] of [[1100, 900], [820, 620], [1600, 1000], [1440, 900]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(250);
      const now = await shape();
      // 3 decimal places would be asking the browser for sub-pixel identity; 2 is
      // still far tighter than the swings this test was written for.
      expect(now.frame, `frame ratio at ${w}×${h}`).toBeCloseTo(before.frame, 2);
      expect(now.cardW, `card width fraction at ${w}×${h}`).toBeCloseTo(before.cardW, 2);
      expect(now.cardH, `card height fraction at ${w}×${h}`).toBeCloseTo(before.cardH, 2);
    }

    const stored = await page.evaluate(
      async () => (await chrome.storage.local.get('settings')).settings?.modalLayout,
    );
    expect(stored, 'a resize is not a decision, so nothing may be saved').toEqual(chosen);
  } finally {
    await page.close();
  }
});

test('Modal: dragging the card on a posting moves it for that page only', async () => {
  // The simulator in Options is the only thing that sets the default. Nudging the
  // card aside to read the field underneath it is a one-off gesture, and while it
  // wrote storage it silently redefined where the modal opened on every posting
  // afterwards. It must still stay where it was dropped, though, including across
  // a controller re-render — a card that snaps back reads as a bug.
  const chosen = { right: 40, bottom: 40, width: 420, height: 520 };
  await patchSettings({ modalLayout: chosen });

  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(urlFor('quick-plain'));
    const card = page.locator('.cf-card');
    await openCard(page);

    const box = async () => (await card.boundingBox())!;
    const before = await box();

    // Press the site name: it is part of the header (the drag handle), and
    // `onDown` ignores the close button and the view toggle sharing that row. The
    // grip is not an option — it is display:none above 640px.
    const site = (await page.locator('.cf-site').boundingBox())!;
    await page.mouse.move(site.x + site.width / 2, site.y + site.height / 2);
    await page.mouse.down();
    // Several moves, not one: the drag is driven by `pointermove`.
    await page.mouse.move(site.x - 200, site.y - 100, { steps: 10 });
    await page.mouse.up();

    const dragged = await box();
    expect(dragged.x, 'the card follows the pointer').toBeLessThan(before.x - 150);
    expect(dragged.y).toBeLessThan(before.y - 50);

    // Re-run rebuilds `ModalData` in the controller — the path that used to read
    // the stored default back and throw the drag away.
    await page.getByRole('button', { name: ACTION_LABELS.fillAgain }).click();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(500);

    const after = await box();
    expect(after.x, 'a re-render must not snap the card back').toBeCloseTo(dragged.x, 0);
    expect(after.y).toBeCloseTo(dragged.y, 0);

    const stored = await onExtensionPage((p) => p.evaluate(
      async () => (await chrome.storage.local.get('settings')).settings?.modalLayout,
    ));
    expect(stored, 'only the Options simulator may write the default').toEqual(chosen);
  } finally {
    await page.close();
  }
});

test('Modal: the pill drags to the nearer side, stays there on the next page, and a press still opens the card', async () => {
  const page = await context.newPage();
  const storedPlace = () => onExtensionPage((p) => p.evaluate(
    async () => (await chrome.storage.local.get('settings')).settings?.pillPlace,
  ));
  try {
    for (const width of [1280, 390]) {
      await patchSettings({ pillPlace: null });
      await page.setViewportSize({ width, height: 800 });
      await page.goto(urlFor('quick-plain'));
      const pill = page.locator('.cf-pill');
      await expect(pill).toBeVisible({ timeout: 20_000 });

      // Drag it by its middle to the left, a little above halfway down. Several
      // moves, not one: the drag is driven by `pointermove`.
      const start = (await pill.boundingBox())!;
      await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
      await page.mouse.down();
      await page.mouse.move(60, 300, { steps: 12 });
      await page.mouse.up();

      await expect(page.locator('.cf-card'), `${width}px: a drag never opens the card`).toHaveCount(0);
      // It slides to the side, the window's edge gap from it (`--space-6`).
      await expect.poll(async () => (await pill.boundingBox())!.x, { message: `${width}px: flush left` }).toBeCloseTo(16, 0);
      const dropped = (await pill.boundingBox())!;
      expect(dropped.y + dropped.height / 2, `${width}px: at the height it was dropped`).toBeCloseTo(300, -1);
      await expect.poll(storedPlace).toMatchObject({ side: 'left' });

      // The next page puts it in the same place.
      await page.reload();
      await expect(pill).toBeVisible({ timeout: 20_000 });
      await expect.poll(async () => (await pill.boundingBox())!.x).toBeCloseTo(16, 0);
      expect((await pill.boundingBox())!.y).toBeCloseTo(dropped.y, 0);

      // A press is still a press.
      await pill.click();
      await expect(page.locator('.cf-card')).toBeVisible();
    }
  } finally {
    await patchSettings({ pillPlace: null });
    await page.close();
  }
});

test('Modal: the footer is Fill again alone, and no overflow menu', async () => {
  const page = await context.newPage();
  try {
    await page.goto(urlFor('quick-plain'));
    await openCard(page);
    await expect(page.locator('.cf-footer-actions > button')).toHaveText(['Fill again']);
    await expect(page.locator('.cf-more')).toHaveCount(0);
    await expect(page.locator('.cf-fullscreen')).toHaveCount(0);
    await expect(page.locator('.cf-view')).toHaveCount(0);

    // Alone, it takes the whole row. Layout, so only a browser can measure it.
    const actions = (await page.locator('.cf-footer-actions').boundingBox())!;
    const fill = (await page.locator('.cf-footer-actions > button').boundingBox())!;
    expect(fill.width / actions.width).toBeGreaterThan(0.95);
  } finally {
    await page.close();
  }
});

/**
 * "Open the review when a page is filled": off, a filled page gets the pill; on,
 * the card opens by itself — once, so a × afterwards is respected.
 */
test('Modal: the card opens by itself on a filled page only when asked to', async () => {
  const page = await context.newPage();
  try {
    await page.goto(urlFor('quick-plain'));
    await expect(page.locator('#email')).toHaveValue('ada@example.com', { timeout: 20_000 });
    await expect(page.locator('.cf-pill')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.cf-card')).toHaveCount(0);
  } finally {
    await page.close();
  }

  await patchSettings({ openCardWhenFilled: true });
  const opened = await context.newPage();
  try {
    await opened.goto(urlFor('quick-plain'));
    await expect(opened.locator('.cf-card')).toBeVisible({ timeout: 20_000 });
    await expect(opened.locator('.cf-report')).toContainText('Email');
    await opened.locator('.cf-close').click();
    await expect(opened.locator('.cf-pill')).toBeVisible();
    await opened.locator('.cf-footer-actions').waitFor({ state: 'detached' });
  } finally {
    await patchSettings({ openCardWhenFilled: false });
    await opened.close();
  }
});

test('Options: the `?` is a circle on a mouse, not a 28×44 pill', async () => {
  // `options.css` styles every `button` on the page as a secondary button,
  // `min-height: var(--tap)` included — and `min-height` beats `height`, so
  // `.cf-help-btn`'s 28×28 came out **28×44**: a tall rounded rectangle wherever
  // the disc paints (hover, and while its panel is open).
  //
  // Nothing could catch it but a browser at a fine pointer. jsdom evaluates
  // neither the cascade nor `@media (pointer: coarse)`, the shadow surfaces have
  // no bare `button` rule so they were always correct, and on a coarse pointer the
  // button grows to 44×44 and is square again — so the mobile pass was clean too.
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.goto(`chrome-extension://${extId}/src/options/options.html#settings`);
    await page.waitForFunction(() => document.body.dataset.ready === '1');
    // Every view of the tab's section switch, so no `?` is missed for being hidden.
    for (const section of ['settings-section', 'queue-settings-section', 'panels-section']) {
      await showSection(page, section);
      const help = page.locator(`#${section} .cf-help-btn`);
      await expect(help.first()).toBeVisible({ timeout: 20_000 });
      for (let i = 0; i < await help.count(); i++) {
        const box = (await help.nth(i).boundingBox())!;
        expect(box.height, `${section}: help button ${i} is square`).toBeCloseTo(box.width, 0);
        // A `?` is a glyph: its hover is the glyph's colour, never a disc. The
        // page's bare `button` hover (`--surface-2`) used to paint one under it.
        // Read once the 120ms transition has run: at its start the fill is still
        // transparent, which a retrying `toHaveCSS` would take for a pass.
        await help.nth(i).hover();
        await page.waitForTimeout(200);
        expect(await help.nth(i).evaluate((b) => getComputedStyle(b).backgroundColor),
          `${section}: help button ${i} has no hover fill`).toBe('rgba(0, 0, 0, 0)');
      }
    }
  } finally {
    await page.close();
  }
});

test('Options: every `?` sits on the line of the words it explains, the same distance from them', async () => {
  // "Tabs at once ?" had the button in a plain inline span: it stood on the text
  // baseline, rode above the words, and its height pushed the words below the
  // middle of the input beside them. Headings and settings rows centred it with
  // flex instead — and there, a title that wrapped on a phone left the `?` at the
  // block's far edge, between two lines. Now every `?` is bound to its last word
  // (`trailHelp`). Layout, so only a browser sees it — every tab and every view,
  // at a desktop width and a phone's.
  const page = await context.newPage();
  try {
    for (const width of [1100, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`chrome-extension://${extId}/src/options/options.html`);
      await page.waitForFunction(() => document.body.dataset.ready === '1');
      const seen: Array<{ where: string; dy: number; gap: number }> = [];
      for (const tab of ['queue', 'profile', 'questions', 'settings', 'sync', 'help']) {
        await page.locator(`#tab-${tab}`).click();
        const views = page.locator(`#panel-${tab} .seg-btn`);
        for (let v = 0; v < Math.max(1, await views.count()); v++) {
          if (await views.count()) await views.nth(v).click();
          seen.push(...await page.evaluate((where) => {
            const out: Array<{ where: string; dy: number; gap: number }> = [];
            for (const btn of document.querySelectorAll<HTMLElement>('.cf-help-btn')) {
              const b = btn.getBoundingClientRect();
              if (!b.width || !btn.checkVisibility()) continue;
              // A label with no `for` belongs to its first control — the `?` when the
              // words come first — and Chromium hovers a label's control whenever the
              // label is hovered: the whole field lit the `?` and pressed it.
              if (btn.closest('label')?.control === btn) {
                out.push({ where: `${where}: a \`?\` is its label's control (${btn.getAttribute('aria-label')})`, dy: 99, gap: 99 });
                continue;
              }
              // The word the `?` is bound to (`trailHelp`), as the browser laid it out.
              const tail = btn.parentElement!;
              if (!tail.classList.contains('cf-help-tail')) {
                out.push({ where: `${where}: a \`?\` outside .cf-help-tail`, dy: 99, gap: 99 });
                continue;
              }
              const range = document.createRange();
              range.setStart(tail, 0);
              range.setEndBefore(btn);
              const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
              if (!rects.length) continue;
              const word = rects[rects.length - 1];
              const [top, bottom, right] = [word.top, word.bottom, word.right];
              const anchor = tail.closest('h2, h3, h5, p, span:not(.cf-help-tail), label') ?? tail;
              out.push({
                where: `${where}: ${anchor.textContent?.trim().slice(0, 40)}`,
                dy: Math.round(((top + bottom) / 2 - (b.top + b.height / 2)) * 10) / 10,
                // To the glyph (18px, centred in the button), not the button's edge.
                gap: Math.round((b.left + (b.width - 18) / 2 - right) * 10) / 10,
              });
            }
            return out;
          }, `${width}px ${tab} view ${v}`));
        }
      }
      expect(seen.length, 'found the page\'s `?` buttons').toBeGreaterThan(5);
      for (const s of seen) expect(Math.abs(s.dy), `${s.where} — centred on its words`).toBeLessThanOrEqual(2);
      const gaps = seen.map((s) => s.gap);
      for (const s of seen) {
        expect(Math.abs(s.gap - gaps[0]), `${s.where} — gap ${s.gap} vs ${gaps[0]}`).toBeLessThanOrEqual(1.5);
      }
    }
  } finally {
    await page.close();
  }
});

test('Options: one left edge and one rhythm, in every view', async () => {
  // Each view solved layout on its own: a label beside its control here and above
  // it there, buttons after a short input, under a list or at the far right, and
  // 0 to 24px between the same two things. The rules (CLAUDE.md → "Options
  // layout") are geometry, which jsdom cannot see — so every tab and every view is
  // measured here, at a desktop width and a phone's.
  const page = await context.newPage();
  try {
    for (const width of [1100, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`chrome-extension://${extId}/src/options/options.html`);
      await page.waitForFunction(() => document.body.dataset.ready === '1');
      const wrong: string[] = [];
      let measured = 0;
      for (const tab of ['queue', 'profile', 'questions', 'settings', 'sync', 'help']) {
        await page.locator(`#tab-${tab}`).click();
        const views = page.locator(`#panel-${tab} .seg-btn`);
        for (let v = 0; v < Math.max(1, await views.count()); v++) {
          if (await views.count()) await views.nth(v).click();
          const found = await page.evaluate((where) => {
            const out: string[] = [];
            let n = 0;
            const shown = (el: Element) => el.checkVisibility() && el.getBoundingClientRect().height > 0;
            const name = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}`
              + `${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}`;
            const contentLeft = (el: Element) => {
              const cs = getComputedStyle(el);
              return el.getBoundingClientRect().left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
            };
            const panel = document.querySelector('[role="tabpanel"]:not([hidden])')!;
            const blocks = [...panel.querySelectorAll(':scope > section, .stack')].filter(shown);
            for (const block of blocks) {
              const edge = contentLeft(block);
              const kids = [...block.children].filter(shown);
              kids.forEach((kid, i) => {
                n++;
                const r = kid.getBoundingClientRect();
                // One left edge: everything a section holds starts where its words do.
                if (Math.abs(r.left - edge) > 1) {
                  out.push(`${where}: ${name(kid)} starts ${Math.round(r.left - edge)}px off ${name(block)}'s edge`);
                }
                if (i === 0) return;
                const prev = kids[i - 1];
                const gap = Math.round(r.top - prev.getBoundingClientRect().bottom);
                // One rhythm: 16 between things, 4 from a heading to its line, 24
                // before a subgroup, 8 from a list's caption to the list.
                const heading = (el: Element) => /^H[23]$/.test(el.tagName);
                const opensGroup = (el: Element) => el.tagName === 'H3'
                  || (el.classList.contains('stack') && [...el.children].find(shown)?.tagName === 'H3');
                const want = heading(prev) && kid.classList.contains('hint') ? 4
                  : opensGroup(kid) ? 24
                  : prev.classList.contains('list-caption') ? 8
                  : 16;
                if (Math.abs(gap - want) > 1) {
                  out.push(`${where}: ${gap}px from ${name(prev)} to ${name(kid)}, not ${want}`);
                }
              });
            }
            // One field: its words over its control, on one edge, 6px apart.
            for (const field of [...panel.querySelectorAll('.field')].filter(shown)) {
              const [label, control] = [...field.children].filter(shown);
              if (!label || !control) continue;
              n++;
              const [a, b] = [label.getBoundingClientRect(), control.getBoundingClientRect()];
              if (Math.abs(a.left - b.left) > 1) {
                out.push(`${where}: ${name(field)}'s words start ${Math.round(a.left - b.left)}px off its control`);
              }
              const gap = Math.round(b.top - a.bottom);
              if (Math.abs(gap - 6) > 1) out.push(`${where}: ${name(field)}'s words are ${gap}px above its control`);
            }
            return { out, n };
          }, `${width}px ${tab} view ${v}`);
          wrong.push(...found.out);
          measured += found.n;
        }
      }
      expect(measured, 'measured the page').toBeGreaterThan(40);
      expect(wrong).toEqual([]);
    }
  } finally {
    await page.close();
  }
});

test('Modal: the header\'s close button is one tap tall', async () => {
  // `--tap` on every pointer, like every other button — the header's icon button
  // kept the pre-reskin 26px on a mouse once. Layout, so only a browser sees it.
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(urlFor('quick-plain'));
    await openCard(page);
    const box = (await page.locator('.cf-close').boundingBox())!;
    expect(box.height, '.cf-close is one tap tall').toBeGreaterThanOrEqual(44);
  } finally {
    await page.close();
  }
});

/** Press an anchor-download button and read the blob instead of writing a file. */
async function downloadedText(page: Page, buttonId: string): Promise<string> {
  return page.evaluate(async (id) => {
    let blob: Blob | null = null;
    const realCreate = URL.createObjectURL;
    const realClick = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = (b: Blob | MediaSource) => { blob = b as Blob; return realCreate.call(URL, b); };
    HTMLAnchorElement.prototype.click = function () { /* don't actually download */ };
    try {
      document.getElementById(id)!.click();
      await new Promise((r) => setTimeout(r, 500));
      return blob ? await (blob as Blob).text() : '';
    } finally {
      URL.createObjectURL = realCreate;
      HTMLAnchorElement.prototype.click = realClick;
    }
  }, buttonId);
}

/** Replace the job database outright. */
async function seedJobUrls(entries: JobUrlEntry[]): Promise<void> {
  await onExtensionPage((page) => page.evaluate(
    async (list) => { await chrome.storage.local.set({ jobUrls: list }); },
    entries,
  ));
}

function jobEntry(url: string, over: Partial<JobUrlEntry> = {}): JobUrlEntry {
  const at = Date.now();
  return {
    id: url, url, status: 'new', addedAt: at, updatedAt: at,
    history: [{ status: 'new', at }], ...over,
  };
}

/** Waiting postings added together — one batch, as one press of Add makes. */
function batchEntries(urls: string[], at = Date.now()): JobUrlEntry[] {
  return urls.map((url) => jobEntry(url, { addedAt: at, updatedAt: at, history: [{ status: 'new', at }] }));
}

test('Sync: the redirect URI is this browser\'s, and Connect waits for a client', async () => {
  await onExtensionPage(async (page) => {
    await page.click('#tab-sync');

    // Derived from the extension ID, so it cannot be printed in the help text —
    // which is exactly why the field exists.
    await expect(page.locator('#sync-redirect-uri')).toHaveValue(
      new RegExp(`^https://${extId}\\.chromiumapp\\.org/?$`),
    );

    // Nothing to authorize against yet, and the account line says where to go
    // rather than letting Connect fail at Google.
    await expect(page.locator('#sync-connect')).toBeDisabled();
    await expect(page.locator('#sync-account')).toContainText('OAuth client');
    // Never connected, so neither of these can do anything.
    await expect(page.locator('#sync-now')).toBeDisabled();
    await expect(page.locator('#sync-disconnect')).toBeDisabled();
  });
});

test('Sync: the setup guide is Help\'s last section, and carries this browser\'s redirect URI', async () => {
  await onExtensionPage(async (page) => {
    await page.click('#tab-sync');
    await page.click('#sync-guide-open');

    // The Sync tab hands over to Help rather than carrying a second copy.
    await expect(page.locator('#panel-help')).toBeVisible();
    await expect(page.locator('#sync-guide-section')).toBeInViewport();
    const last = await page.locator('#panel-help > section').last().getAttribute('id');
    expect(last).toBe('sync-guide-section');

    // The one value the user carries to Google: the same string the Sync tab
    // shows, inside the step that tells them which box it goes in.
    const uri = await page.locator('#sync-redirect-uri').inputValue();
    await expect(page.locator('#sync-guide-uri')).toHaveValue(uri);

    // Every step that happens on a Google page opens that page, in a new tab.
    const links = page.locator('#sync-guide-steps a.guide-link');
    expect(await links.count()).toBeGreaterThan(0);
    for (const href of await links.evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href))) {
      expect(href).toMatch(/^https:\/\/console\.cloud\.google\.com\//);
    }
    await expect(links.first()).toHaveAttribute('target', '_blank');

    await expect(page.locator('#sync-guide-trouble')).toContainText('request is invalid');
  });
});

test('Sync: saving a client enables Connect, and clearing the id takes the secret with it', async () => {
  await onExtensionPage(async (page) => {
    await page.click('#tab-sync');

    await page.fill('#sync-client-id', 'not-a-client');
    await page.fill('#sync-client-secret', 'GOCSPX-secret');
    await page.click('#sync-client-save');
    // Checked here rather than at Google, where every one of these comes back
    // as an indistinguishable `invalid_client`.
    await expect(page.locator('#sync-client-status')).toContainText('client ID');
    await expect(page.locator('#sync-connect')).toBeDisabled();

    await page.fill('#sync-client-id', '1234.apps.googleusercontent.com');
    await page.fill('#sync-client-secret', 'GOCSPX-secret');
    await page.click('#sync-client-save');
    await expect(page.locator('#sync-client-status')).toContainText('Press Connect');
    await expect(page.locator('#sync-connect')).toBeEnabled();

    // The secret is write-only: it never comes back into the field, so a
    // screen-share does not carry it.
    await expect(page.locator('#sync-client-secret')).toHaveValue('');
    await expect(page.locator('#sync-client-secret')).toHaveAttribute('placeholder', /Stored/);

    const stored = await page.evaluate(async () =>
      (await chrome.storage.local.get('syncClient')).syncClient);
    expect(stored).toMatchObject({ clientId: '1234.apps.googleusercontent.com' });

    // Emptying the id is how the credential comes off this machine — leaving the
    // secret behind would read as a configured-but-broken client.
    await page.fill('#sync-client-id', '');
    await page.click('#sync-client-save');
    await expect(page.locator('#sync-client-status')).toContainText('removed');
    expect(await page.evaluate(async () =>
      (await chrome.storage.local.get('syncClient')).syncClient)).toBeUndefined();
  });
});

test('Sync: a backup file carries everything that syncs, and combines rather than replacing', async () => {
  const KEYS = [
    'jobUrls', 'profile', 'lessons', 'settings', 'cv',
    'profileStamps', 'lessonStamps', 'settingsStamps', 'docStamps',
  ];
  const saved = await onExtensionPage((p) => p.evaluate((keys) => chrome.storage.local.get(keys), KEYS));
  const lesson = {
    id: 'l-backup', signature: { question: 'notice period', kind: 'text' }, target: { field: 'c_notice' },
    label: 'Notice period', createdAt: Date.now(), hits: 2,
  };
  const field = { id: 'c_notice', label: 'Notice period', kind: 'text', value: '1 month', keywords: [] };
  const layoutA = { right: 40, bottom: 40, width: 500, height: 600 };
  const layoutB = { right: 16, bottom: 16, width: 420, height: 520 };

  try {
    await seedJobUrls([jobEntry('https://backup.example/1')]);
    await onExtensionPage((page) => page.evaluate(async ([f, l, layout]) => {
      const settings = (await chrome.storage.local.get('settings')).settings ?? {};
      await chrome.storage.local.set({
        profile: { values: { email: 'backup@example.com' }, keywords: {}, customFields: [f] },
        lessons: [l],
        settings: { ...settings, sessionBatchSize: 6, modalLayout: layout },
        cv: { name: 'cv.pdf', type: 'application/pdf', dataBase64: 'JVBERi0=' },
      });
    }, [field, lesson, layoutA] as const));

    const text = await onExtensionPage(async (page) => {
      await page.click('#tab-sync');
      await showSection(page, 'backup-section');
      return downloadedText(page, 'sync-export');
    });
    const snapshot = JSON.parse(text);
    expect(snapshot.jobUrls.map((e: JobUrlEntry) => e.url)).toEqual(['https://backup.example/1']);

    // A wiped browser with a different posting and its own card layout.
    await seedJobUrls([jobEntry('https://backup.example/2')]);
    await onExtensionPage((page) => page.evaluate(async (layout) => {
      const settings = (await chrome.storage.local.get('settings')).settings ?? {};
      // Stamps too: a fresh browser has never dated anything.
      await chrome.storage.local.remove(['profile', 'lessons', 'cv', 'profileStamps', 'lessonStamps', 'docStamps']);
      await chrome.storage.local.set({ settings: { ...settings, sessionBatchSize: 2, modalLayout: layout } });
    }, layoutB));

    await onExtensionPage(async (page) => {
      await page.click('#tab-sync');
      await page.setInputFiles('#sync-import-input', {
        name: 'job-filler-backup-test.json', mimeType: 'application/json', buffer: Buffer.from(text),
      });
      // The page reloads to show what arrived, carrying its status line across.
      await expect(page.locator('#sync-file-status')).toContainText('Combined', { timeout: 10_000 });
    });

    const after = await onExtensionPage((p) => p.evaluate((keys) => chrome.storage.local.get(keys), KEYS));
    // Combined, not replaced: both postings.
    expect((after.jobUrls as JobUrlEntry[]).map((e) => e.url).sort())
      .toEqual(['https://backup.example/1', 'https://backup.example/2']);
    expect(after.profile.values.email).toBe('backup@example.com');
    expect(after.profile.customFields).toEqual([field]);
    expect(after.lessons).toEqual([lesson]);
    expect(after.cv.name).toBe('cv.pdf');
    expect(after.settings.sessionBatchSize).toBe(6);
    // Measured against one screen, so it never travels.
    expect(after.settings.modalLayout).toEqual(layoutB);
  } finally {
    await onExtensionPage((p) => p.evaluate(async ([keys, prev]) => {
      await chrome.storage.local.remove(keys as string[]);
      await chrome.storage.local.set(prev as Record<string, unknown>);
    }, [KEYS, saved] as const));
  }
});

test('Sync: the tab lists what syncs and what stays on this browser', async () => {
  await onExtensionPage(async (page) => {
    await page.click('#tab-sync');
    const synced = page.locator('#sync-scope-synced');
    const local = page.locator('#sync-scope-local');
    // Folded until asked, and folds again.
    await expect(synced).toBeHidden();
    await page.click('#sync-scope-heading');
    await expect(page.locator('#sync-scope-synced-title')).toHaveText('Synced between your browsers');
    await expect(page.locator('#sync-scope-local-title')).toHaveText('Stays on this browser');
    await expect(synced).toBeVisible();
    await expect(local).toBeVisible();
    for (const text of ['Your job list', 'Your details', 'Your answers', 'The questions they fill', 'Your CV']) {
      await expect(synced).toContainText(text);
    }
    await expect(synced).toContainText('Remember what you answer');
    await expect(local).toContainText('Where the card sits');
    await expect(local).toContainText('OAuth client');
    // The on/off switch pauses this browser only.
    await expect(local).toContainText('The on/off switch');
    await expect(synced).not.toContainText('Where the card sits');
    await expect(synced).not.toContainText('Fill and learn on this browser');
    await page.click('#sync-scope-heading');
    await expect(synced).toBeHidden();
  });
});

test('Sync: turning the switch off hides the Google controls, not the list or the backup', async () => {
  await onExtensionPage(async (page) => {
    await page.click('#tab-sync');
    await expect(page.locator('#sync-now')).toBeVisible();
    await expect(page.locator('#sync-client-id')).toBeVisible();

    await page.locator('#sync-enabled + .switch-track').click();
    await expect(page.locator('#sync-enabled')).not.toBeChecked();
    for (const id of ['#sync-account', '#sync-connect', '#sync-now', '#sync-disconnect', '#sync-client-heading', '#sync-client-id']) {
      await expect(page.locator(id), id).toBeHidden();
    }
    await expect(page.locator('#sync-scope-heading')).toBeVisible();
    await showSection(page, 'backup-section');
    await expect(page.locator('#sync-export')).toBeVisible();

    // A reload reads the stored switch, and back on brings it all back.
    await page.reload();
    await page.click('#tab-sync');
    await expect(page.locator('#sync-now')).toBeHidden();
    await page.locator('#sync-enabled + .switch-track').click();
    await expect(page.locator('#sync-now')).toBeVisible();
    await expect(page.locator('#sync-client-id')).toBeVisible();
  });
});

test('Sync: an unreadable backup is refused without touching the database', async () => {
  await seedJobUrls([jobEntry('https://keep.example/1')]);

  await onExtensionPage(async (page) => {
    await page.click('#tab-sync');
    await page.setInputFiles('#sync-import-input', {
      name: 'holiday-photo.json', mimeType: 'application/json', buffer: Buffer.from('not json at all'),
    });
    await expect(page.locator('#sync-file-status')).toContainText('not a backup from this extension');
  });

  // Refusing is the safe failure: merging is all-or-nothing.
  expect((await readJobUrls()).map((e) => e.url)).toEqual(['https://keep.example/1']);
});

test('Options: one press adds the links from a mess, and says what it already had beside the button', async () => {
  await seedJobUrls([jobEntry('https://board.example/jobs/1')]);

  await onExtensionPage(async (page) => {
    // The line's timeout is ten seconds; the page's clock is ours to run.
    await page.clock.install();
    await page.click('#tab-queue');
    await page.fill('#urls-paste', [
      'Have a look at https://board.example/jobs/1 today',
      'and https://board.example/jobs/2 — plus https://board.example/jobs/2 again',
      'nothing here',
    ].join('\n'));
    await page.click('#add-urls');

    // Deduped on the way in, and added on the one press — no dialog at all. The
    // one already in the queue is counted: "nothing happened" and "nothing needed
    // to" read the same.
    const result = page.locator('#add-result');
    await expect(result).toBeVisible();
    await expect(result).toContainText('Added 1 link to the queue');
    await expect(result).toContainText('1 was already in it.');
    await expect(page.locator('dialog')).toHaveCount(0);
    await expect(page.locator('#urls-paste')).toHaveValue('');

    // The line outlives the status line's timeout, then goes on its own.
    await page.clock.runFor(3_500);
    await expect(result).toBeVisible();
    await page.clock.runFor(7_000);
    await expect(result).toBeHidden();
  });

  expect((await readJobUrls()).map((e) => e.url).sort()).toEqual([
    'https://board.example/jobs/1', 'https://board.example/jobs/2',
  ]);
});

test('Options: the added-links line holds while the pointer is on it, and goes when the box is typed in', async () => {
  await seedJobUrls([]);

  await onExtensionPage(async (page) => {
    await page.clock.install();
    await page.click('#tab-queue');
    await page.fill('#urls-paste', 'https://hold.example/jobs/1');
    await page.click('#add-urls');
    const result = page.locator('#add-result');
    await expect(result).toContainText('Added 1 link to the queue');

    // Reaching for the Undo stops the clock: it cannot vanish from under the hand.
    await page.hover('#add-undo-inline');
    await page.clock.runFor(15_000);
    await expect(result).toBeVisible();

    // Moving away starts it again, in full.
    await page.mouse.move(0, 0);
    await page.clock.runFor(5_000);
    await expect(result).toBeVisible();
    await page.clock.runFor(6_000);
    await expect(result).toBeHidden();

    // A later add brings it back; typing the next paste takes it down at once.
    await page.fill('#urls-paste', 'https://hold.example/jobs/2');
    await page.click('#add-urls');
    await expect(result).toBeVisible();
    await page.fill('#urls-paste', 'next');
    await expect(result).toBeHidden();
  });
});

test('Options: the Undo beside the button takes the links back out, and the same paste adds them again', async () => {
  await seedJobUrls([]);
  const paste = 'https://undo.example/jobs/1 https://undo.example/jobs/2';

  await onExtensionPage(async (page) => {
    await page.click('#tab-queue');
    await page.fill('#urls-paste', paste);
    await page.click('#add-urls');
    await expect(page.locator('#add-result')).toContainText('Added 2 links to the queue');
    await expect(page.locator('#urls-list li')).toHaveCount(2);

    await page.click('#add-undo-inline');
    await expect(page.locator('#add-result')).toBeHidden();
    await expect(page.locator('#urls-list')).toContainText('No postings yet');

    // A removal is a tombstone (so it syncs); it must not ban the link.
    await page.fill('#urls-paste', paste);
    await page.click('#add-urls');
    await expect(page.locator('#add-result')).toContainText('Added 2 links to the queue');
    await expect(page.locator('#urls-list li')).toHaveCount(2);
  });

  expect((await readJobUrls()).filter((e) => e.status === 'new')).toHaveLength(2);
});

test('Options: nothing link-shaped in the box says so, rather than adding nothing', async () => {
  await onExtensionPage(async (page) => {
    await page.click('#tab-queue');
    await page.fill('#urls-paste', 'just some prose with no links in it');
    await page.click('#add-urls');
    await expect(page.locator('#extract-status')).toContainText('No links found');
    await expect(page.locator('#add-result')).toBeHidden();
  });
});

test('Options: the postings list shows ten, newest first, and Show more adds ten', async () => {
  const base = Date.now() - 100_000;
  await seedJobUrls(Array.from({ length: 25 }, (_, i) => jobEntry(`https://many.example/jobs/${i}`, {
    addedAt: base + i * 1000, updatedAt: base + i * 1000, history: [{ status: 'new', at: base + i * 1000 }],
  })));

  await onExtensionPage(async (page) => {
    await page.click('#tab-queue');
    await showSection(page, 'postings-section');
    await expect(page.locator('#url-status button[data-view="any"] .cf-count')).toHaveText('25');
    await expect(page.locator('#urls-list li')).toHaveCount(10);
    // The last one added is at the top.
    await expect(page.locator('#urls-list li a').first()).toHaveText('many.example/jobs/24');
    await page.click('#show-more');
    await expect(page.locator('#urls-list li')).toHaveCount(20);
    await expect(page.locator('#show-more')).toContainText('5 left');
  });
});

test('Options: Clean up draws a hundred matches, Show more adds a hundred, and Remove still counts them all', async () => {
  const base = Date.now() - 1_000_000;
  await seedJobUrls(Array.from({ length: 250 }, (_, i) => jobEntry(`https://bulk.example/jobs/${i}`, {
    addedAt: base + i * 1000, updatedAt: base + i * 1000, history: [{ status: 'new', at: base + i * 1000 }],
  })));

  await onExtensionPage(async (page) => {
    await page.click('#tab-queue');
    await showSection(page, 'cleanup-section');
    const rows = page.locator('#cleanup-list li');
    const more = page.locator('#cleanup-more');
    await expect(rows).toHaveCount(100);
    await expect(more).toHaveText('Show more (150 left)');
    await expect(page.locator('#cleanup-remove')).toHaveText('Remove 250 postings');

    await more.click();
    await expect(rows).toHaveCount(200);
    await more.click();
    await expect(rows).toHaveCount(250);
    await expect(more).toBeHidden();

    // A filter change starts again at the first page.
    await page.locator('#cleanup-status button[data-view="new"]').click();
    await expect(rows).toHaveCount(100);
    await expect(more).toHaveText('Show more (150 left)');
  });
});

test('Options: done postings in batches older than the latest queue\'s are Stale, in Any, and Clean up\'s Stale takes them with an Undo', async () => {
  const line = Date.now() - 3_600_000;
  const done = (url: string, at: number) => jobEntry(url, {
    status: 'done', addedAt: at - 1000, updatedAt: at,
    history: [{ status: 'new', at: at - 1000 }, { status: 'done', at }],
  });
  await seedJobUrls([
    jobEntry('https://stale.example/waiting'),
    done('https://stale.example/this-batch', line + 1000),
    done('https://stale.example/old-1', line - 86_400_000),
    done('https://stale.example/old-2', line - 2 * 86_400_000),
  ]);
  // The latest queue ran the batch that began at `line`: the two older batches' done are Stale.
  await onExtensionPage((p) => p.evaluate(async (at) => { await chrome.storage.local.set({ queueRunBatch: at }); }, line));

  try {
    await onExtensionPage(async (page) => {
      await page.click('#tab-queue');
      await showSection(page, 'postings-section');
      const chip = (name: string) => page.locator('#url-status .filter', { hasText: name });
      // Any is every posting, the stale ones included.
      await expect(chip('Any')).toHaveText('Any 4');
      await expect(chip('Stale')).toHaveText('Stale 2');
      // The count is the soft badge, its own element beside the word.
      await expect(chip('Stale').locator('.cf-count')).toHaveText('2');
      await expect(page.locator('#urls-list li')).toHaveCount(4);
      // No tag on a row: its small line says why a stale one is apart.
      await expect(page.locator('#urls-list li .chip')).toHaveCount(0);
      await expect(page.locator('#urls-list li', { hasText: 'old-1' })).toContainText('earlier batch');
      await expect(page.locator('#urls-list li', { hasText: 'this-batch' })).not.toContainText('earlier batch');

      await chip('Stale').click();
      await expect(page.locator('#urls-list li')).toHaveCount(2);

      // Removing them is Clean up's: its Stale status, a confirm, an Undo.
      await showSection(page, 'cleanup-section');
      await page.locator('#cleanup-status button[data-view="stale"]').click();
      await expect(page.locator('#cleanup-list li')).toHaveCount(2);
      await page.click('#cleanup-remove');
      await page.click('#cleanup-really');
      await expect(page.locator('#cleanup-result-text')).toHaveText('Removed 2 postings');
      await showSection(page, 'postings-section');
      await expect(chip('Stale')).toHaveText('Stale 0');
      await showSection(page, 'cleanup-section');
      await page.click('#cleanup-undo');
      // Back as they were: stale, not re-dated into this batch.
      await showSection(page, 'postings-section');
      await expect(chip('Stale')).toHaveText('Stale 2');
      await expect(chip('Done')).toHaveText('Done 1');
    });
  } finally {
    await onExtensionPage((p) => p.evaluate(async () => { await chrome.storage.local.remove('queueRunBatch'); }));
  }
});

test('Options: Clean up previews what a keyword takes, keeps an unticked row, and its Undo puts the rest back in place', async () => {
  const at = Date.now() - 3_600_000;
  await seedJobUrls([
    jobEntry('https://www.linkedin.com/jobs/view/1', { addedAt: at, history: [{ status: 'new', at }] }),
    jobEntry('https://www.linkedin.com/jobs/view/2', {
      status: 'done', addedAt: at, updatedAt: at + 10,
      history: [{ status: 'new', at }, { status: 'done', at: at + 10 }],
    }),
    jobEntry('https://www.linkedin.com/jobs/view/3-remote', { addedAt: at, history: [{ status: 'new', at }] }),
    jobEntry('https://boards.example/postings/9', { addedAt: at + 5, history: [{ status: 'new', at: at + 5 }] }),
  ]);
  await onExtensionPage(async (page) => {
    await page.click('#tab-queue');
    await showSection(page, 'cleanup-section');
    await expect(page.locator('#cleanup-list li')).toHaveCount(4);

    // The site chip writes the site into "Link has"; any term takes, Keep if spares.
    await page.locator('#cleanup-sites .filter', { hasText: 'linkedin.com' }).click();
    await expect(page.locator('#cleanup-match')).toHaveValue('linkedin.com');
    await expect(page.locator('#cleanup-list li')).toHaveCount(3);
    await page.fill('#cleanup-keep', 'remote');
    await expect(page.locator('#cleanup-list li')).toHaveCount(2);
    await expect(page.locator('#cleanup-list')).not.toContainText('3-remote');

    // Untick one: the count, the button and the row say it stays.
    await page.locator('#cleanup-list li', { hasText: 'view/2' }).locator('.cleanup-tickbox').click();
    await expect(page.locator('#cleanup-summary')).toHaveText('2 postings match · 1 ticked');
    await expect(page.locator('#cleanup-remove')).toHaveText('Remove 1 posting');

    // Remove asks first, with the count; Cancel takes nothing.
    await page.click('#cleanup-remove');
    await expect(page.locator('#cleanup-confirm-label')).toHaveText(/^Remove 1 posting from the queue\?/);
    await page.click('#cleanup-cancel');
    await expect(page.locator('#cleanup-confirm')).toBeHidden();
    await expect(page.locator('#url-status button[data-view="any"] .cf-count')).toHaveText('4');

    await page.click('#cleanup-remove');
    await page.click('#cleanup-really');
    await expect(page.locator('#cleanup-result-text')).toHaveText('Removed 1 posting');
    await expect(page.locator('#url-status button[data-view="any"] .cf-count')).toHaveText('3');
    expect(await statusOf('https://www.linkedin.com/jobs/view/1')).toBe('deleted');
    expect(await statusOf('https://www.linkedin.com/jobs/view/2')).toBe('done');
    // The kept row is still there, still unticked.
    await expect(page.locator('#cleanup-list li', { hasText: 'view/2' }).locator('input')).not.toBeChecked();

    await page.click('#cleanup-undo');
    await expect(page.locator('#url-status button[data-view="any"] .cf-count')).toHaveText('4');
    await expect(page.locator('#cleanup-result')).toBeHidden();
  });
  // Back as it was, in its place: the Undo is not a re-add dated now.
  const restored = (await readJobUrls()).find((e) => e.url === 'https://www.linkedin.com/jobs/view/1')!;
  expect(restored.status).toBe('new');
  await onExtensionPage(async (page) => {
    await page.click('#tab-queue');
    await showSection(page, 'postings-section');
    await expect(page.locator('#urls-list li').first()).toContainText('boards.example');
  });
});

test('Options: Add to keeps adding to the batch a press began, and Clean up\'s Batch takes only that batch', async () => {
  await seedJobUrls([]);
  await onExtensionPage((p) => p.evaluate(async () => { await chrome.storage.local.remove('queueAddTarget'); }));
  await onExtensionPage(async (page) => {
    await page.click('#tab-queue');
    const addTo = page.locator('#add-target');
    await expect(addTo).toHaveValue('new');
    await page.fill('#urls-paste', 'https://first.example/a https://first.example/b https://first.example/c');
    await page.click('#add-urls');
    await expect(page.locator('#add-result-text')).toHaveText('Added 3 links to the queue. In a new batch.');
    // That press began a batch, and Add to follows it: the next links join it.
    await expect(addTo).not.toHaveValue('new');
    await expect(addTo.locator('option:checked')).toContainText('3 links');
    await page.fill('#urls-paste', 'https://first.example/d');
    await page.click('#add-urls');
    await expect(page.locator('#add-result-text')).toHaveText(/^Added 1 link to the queue\. In the batch of .+\.$/);

    // Every posting in it done: the batch is finished, and takes no more links.
    await page.evaluate(async () => {
      const { jobUrls } = await chrome.storage.local.get('jobUrls');
      const at = Date.now();
      await chrome.storage.local.set({
        jobUrls: (jobUrls as Array<{ status: string; history: unknown[] }>).map((e) => ({
          ...e, status: 'done', updatedAt: at, history: [...e.history, { status: 'done', at }],
        })),
      });
    });
    await expect(addTo).toHaveValue('new');
    await expect(addTo.locator('option')).toHaveCount(1);

    // New batch, picked by hand: a batch of its own.
    await addTo.selectOption('new');
    await page.fill('#urls-paste', 'https://second.example/a https://second.example/b');
    await page.click('#add-urls');
    await expect(page.locator('#add-result-text')).toHaveText('Added 2 links to the queue. In a new batch.');

    // The Postings view's Batch list is Clean up's: the open batch — the new one,
    // not started — then the finished one, each with its state in words.
    await showSection(page, 'postings-section');
    const postingsBatch = page.locator('#url-batch');
    const waiting = postingsBatch.locator('optgroup').first().locator('option');
    await expect(waiting).toHaveCount(1);
    await expect(waiting).toContainText('2 links · not started');
    await expect(postingsBatch.locator('optgroup').nth(1).locator('option')).toContainText('finished');
    await expect(page.locator('#urls-list li')).toHaveCount(6);
    // Picking one shows its postings; Any batch, every batch's.
    await postingsBatch.selectOption((await waiting.getAttribute('value'))!);
    await expect(page.locator('#urls-list li')).toHaveCount(2);
    await expect(page.locator('#url-summary')).toHaveText('2 postings match');
    await postingsBatch.selectOption('');
    await expect(page.locator('#urls-list li')).toHaveCount(6);

    await showSection(page, 'cleanup-section');
    const batch = page.locator('#cleanup-batch');
    await expect(batch.locator('option')).toHaveCount(3);
    await expect(batch.locator('option').nth(1)).toContainText('2 links');
    await expect(batch.locator('option').nth(2)).toContainText('4 links');
    // Grouped as the cards are, the state in words.
    await expect(batch.locator('optgroup[label="Waiting"] option')).toContainText('not started');
    await expect(batch.locator('optgroup[label="Finished batches"] option')).toContainText('4 links · finished');
    await batch.selectOption({ index: 2 });
    await expect(page.locator('#cleanup-list li')).toHaveCount(4);
    await expect(page.locator('#cleanup-list')).not.toContainText('second.example');

    await page.click('#cleanup-remove');
    await page.click('#cleanup-really');
    await expect(page.locator('#cleanup-result-text')).toHaveText('Removed 4 postings');
    // The emptied batch is gone from the list, and the choice falls back to every batch.
    await expect(batch.locator('option')).toHaveCount(2);
    await expect(batch).toHaveValue('');
    await expect(page.locator('#cleanup-list li')).toHaveCount(2);
  });
  const left = (await readJobUrls()).filter((e) => e.status !== 'deleted').map((e) => e.url).sort();
  expect(left).toEqual(['https://second.example/a', 'https://second.example/b']);
  await seedJobUrls([]);
  await onExtensionPage((p) => p.evaluate(async () => { await chrome.storage.local.remove('queueAddTarget'); }));
});

test('Options: Add goes where Add to shows — a rebuilt list keeps its value, and a burst of writes ends on the last', async () => {
  const x = Date.now() - 86_400_000;
  await seedJobUrls(batchEntries(['https://x.example/a', 'https://x.example/b'], x));
  await onExtensionPage((p) => p.evaluate(async (id) => { await chrome.storage.local.set({ queueAddTarget: id }); }, x));
  await onExtensionPage(async (page) => {
    await page.click('#tab-queue');
    const addTo = page.locator('#add-target');
    await expect(addTo).toHaveValue(String(x));

    // A link joins batch X while the user is in the list: its label's count changes,
    // so every option is rebuilt — and a rebuilt select shows its first, New batch.
    await addTo.focus();
    await page.evaluate(async (id) => {
      const { jobUrls } = await chrome.storage.local.get('jobUrls');
      const at = Date.now();
      await chrome.storage.local.set({
        jobUrls: [...(jobUrls as unknown[]), {
          id: 'https://x.example/c', url: 'https://x.example/c', status: 'new', addedAt: at, updatedAt: at,
          history: [{ status: 'new', at, batch: id }],
        }],
      });
    }, x);
    await expect(addTo.locator('option:checked')).toContainText('3 links');
    await expect(addTo).toHaveValue(String(x));

    // The screen says New batch while storage still says X: Add goes where it shows.
    await page.evaluate(() => { (document.getElementById('add-target') as HTMLSelectElement).value = 'new'; });
    await page.fill('#urls-paste', 'https://y.example/a');
    await page.click('#add-urls');
    await expect(page.locator('#add-result-text')).toHaveText('Added 1 link to the queue. In a new batch.');
    const stored = await page.evaluate(async () => (await chrome.storage.local.get('queueAddTarget')).queueAddTarget);
    expect(typeof stored).toBe('number');
    expect(stored).not.toBe(x);
    await expect(addTo).toHaveValue(String(stored));

    // Twenty writes in a burst, each a redraw: the list ends on the last one written.
    await page.evaluate(async (id) => {
      for (let i = 0; i < 20; i++) {
        if (i % 2) await chrome.storage.local.remove('queueAddTarget');
        else await chrome.storage.local.set({ queueAddTarget: id });
      }
      await chrome.storage.local.set({ queueAddTarget: id });
    }, x);
    await expect(addTo).toHaveValue(String(x));
  });
  await seedJobUrls([]);
  await onExtensionPage((p) => p.evaluate(async () => { await chrome.storage.local.remove('queueAddTarget'); }));
});

test('Options: Clean up\'s status and dates narrow the preview, with counts that match', async () => {
  const line = Date.now() - 3_600_000;
  const day = 86_400_000;
  const done = (url: string, at: number) => jobEntry(url, {
    status: 'done', addedAt: at - 1000, updatedAt: at,
    history: [{ status: 'new', at: at - 1000 }, { status: 'done', at }],
  });
  await seedJobUrls([
    jobEntry('https://age.example/fresh'),
    done('https://age.example/this-batch', line + 1000),
    done('https://age.example/old-stale', line - 10 * day),
    done('https://age.example/recent-stale', line - 2 * day),
  ]);
  await onExtensionPage((p) => p.evaluate(async (at) => { await chrome.storage.local.set({ queueRunBatch: at }); }, line));
  try {
    await onExtensionPage(async (page) => {
      await page.click('#tab-queue');
      await showSection(page, 'cleanup-section');
      const chip = (name: string) => page.locator('#cleanup-status .filter', { hasText: name });
      await expect(chip('Any')).toHaveText('Any 4');
      await expect(chip('Stale')).toHaveText('Stale 2');
      await chip('Stale').click();
      await expect(page.locator('#cleanup-list li')).toHaveCount(2);

      // Up to a week before the line: either end of the range may stay empty.
      const day7 = new Date(line - 7 * day);
      const pad = (n: number) => String(n).padStart(2, '0');
      await page.fill('#cleanup-to', `${day7.getFullYear()}-${pad(day7.getMonth() + 1)}-${pad(day7.getDate())}`);
      await expect(page.locator('#cleanup-list li')).toHaveCount(1);
      await expect(page.locator('#cleanup-list')).toContainText('old-stale');
      // The chips count what the other filters leave.
      await expect(chip('Any')).toHaveText('Any 1');
      await expect(page.locator('#cleanup-summary')).toHaveText('1 posting matches');
      await expect(page.locator('#cleanup-range-text')).toHaveText(/^Added .* or earlier$/);

      // A one-press chip fills the boxes, and says so in words.
      await page.locator('#cleanup-ages .filter', { hasText: 'Last 7 days' }).click();
      await expect(page.locator('#cleanup-to')).toHaveValue('');
      await expect(page.locator('#cleanup-range-text')).toHaveText('Added in the last 7 days');
      await expect(page.locator('#cleanup-ages .filter[aria-pressed="true"]')).toHaveText('Last 7 days');

      await page.click('#cleanup-reset');
      await expect(page.locator('#cleanup-list li')).toHaveCount(4);
      await expect(page.locator('#cleanup-to')).toHaveValue('');
    });
  } finally {
    await onExtensionPage((p) => p.evaluate(async () => { await chrome.storage.local.remove('queueRunBatch'); }));
    await seedJobUrls([]);
  }
});

test('Options: the stored CV says when it was uploaded', async () => {
  await onExtensionPage(async (page) => {
    await page.click('#tab-profile');
    await page.click('.seg-btn:has-text("Documents")');
    await page.setInputFiles('#cv-input', {
      name: 'dated-cv.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 dated'),
    });
    await expect(page.locator('#cv-current')).toContainText('dated-cv.pdf');
    await expect(page.locator('#cv-current')).toContainText('uploaded');
  });
});

test('Options: a stored CV can be downloaded and previewed', async () => {
  await onExtensionPage(async (page) => {
    await page.click('#tab-profile');
    await page.click('.seg-btn:has-text("Documents")');
    // Nothing stored, nothing to open, save or take away — only the picker.
    if (await page.locator('#clear-cv').isVisible()) await page.click('#clear-cv');
    for (const id of ['#preview-cv', '#download-cv', '#clear-cv']) await expect(page.locator(id)).toBeHidden();
    await expect(page.locator('#cv-pick')).toHaveText('Choose file');
    await expect(page.locator('#cv-current')).toHaveText('None stored.');

    const pdf = Buffer.from('%PDF-1.4 preview me');
    await page.setInputFiles('#cv-input', { name: 'my-cv.pdf', mimeType: 'application/pdf', buffer: pdf });
    await expect(page.locator('#cv-current')).toContainText('my-cv.pdf');
    await expect(page.locator('#preview-cv')).toBeVisible();
    await expect(page.locator('#cv-pick')).toHaveText('Replace file');

    // Download: the file under its own name, byte for byte.
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download-cv')]);
    expect(download.suggestedFilename()).toBe('my-cv.pdf');
    const saved = await download.path();
    expect(fs.readFileSync(saved!)).toEqual(pdf);

    // Preview: a new tab on a blob of the extension's own origin.
    const [tab] = await Promise.all([page.context().waitForEvent('page'), page.click('#preview-cv')]);
    expect(tab.url()).toMatch(/^blob:chrome-extension:\/\//);
    await tab.close();

    // A Word file cannot be shown in a tab — Download only.
    await page.setInputFiles('#cv-input', {
      name: 'my-cv.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: Buffer.from('PK word'),
    });
    await expect(page.locator('#cv-current')).toContainText('my-cv.docx');
    await expect(page.locator('#preview-cv')).toBeHidden();
    await expect(page.locator('#download-cv')).toBeVisible();

    await page.click('#clear-cv');
    for (const id of ['#preview-cv', '#download-cv', '#clear-cv']) await expect(page.locator(id)).toBeHidden();
  });
});

test('Options: the queue filters and searches, and Remove can be undone', async () => {
  await seedJobUrls([
    jobEntry('https://alpha.example/jobs/1'),
    jobEntry('https://beta.example/jobs/2', { status: 'done' }),
  ]);

  await onExtensionPage(async (page) => {
    await page.click('#tab-queue');
    await showSection(page, 'postings-section');
    await expect(page.locator('#urls-list li')).toHaveCount(2);

    // Filter chips carry their own counts, so the filter is legible before it
    // is pressed.
    await expect(page.locator('#url-summary')).toHaveText('2 postings');
    await page.click('#url-status button[data-view="done"]');
    await expect(page.locator('#urls-list li')).toHaveCount(1);
    await expect(page.locator('#urls-list')).toContainText('beta.example');
    await expect(page.locator('#url-summary')).toHaveText('1 posting matches');

    await page.click('#url-status button[data-view="any"]');
    // Link has: Clean up's word filter, on the list.
    await page.fill('#url-match', 'alpha');
    await expect(page.locator('#urls-list li')).toHaveCount(1);
    await expect(page.locator('#urls-list')).toContainText('alpha.example');
    await page.click('#url-reset');
    await expect(page.locator('#url-match')).toHaveValue('');
    await expect(page.locator('#urls-list li')).toHaveCount(2);

    // Added: Clean up's date filter, its chips filling the boxes.
    await page.click('#url-ages [data-preset="overMonth"]');
    await expect(page.locator('#url-summary')).toHaveText('Nothing matches');
    await page.click('#url-ages [data-preset="overMonth"]');
    await page.click('#url-ages [data-preset="today"]');
    await expect(page.locator('#url-range-text')).toHaveText('Added today');
    await expect(page.locator('#urls-list li')).toHaveCount(2);
    await page.click('#url-reset');
    await expect(page.locator('#url-from')).toHaveValue('');
    await expect(page.locator('#url-summary')).toHaveText('2 postings');

    await page.click('#urls-list li:has-text("alpha.example") button:has-text("Remove")');
    await expect(page.locator('#urls-list li')).toHaveCount(1);

    // The undo is a real re-instatement, not a re-add: the entry keeps its history.
    await page.click('#toast-action');
    await expect(page.locator('#urls-list li')).toHaveCount(2);
  });
});

test('Options: Open all new opens the waiting postings shown — every batch or the one picked, narrowed by the filters, counted', async () => {
  const [a1, a2, a3, b1, b2] = queueSeedUrls();
  const older = Date.now() - 7_200_000;
  const newer = Date.now() - 3_600_000;
  const posting = (url: string, at: number, done = false) => jobEntry(url, {
    status: done ? 'done' : 'new', addedAt: at, updatedAt: at + 10,
    history: done ? [{ status: 'new', at }, { status: 'done', at: at + 10 }] : [{ status: 'new', at }],
  });
  await seedJobUrls([
    posting(a1, older), posting(a2, older), posting(a3, older),
    posting(b1, newer), posting(b2, newer, true),
  ]);
  const opened = (): Page[] => context.pages().filter((p) => p.url().includes('quick-board.html?job=plain&n='));

  try {
    await onExtensionPage(async (page) => {
      await page.click('#tab-queue');
      await showSection(page, 'postings-section');
      const button = page.locator('#open-new');
      // No batch picked: every batch's waiting postings, counted in the words.
      await expect(button).toHaveText('Open 4 new postings');
      await expect(button).toBeEnabled();

      // The older batch picked, then narrowed by Link has: one posting.
      await page.selectOption('#url-batch', String(older));
      await expect(button).toHaveText('Open 3 new postings');
      await page.fill('#url-match', 'n=2');
      await expect(button).toHaveText('Open 1 new posting');
      // Leave out if (Clean up's Keep if): a word after the site takes a posting out.
      await page.fill('#url-match', '');
      await page.fill('#url-keep', 'n=1');
      await expect(button).toHaveText('Open 2 new postings');
      await page.fill('#url-keep', 'n=1, n=3');
      await expect(button).toHaveText('Open 1 new posting');

      // The Done chip shows nothing waiting: nothing to open.
      await page.locator('#url-status .filter', { hasText: 'Done' }).click();
      await expect(button).toBeDisabled();
      await expect(button).toHaveText('Open all new');
      await page.locator('#url-status .filter', { hasText: 'Any' }).click();
      await expect(button).toBeEnabled();

      // Every waiting posting again: four, under the ten that would ask first.
      await page.click('#url-reset');
      await expect(button).toHaveText('Open 4 new postings');
      await button.click();
      await expect(page.locator('#postings-confirm')).toBeHidden();
      await expect(page.locator('#postings-result-text')).toHaveText('Opened 4 postings');
      // Held while the pointer is on it, so the Undo is still there below.
      await page.hover('#postings-result');
      await expect.poll(() => opened().map((p) => p.url()).sort()).toEqual([a1, a2, a3, b1].sort());

      // Opening is not finishing; closing an opened tab is, as with a queue tab.
      const status = (url: string) => page.evaluate(async (u) =>
        (((await chrome.storage.local.get('jobUrls')).jobUrls ?? []) as JobUrlEntry[]).find((e) => e.url === u)?.status, url);
      expect(await status(a2)).toBe('new');
      await opened().find((p) => p.url() === a1)!.close();
      await expect.poll(() => status(a1)).toBe('done');
      await expect.poll(() => status(a2)).toBe('new');

      // Undo: the other three close, finishing nothing, and a1 is waiting again —
      // in its own batch, never re-dated as a fresh add.
      await page.click('#postings-undo');
      await expect(page.locator('#queue-status')).toHaveText('Closed those 3 tabs');
      await expect.poll(() => opened().length).toBe(0);
      await expect.poll(() => status(a1)).toBe('new');
      const entries = await page.evaluate(async () => ((await chrome.storage.local.get('jobUrls')).jobUrls ?? []) as JobUrlEntry[]);
      for (const url of [a2, a3, b1]) expect(entries.find((e) => e.url === url)?.status).toBe('new');
      const back = entries.find((e) => e.url === a1)!;
      const [done, undo] = back.history.slice(-2);
      expect(done.status).toBe('done');
      expect(undo).toEqual({ status: 'new', at: done.at + 1 });
      await page.selectOption('#url-batch', String(older));
      await expect(button).toHaveText('Open 3 new postings');
    });
  } finally {
    await Promise.all(opened().map((p) => p.close()));
  }
});

test('Options: Mark all done marks the waiting postings shown — past ten each bulk action asks first, and both undo', async () => {
  const at = Date.now() - 3_600_000;
  const urls = Array.from({ length: 12 }, (_, i) => `https://mark.example/jobs/${i + 1}`);
  await seedJobUrls(urls.map((url) => jobEntry(url, { addedAt: at, updatedAt: at, history: [{ status: 'new', at }] })));
  const statuses = async (page: Page) => (await page.evaluate(async () =>
    ((await chrome.storage.local.get('jobUrls')).jobUrls ?? []) as JobUrlEntry[])).map((e) => e.status);

  await onExtensionPage(async (page) => {
    await page.click('#tab-queue');
    await showSection(page, 'postings-section');
    const mark = page.locator('#mark-done');
    const confirm = page.locator('#postings-confirm');
    await expect(mark).toHaveText('Mark 12 done');

    // Twelve: Open all new asks first, and says what closing a tab will do.
    await page.click('#open-new');
    await expect(confirm).toBeVisible();
    await expect(page.locator('#postings-confirm-label')).toHaveText('Open 12 postings in new tabs? Closing a tab marks its posting done.');
    await expect(page.locator('#postings-really')).toHaveText('Open');
    await page.click('#postings-cancel');
    await expect(confirm).toBeHidden();
    await expect(page.locator('#open-new')).toBeFocused();

    // Mark all done asks too; Escape takes the question back.
    await mark.click();
    await expect(page.locator('#postings-confirm-label')).toHaveText('Mark 12 postings done?');
    await expect(page.locator('#postings-really')).toHaveText('Mark done');
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    await expect(mark).toBeFocused();
    expect(new Set(await statuses(page))).toEqual(new Set(['new']));

    await mark.click();
    await page.click('#postings-really');
    await expect(page.locator('#postings-result-text')).toHaveText('Marked 12 postings done');
    await expect.poll(async () => new Set(await statuses(page))).toEqual(new Set(['done']));
    await expect(mark).toBeDisabled();

    // Undo: each one back to New, in its own batch.
    await page.click('#postings-undo');
    await expect(page.locator('#queue-status')).toHaveText('Set those 12 postings back to New');
    await expect.poll(async () => new Set(await statuses(page))).toEqual(new Set(['new']));
    await expect(mark).toHaveText('Mark 12 done');

    // Ten or fewer: it acts on the press, and the Undo is the way back.
    await page.fill('#url-keep', 'jobs/11, jobs/12');
    await expect(mark).toHaveText('Mark 10 done');
    await mark.click();
    await expect(confirm).toBeHidden();
    await expect(page.locator('#postings-result-text')).toHaveText('Marked 10 postings done');
    await expect.poll(async () => (await statuses(page)).filter((s) => s === 'done').length).toBe(10);
  });
});

test('Options: the phone numbers have their own heading in Your details, and save with the form', async () => {
  await onExtensionPage(async (page) => {
    await page.click('#tab-profile');
    const group = page.locator('#phone-fields');
    await expect(page.locator('#phone-heading')).toHaveText('Phone number');
    await expect(group.locator('[data-field]')).toHaveCount(2);
    await expect(group.locator('[data-field="phone"]')).toHaveValue('+1 555 123 4567');
    await expect(group.locator('#phone-split')).toBeVisible();
    await expect(page.locator('#profile-fields [data-field="phone"]')).toHaveCount(0);

    // One Save for the whole form: a number and a detail from the grid above.
    await group.locator('[data-field="phoneLocal"]').fill('020 7946 0000');
    await page.fill('#profile-fields [data-field="city"]', 'Leeds');
    await page.click('#save-profile');
    await expect(page.locator('#profile-status')).toContainText('Saved');
    const values = await page.evaluate(async () =>
      ((await chrome.storage.local.get('profile')).profile as { values: Record<string, string> }).values);
    expect(values.phoneLocal).toBe('020 7946 0000');
    expect(values.city).toBe('Leeds');
  });

  await onExtensionPage((page) => page.evaluate(async () => {
    const { profile } = await chrome.storage.local.get('profile');
    profile.values.city = 'London';
    profile.values.phoneLocal = '020 7946 0958';
    await chrome.storage.local.set({ profile });
  }));
});

test('Options: the names have their own heading, with their Latin spellings, and save with the form', async () => {
  await onExtensionPage(async (page) => {
    await page.click('#tab-profile');
    const group = page.locator('#name-fields');
    await expect(page.locator('#name-heading')).toHaveText('Name');
    await expect(group.locator('[data-field]')).toHaveCount(6);
    await expect(group.locator('[data-field="firstName"]')).toHaveValue('Ada');
    await expect(page.locator('#profile-fields [data-field="firstName"]')).toHaveCount(0);

    await group.locator('[data-field="firstNameLatin"]').fill('Ada');
    await page.click('#save-profile');
    await expect(page.locator('#profile-status')).toContainText('Saved');
    const values = await page.evaluate(async () =>
      ((await chrome.storage.local.get('profile')).profile as { values: Record<string, string> }).values);
    expect(values.firstNameLatin).toBe('Ada');
  });
  await resetProfile();
});

test('Options: the profile saves, and only the fields it owns', async () => {
  await onExtensionPage(async (page) => {
    await page.click('#tab-profile');
    await page.fill('#profile-fields [data-field="city"]', 'Edinburgh');
    await expect(page.locator('#profile-savebar')).toBeVisible();
    await page.click('#save-profile');
    await expect(page.locator('#profile-status')).toContainText('Saved');

    const profile = await page.evaluate(async () =>
      (await chrome.storage.local.get('profile')).profile as { values: Record<string, string> });
    expect(profile.values.city).toBe('Edinburgh');
    // The rest of the profile is still there.
    expect(profile.values.email).toBe('ada@example.com');
  });

  // Put it back for anything that follows.
  await onExtensionPage((page) => page.evaluate(async () => {
    const { profile } = await chrome.storage.local.get('profile');
    profile.values.city = 'London';
    await chrome.storage.local.set({ profile });
  }));
});

test('Options: six tabs fit one row on a 360px phone, and each lines up with its panel', async () => {
  await onExtensionPage(async (page) => {
    await page.setViewportSize({ width: 360, height: 700 });
    const strip = await page.evaluate(() => {
      const tabs = document.querySelector<HTMLElement>('.tabs')!;
      const all = [...tabs.querySelectorAll<HTMLElement>('.tab')];
      return {
        count: all.length,
        overflow: tabs.scrollWidth - tabs.clientWidth,
        rows: new Set(all.map((t) => t.offsetTop)).size,
        clipped: all.filter((t) => t.scrollWidth > t.clientWidth).map((t) => t.textContent),
      };
    });
    expect(strip).toEqual({ count: 6, overflow: 0, rows: 1, clipped: [] });
    // The strip spans the panel: the first tab stands on the panel's corner.
    await page.click('#tab-questions');
    const [tab, panel] = await page.evaluate(() => [
      document.querySelector('.tabs')!.getBoundingClientRect().left,
      document.querySelector('#also-section')!.getBoundingClientRect().left,
    ]);
    expect(Math.abs(tab - panel)).toBeLessThanOrEqual(1);
  });
});

test('Options: the section switch goes there and back, deep links pick the view, and the open tab pressed again goes to the top', async () => {
  await setLessons([
    ...Array.from({ length: 14 }, (_, i) => ({
      id: `l${i}`, signature: { question: `asked ${i}`, kind: 'text' }, target: { field: 'email' },
      label: `Asked ${i}`, taughtOn: 'jobs.example', createdAt: Date.now() + i, hits: 0,
    })),
    {
      id: 'lx', signature: { question: 'expected salary', kind: 'text' }, target: { ignore: true },
      label: 'Expected salary', taughtOn: 'jobs.example', createdAt: Date.now(), hits: 0,
    },
  ]);
  await onExtensionPage(async (page) => {
    await page.setViewportSize({ width: 360, height: 600 });
    await page.click('#tab-questions');
    const also = page.getByRole('tab', { name: /Also asked as/ });
    const wont = page.getByRole('tab', { name: /Won’t fill/ });
    await expect(also).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#seg-n-also')).toHaveText('14');
    await expect(page.locator('#seg-n-wontfill')).toHaveText('1');
    // Every button of both switches on one line at 360px, none clipped.
    for (const tab of ['questions', 'profile', 'queue'] as const) {
      await page.click(`#tab-${tab}`);
      const fit = await page.evaluate((id) => {
        const btns = [...document.querySelectorAll<HTMLElement>(`#panel-${id} .seg-btn`)];
        return { rows: new Set(btns.map((b) => b.offsetTop)).size, clipped: btns.filter((b) => b.scrollWidth > b.clientWidth).length };
      }, tab);
      expect(fit, tab).toEqual({ rows: 1, clipped: 0 });
    }
    await page.click('#tab-questions');

    // There, and back: one press each way, and only one section shown.
    await wont.click();
    await expect(page.locator('#wontfill-section')).toBeVisible();
    await expect(page.locator('#also-section')).toBeHidden();
    await expect(wont).toHaveAttribute('aria-selected', 'true');
    await also.click();
    await expect(page.locator('#also-section')).toBeVisible();
    await expect(page.locator('#wontfill-section')).toBeHidden();

    // Down a long open card, the open tab pressed again is the way to the top.
    await page.locator('#also-list .also-card .also-head').first().click();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await page.click('#tab-questions');
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

    // The way across picks the view it names on the other tab, and back.
    await page.click('#tab-profile');
    await page.getByRole('button', { name: /^Questions Other ways sites ask/ }).click();
    await expect(page.locator('#tab-questions')).toHaveAttribute('aria-selected', 'true');
    await expect(also).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('button', { name: /^Your answers Answers to the questions/ }).click();
    await expect(page.locator('#tab-profile')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: /Answers/ })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#custom-section')).toBeVisible();

    // A deep link to a section in another view shows that view. (Via a blank page:
    // the same page with a new hash is not a load, and the link is read at boot.)
    await page.goto('about:blank');
    await page.goto(`chrome-extension://${extId}/src/options/options.html#questions&at=wontfill-section`);
    await page.waitForFunction(() => document.body.dataset.ready === '1');
    await expect(page.locator('#wontfill-section')).toBeVisible();
    await expect(page.getByRole('tab', { name: /Won’t fill/ })).toHaveAttribute('aria-selected', 'true');
  });
  await setLessons([]);
});

test('Options: a long list shows ten, Show more adds ten, and its search finds one', async () => {
  const before = await readProfile();
  await onExtensionPage((p) => p.evaluate(async () => {
    const { profile } = await chrome.storage.local.get('profile');
    profile.customFields = Array.from({ length: 25 }, (_, i) => ({
      id: `c_${i}`, label: `Question ${i}`, kind: 'text', value: i === 7 ? 'Grace Hopper' : `answer ${i}`,
      keywords: [], learned: true, createdAt: 1000 + i,
    }));
    await chrome.storage.local.set({ profile });
  }));
  try {
    await onExtensionPage(async (page) => {
      await page.click('#tab-profile');
      await expect(page.locator('#seg-n-answers')).toHaveText('25');
      await page.click('.seg-btn:has-text("Answers")');
      await expect(page.locator('#custom-fields .custom-card')).toHaveCount(10);
      await page.click('#custom-more');
      await expect(page.locator('#custom-fields .custom-card')).toHaveCount(20);
      await expect(page.locator('#custom-more')).toContainText('5 left');

      // By its answer, not only its name.
      await page.fill('#custom-search', 'hopper');
      await expect(page.locator('#custom-fields .custom-card')).toHaveCount(1);
      await expect(page.locator('#custom-fields .custom-name')).toHaveValue('Question 7');
      await expect(page.locator('#custom-more')).toBeHidden();
      await page.fill('#custom-search', 'nothing like this');
      await expect(page.locator('#custom-nomatch')).toBeVisible();
    });
  } finally {
    await onExtensionPage((p) => p.evaluate(async (prev) => {
      const { profile } = await chrome.storage.local.get('profile');
      await chrome.storage.local.set({ profile: { ...profile, customFields: prev } });
    }, before.customFields ?? []));
  }
});

test('Options: an answer of your own is added, answered, and worded — at the top', async () => {
  await onExtensionPage(async (page) => {
    await page.click('#tab-profile');
    await page.click('.seg-btn:has-text("Answers")');
    const before = await page.locator('#custom-fields .custom-card').count();
    await page.click('#custom-add');
    // Newest first.
    const card = page.locator('#custom-fields .custom-card').first();
    await expect(card.locator('.custom-name')).toHaveValue('New answer');
    await card.locator('.custom-name').fill('Notice period');
    await card.locator('.custom-name').press('Tab');
    await card.locator('.custom-value').fill('1 month');
    await card.locator('.custom-value').press('Tab');
    await card.locator('.chipedit-input').fill('availability');
    await card.locator('.chipedit-input').press('Enter');
    await expect(card.locator('.chipedit-chip')).toHaveText(['availability×']);

    const stored = await page.evaluate(async () => (await chrome.storage.local.get('profile')).profile.customFields);
    const field = stored.find((f: { label: string }) => f.label === 'Notice period');
    expect(field).toMatchObject({ value: '1 month', keywords: ['availability'] });

    // Put it back.
    await page.evaluate(async (count) => {
      const { profile } = await chrome.storage.local.get('profile');
      profile.customFields = profile.customFields.slice(0, count);
      await chrome.storage.local.set({ profile });
    }, before);
  });
});

test('Options: the Questions tab lists what your details also fill, and Won\'t fill gives a question back', async () => {
  await setLessons([
    {
      id: 'l1', signature: { question: 'preferred contact', kind: 'text' }, target: { field: 'email' },
      label: 'Preferred contact', taughtOn: 'jobs.example', createdAt: Date.now(), hits: 3,
    },
    {
      id: 'l2', signature: { question: 'expected salary', kind: 'text', host: 'jobs.example' }, target: { ignore: true },
      label: 'Expected salary', taughtOn: 'jobs.example', createdAt: Date.now(), hits: 0,
    },
  ]);
  await onExtensionPage(async (page) => {
    await page.click('#tab-questions');
    const card = page.locator('#also-list .also-card', { hasText: 'Email' });
    // Folded: the detail, its value and how many questions — one press opens it.
    await expect(card.locator('.also-count')).toHaveText('1 question');
    await expect(card.locator('.chip-learned')).toBeHidden();
    await card.locator('.also-head').click();
    await expect(card.locator('.chip-learned')).toContainText('“Preferred contact”');
    await card.getByRole('button', { name: /Stop filling “Preferred contact”/ }).click();
    await expect(page.locator('#also-list .also-card')).toHaveCount(0);

    await page.getByRole('tab', { name: /Won’t fill/ }).click();
    const set = page.locator('#wontfill-list .learned-row', { hasText: 'Expected salary' });
    await expect(set).toContainText('on jobs.example only');
    await set.getByRole('button', { name: /Fill “Expected salary” again/ }).click();
    await expect(page.locator('#wontfill-empty')).toBeVisible();

    // A wording added to any detail gets its card, opened to show where it went.
    await page.getByRole('tab', { name: /Also asked as/ }).click();
    await page.locator('#wording-field').selectOption('firstName');
    await page.locator('#wording-text').fill('Christian name');
    await page.click('#wording-add');
    await expect(page.locator('#also-list .also-card', { hasText: 'First name' }).locator('.chipedit-chip'))
      .toContainText('Christian name');
    await page.evaluate(async () => {
      const { profile } = await chrome.storage.local.get('profile');
      await chrome.storage.local.set({ profile: { ...profile, keywords: {} } });
    });
  });
  expect(await readLessons()).toEqual([]);
});

