# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm install
npm test                 # Vitest watch (unit + integration)
npm run test:run         # Vitest once (CI-style)
npx vitest run src/shared/matcher.test.ts   # single test file
npx vitest run -t "dedupe"                   # single test by name
npm run typecheck        # tsc --noEmit
npm run build            # tsc --noEmit && vite build -> dist/
npm run dev              # Vite dev server + HMR
npm run test:e2e         # Playwright; requires `npm run build` first
npm run package          # both release zips at the current version
npm run package -- 0.1.2 # bump every version-carrying file (no downgrades), then package
```

### UI validation

`.mcp.json` registers the Playwright MCP server with `--caps=vision`, for driving
a real browser and inspecting rendered UI from a screenshot rather than from the
DOM. It is the tool of choice for the responsive surfaces — the review card, its
pill on a queue tab and the Options profile at phone width — because most of what can go
wrong there (a crushed row, an unreachable control) is invisible to a DOM
assertion. New MCP servers load on Claude Code restart.

For UI work also start `npm run dev` and open `http://localhost:5173/dev/`, which
renders every surface against a mocked `chrome.*`, including a **390px phone
frame**. `dev/frame.html?page=…` takes `popup`, `options`, `modal` and `bind`.
The mock's seed is versioned (`full-v13` in `dev/mock-chrome.ts`): bump it
whenever its shape changes, or a browser that ran the harness before keeps the old
store.

- **`page=modal`** renders the real review card over a fake posting.
  `&state=` picks the rendering: `long`, `flush`, `failed-fill`, `learned`
  (remembered, saved, answered and set-aside rows), `appeared-later`, `already-done`,
  `nothing`, `empty`, `bare`, `pill-only`, and the pill's own states `watching`
  ("On · learning"), the learning notes with Undo — `remembered`, `updated`,
  `wont-fill` (`&open=1` for the open card's note) — `just-learned` (a field-chip
  choice, no Undo) and `paused`. Most of these are reachable on a real page only
  by typing into it, which a screenshot cannot do.
  **`&queue=1`** (or `&session=1`) makes any state a queue tab: folded, the pill
  carries "● Queue 9/60" and Next → (`state=pill-only`, `watching`, `remembered`
  — Undo, then Next); open, the card's queue block with Next → and Stop queue.
  `&queue=over` is a batch run out (no Stop), `&off=1` the switch off (the pill
  says Paused and stays), `&fold=1` folds any state (`state=already-done&fold=1`:
  Next retired on the pill), `&batch=long` the batch named with a time (the longest).
  The harness pill can be dragged; **`&pill=left`** starts it moved to the left side
  halfway down, **`&pill=right-top`** to the right near the top (with `&queue=1`, the
  widest pill).
- **`page=popup&queue=running`** (and `page=options&queue=running`) — a queue
  already running on the seed's newest waiting batch: the popup's queue block with
  Stop queue, Options' panel with Stop queue (the mock's `seedQueue`).
- **`page=bind`** is the field chip beside a box on a fake posting, and its menu:
  `&state=closed` (a recognised box), `open` (its menu: the search, what fills the
  box, the recent picks and "n more details"), `new` ("Set field", dashed), `ignored`
  ("Not filled here"), `empty` (nothing in the profile fits), `search` ("lon" typed)
  and `long` (no picks yet: the search and its hint alone). Reachable on a real page only by clicking into a box.
- **`page=options`** takes `&state=profile|answers|questions|also-asked|wont-fill`
  (the Profile and Questions tabs' sections, via the same `#tab&at=` deep links the
  extension uses), `answers-long` and `questions-long` (a seed of their own,
  `long-v2`: thirty answers, a dozen details each asked many ways, twenty set aside —
  the lists past one page, with Show more, search and folded cards),
  `sync` (the Sync tab at its "What syncs" lists), `documents` (the seeded
  cover-letter file with Preview · Download beside an empty CV), `sync-guide`, `queue-added`
  (one press of "Add to queue" — the result line with its Undo; it goes after ten
  seconds, so hover it to keep it), `postings` (the Postings view, built as Clean up is:
  Status with its count badges, Link has with its site chips, Leave out if, Added,
  Batch — with `&queue=running` the running batch first in it — Open all new and Mark
  all done with their counts, and the "16 postings" line), `postings-confirm` (Open all
  new past ten: the calm confirm with its count — the mock adds eight waiting postings
  for it, re-seeded every load), `postings-result` (the same, answered: "Opened 13
  postings" with its Undo — hover it to keep it), `batches` (the
  session panel: Start's batch picker), `add-to` (Add to, on the newest batch),
  `cleanup` (the Clean up view with
  "linkedin" in Link has and one row unticked), `cleanup-removed` (the same right after
  its Remove, confirmed — the result line with its Undo; both states re-seed the store
  on every load, because they act on it), and `fresh` (an
  empty store — the getting-started checklist).
- **`&sync=synced|running|failed|mismatch|never`** (on `page=options` or
  `page=popup`) makes the mock's account connected in that state — the Options
  top bar's sync badge and the popup's footer line; `mismatch` (with
  `&state=sync`) is the refused email check with its Combine anyway. Without it
  the harness is never connected.

Add a state whenever a surface gains a distinct rendering — **and link it from
`dev/index.html`**, or it is a state nobody looks at.

E2E loads the built extension into real Chromium (`npx playwright install chromium`
once). Always `npm run build` before `npm run test:e2e` — the suite loads `dist/`.

## Architecture

MV3 Chrome extension that fills job-application forms — **on every site, with no
per-site setup, and it never submits anything** — and **learns from what the user
types**, with nothing to press. The user presses the site's own submit button; the
extension's job ends at a filled, reviewed form.

It used to be much more: per-site configs, a recorder and a six-step setup wizard,
prep clicks, two-step redirect following, and an Apply that pressed the site's
Send button and watched for a confirmation. All of that is gone (October 2026):
real sites have too much custom logic for the automation to pay for itself. What
stayed is the fill, the queue and the sync. Do not reintroduce submit automation
or per-site configs. (The Archive export and the posting capture behind it went
too, the same month: nothing else read the captured text.) In November 2026 the
Teach button, its chooser, Confirm and the click-to-pick picker went as well: the
extension learns from the answers the user types (see Learning), and has no
controls on a row. Do not reintroduce a Teach flow or the picker. Later that month
one explicit control came back, deliberately, **on the page and not on the card**:
the field chip beside the box the user is in (see The field chip). The card's rows
still have no controls. At the end of November learning became **one rule** — next
time, the same question gets what the user left in it — replacing a five-way
decision the user could not predict, and the "Answers you've typed" records with
answers remembered outright.

### How a page is filled

1. **The content script runs everywhere, in every frame** (`<all_urls>`,
   `document_idle`, `all_frames`, `match_about_blank`). `Controller`
   (`src/content/main.ts`) loads the profile, the lessons, the settings and the two
   documents, asks the background whether the queue opened this tab
   (`MSG.QUEUE_TAB`), and — unless the on/off switch (`settings.fillAutomatically`)
   is off — starts the engine.
2. **The engine** (`src/content/fillEngine.ts`) sweeps the page: collect the
   candidate inputs, classify the ones not seen before, fill the confident empty
   ones, add a report row for each. A DOM-only `watchPageChange` (400ms settle,
   never longer than `SETTLE_MAX_MS` = 2s after the first change — `settler` — so
   a carousel cannot starve it; no scroll/resize) re-sweeps as the page changes,
   so the form behind "Apply now" and step 2 of a wizard are filled as they
   appear. What changes no markup is caught too: a trusted press or key, a
   `transitionend`/`animationend` and a `resize` (an iframe that was
   `display: none` gets one) each schedule a settled sweep — a `:checked ~ .step`
   reveal, a popover. It pauses while the tab is hidden and stands down after ten
   minutes with no new input — but a trusted `pointerdown`/`keydown` brings it
   back and sweeps at once (`wake`, throttled to one re-arm per
   `WAKE_THROTTLE_MS`), because a long step one is not a quiet page: step two
   behind "Next" is still to come.
3. **The card** (`src/content/modal/modal.ts`) shows the report. It appears as a
   folded pill — **on every page while the extension is on**
   (`settings.showActivePill`, on by default, read only in `shouldShow`), saying
   "On · learning" until there is something to count, so the user can always see
   that it is reading the page. With the setting off it appears only where
   something was filled — and on a queue tab **always**, switched on or off,
   because the queue is on it (see The queue knows its tabs). With
   `settings.openCardWhenFilled` (off by default) it opens expanded the first time
   something is filled — decided on every report, once only, so a × afterwards is
   the user's word.

### Embedded forms (frames)
Greenhouse, Lever, iCIMS and others embed the application form in an iframe from
another origin, which a top-frame script cannot see into. Every frame runs the
content script; **only the top frame draws** (`IS_TOP`). A subframe fills and
learns where it is and posts its rows upward (`MSG.FRAME_REPORT`, throttled); the
background adds `sender.frameId` and forwards to `{frameId: 0}`, which appends
them after its own rows (keyed `frameId:doc`, ids prefixed — the report still
holds still). The popup asks `STATUS`/`SHOW_REPORT` of `{frameId: 0}` only, and
sends `RUN`/`RESET` to every frame; a subframe acts on those but never answers.
The card's Fill again goes through `MSG.FILL_TAB` so it reaches every frame.

### What is a candidate, and what never is
`collectCandidates` (`src/content/fieldDetect.ts`): text-like inputs, textareas,
single selects, radio *groups* (one candidate per group), lone checkboxes, a
**group of checkboxes** — same name, same form, counted among the boxes *on show*
(so a responsive page's hidden copy does not make a lone box a group) — as one
`checkboxes` candidate holding its `group` (`tickGroups`, i.e. `learnTickBoxes`;
off, a group is skipped: a multiple choice one value cannot answer), file
inputs (even hidden — the real control behind a styled "Upload CV"), and
`contenteditable` roots. The kind is read from `el.type`, which the browser has
already normalized (`type="phone"` is the text box it draws). Never: password,
search, hidden, submit/button types, multi-selects,
disabled/read-only inputs, anything with a `cc-*`, `one-time-code`, `username` or
`webauthn` autocomplete token — the password tokens (`new-password`,
`current-password`) only when the box's own words are about a password, because
sites put them on "Country" to keep the browser's autofill out — **anything inside
a form with a password box on show** (login, sign-up; a collapsed one does not
count) or inside `role="search"`, and our own UI (`isExtensionUi`). A form that is
the whole page (it holds a `header`/`nav`/`main`… landmark — ASP.NET's one `<form>`)
leaves alone only the password's own block (`loginBlock`: up from it while it holds
≤ 8 controls, stopping at a landmark). The engine runs on every site, so this list
is what keeps it out of forms that are none of its business — the E2E `login.html`
fixture holds it, and `styled-controls.html` holds what it must *not* miss.

**A control hidden itself behind what the site drew is still a candidate**
(`standIn`): a radio or tick box at opacity 0 whose `<label>` is on show, a select
`display: none` beside an enhancement widget (`role=combobox`, `aria-haspopup`,
Select2, Chosen, bootstrap-select, nice-select…). Its outline and name chip go on
the stand-in (`markTarget`); a control whose whole region is hidden has none.

**Web components** (`settings.readWebComponents`, on; read only by the Controller):
`deepDom.ts` reads through open shadow roots, and closed ones on custom elements via
`chrome.dom.openOrClosedShadowRoot`, in page order, never into our own hosts. The
engine listens for `change` inside each root it finds (`change` is not composed —
the document never hears it) and observes its mutations, reads an event's real
target from `composedPath()` (`origin`), and `userIsElsewhere` asks
`deepActiveElement`. Radio groups and `aria-labelledby` look in the input's own root.

### Classifying an input
`classify` decides each fresh candidate, in order of authority:

1. **A lesson** (`lessonFor`, `shared/inputSignature.ts`) — the user's own word
   about this exact input. An `ignore` lesson takes the input out of the report.
2. **Heuristics and keywords, scored together.** The built-in `FIELD_KEYWORDS`/
   `AUTOCOMPLETE_MAP` tables over id, name, label, aria-label, placeholder and the
   question text; plus `keywordMatch` (`shared/profileFields.ts`): a custom field's
   label and keywords, or the extra wordings the user gave a built-in, matched as
   **whole phrases** of the fingerprinted question, at weight 8 (beats every guess
   but autocomplete). Greedy, one input per field per page; a field already
   holding a live input from an earlier sweep cannot be claimed again — live meaning
   on show (a wizard's hidden step holds nothing) and filled or a confident match (a
   low guess we did not fill holds nothing against a box that plainly asks).
3. **Uploads**: every *named* file input is claimed first; only then may `resume`
   fall back to an unlabelled one (at `low`) — never one whose `accept` takes no
   document (`takesDocuments`: a photo box). The cover letter never falls back.

**Each document goes into an upload at most once per page** (`attached` in the
engine, cleared only by `reset()` — "Reset this page"). Upload widgets re-draw a
*new* `<input type=file>` after taking the file, and again on their own Remove; the
new element is fresh to the engine, and `liveClaims` frees `resume` the moment the
old one disconnects (a lesson ignores `claimed` altogether), so each re-draw used to
be filled again: the CV sent over and over, and the user's Remove never sticking. A
fresh upload classified to an attached document whose old row's element is gone is
that row re-drawn (`redrawnUpload`: the entry follows the new element, nothing is
written, no row is added); any other upload for it is left empty, `attachedOnce`
(done, "already attached once on this page"). Only a choice from the field chip
attaches past it. The E2E `upload-widget.html` fixture holds it.

**The attach is recorded when the file is handed over, never judged by what the box
holds afterwards.** `fillFileInput(input, file, onHanded)` returns true once `files`
took, and calls `onHanded` (the engine's `noteAttached`) *before* dispatching
`input`/`change`. Many widgets take the file in their `change` handler and then empty
the box (`value = ''`) for the next one; reading the box after the dispatch called
that a failure, so nothing was recorded, the row stayed open, and every `reconsider()`
(any lesson learned, any storage change in any tab), every Fill again and every
re-draw sent the CV again. `upload-widget.html?clear=1` holds it (with
`skipFilesOnForm` off, so the record stands alone).

**A document waits for the page to be ready for it** (`settings.waitBeforeUploads`, on;
read only by the Controller). An upload widget may not be ready when the page shows it:
Greenhouse's job board sets each file box up with a request made after the form mounts,
and a CV handed over before it returns failed on the site's side — "Cannot read
properties of undefined (reading 'uploadFile')" — and, the attach being on record from
the handover, was never tried again. So `tryFill` holds an upload (`holdUpload`) until
`load` and then `UPLOAD_QUIET_MS` (1.5s) with no page change, never longer than
`UPLOAD_MAX_WAIT_MS` (8s, a `settler`); `attachPending` then looks at each one again as
it is *now* (the user may have attached by hand, the page may show the file). Text
fields are not held, nor is a field-chip pick; Reset and stop drop what waits.
`upload-late.html` holds it, and holds the failure with the setting off.

**A document goes in with the type its name says, and only where it is accepted**
(`shared/docType.ts`, pure). A file picked by hand reaches a site with the type the
browser read off its name; ours is rebuilt from storage, and a CV stored from a
phone's picker or a cloud drive could carry a blank type — handed over as
`application/octet-stream`, refused by every widget that checks `file.type` ("This
input does not support…") while the same PDF picked by hand went in. `fileTypeFor`
gives the name's type whenever the name says one, in `fileToCvFile` (so it is stored
and synced that way) and in `cvFileToFile` (so an old stored file is mended on the
way out). An upload whose `accept` refuses the document (`accepts`) is never handed
it — not even from the field chip; the row says what the box takes ("takes images
only, not cv.pdf", `refused`, `refusedUploadText`), and the document is not counted
as attached, so a box that takes it still gets it. `upload-strict.html` holds both.

**A page that already shows the document has it** (`settings.skipFilesOnForm`, on;
read only by the Controller). Before attaching into any upload, `pageHas` asks
`pageShowsFile` (`content/uploads.ts`: the page's text, `aria-label` and `title`,
our own UI skipped) for the file's name as a whole token (`shared/fileShown.ts`:
`my_cv.pdf` is not `cv.pdf`). Shown → the document joins `attached` — no box on the
page gets it, and the user's Remove does not bring it back — and the row is
`attachedOnce` + `shownOnForm` ("cv.pdf is already on this page"). That is what
covers a reload, a postback, a draft the site restored: a new page load knows only
what the page shows, so a form that lost the file on reload (it is not shown) gets
it again. `upload-widget.html?draft=1` holds it.

Weight ≥ 5 is `high` and is filled; below is `low` — reported, never filled. The
"text written above the box" source is weight 4 on purpose: it is loose ("Tell us
about your first project" says "first").

### Question text and signatures
`shared/questionText.ts` reads what an input asks, in order: `<label>`,
`aria-labelledby`, `aria-label`, a radio group's `<legend>` (or `role=radiogroup`
name), the nearest preceding text block in its container (stopping at the first
sibling that holds another control — that text belongs to another field), then
`placeholder`, then `title`. `fingerprint` normalizes it (diacritics, punctuation,
"*", "(optional)", leading filler like "please enter your"). `sectionText` is the
enclosing legend or the nearest heading above.

**A lesson must name exactly one input**, because a lesson is global and wording
alone collides ("Name" for you and for a referee). `uniqueSignature` starts from
`{question, kind}` and adds `name` (only if it looks stable), then `section`, then
`options` until exactly one input on the page it is learned on matches; failing that it
stores `index`. An input with no words and no usable name is pinned to its `host`
— a global lesson on "an unlabelled box" would match one on every site. On any
later page a lesson matches only when **every stored part is equal**; the more
specific of two matching lessons wins; and a lesson that still matches two inputs
fills **neither** (`'ambiguous'`). Exact matching only — never fuzzy: a wrong value
in an employer's form is worse than a blank one.

### The report
One row per **input** (`FieldMatch`): `question`, `kind`, `field?` (absent = not
recognised yet), `source` (`lesson`/`heuristic`/`keyword`/`none`), `confidence`,
`filled`, `kept` (left alone because it already held an answer), `learned`,
`answered` (the user typed the answer), `ignored`, `later`. `matchStatus` makes
`filled`/`kept`/`ignored`/`answered` green. **A row has no buttons** — the report
only reports; its tag says Learned / Saved / Yours / Won't fill when typing changed it.

**The report holds still.** Rows are banded once, at the first sweep (new, then
to check, then filled); inputs that arrive later are appended under an
"Appeared later" head — including an input the user answered that no sweep had
listed. A row's status may change *in place* — typing and learning change it —
but no row ever moves under the eye reading the list.

**Never take the focus from the user.** `fillTextField` visits a box (focus, write,
blur) for the site's own validation — but not while the focus is in another box: a
re-check after a lesson is learned would otherwise pull the focus out of the box the
user just moved to, and blur it mid-answer — nor while the focus is in *that* box (a
field-chip pick writes into the box the user is in; they stay in it). The field menu's
search counts as a box (`deepActiveElement`), so nothing fills behind it with a visit.

**Nor the scroll.** Every focus we give a box on the page — the visit, a dropdown's
open, the card's focus restore — passes `preventScroll: true`: a plain `focus()`
scrolled each filled box into view, so a long form loaded and jumped to its last
(lowest) box. A site may still scroll in its own focus handler or as its dropdown
opens, so the engine's `write` and `runDropdown` run under `holdScroll`
(`content/scrollHold.ts`; `settings.holdScrollWhileFilling`, on, read only by the
Controller): the window's scroll is put back afterwards (`behavior: 'instant'`),
unless the user wheeled, swiped, pressed or typed meanwhile. The E2E `long-form.html`
holds both (`?scroll=1` is the site that scrolls).

**Never write over an answer.** The engine fills only inputs where `hasValue` is
false (a select whose selected option is a prompt counts as empty — `isPromptOption`: the first option, disabled, punctuation only, or starting with a prompt word once its dashes are gone, "-- Select --", "בחר"), and marks an
input the user has typed in (a *trusted* `input`/`change` — our own fills dispatch
untrusted events) as never to be written again. A radio or tick box is set by
`click()`, whose `input`/`change` Chromium marks *trusted*: every event heard inside
our own synchronous write (`ownWrite`) is ours, never the user's answer — without it
a filled radio group learned "Yours" on the next site, and a tick box we ticked could
not teach its untick. `reconsider()` (on a profile or
lesson change) re-classifies only rows still open, unanswered and untouched.
Learning never writes either: the box holds the user's answer.

On the page: recognised inputs get an outline; **unrecognised ones get none** (on
every site that would be a ring round every search box); every recognised input
also gets its name chip, on every page (as in 0.1.4 — the chip is what makes an
outline readable without opening the card).

### Learning
There is nothing to teach. When the user **commits** an answer — a trusted
`change`, which the browser fires on blur only if the value changed (or, for a
contenteditable, `focusout` after a trusted `input`, compared with its text at
`focusin`) — the engine reads it back (`content/answer.ts` `readAnswer`) and hands
`onAnswer` the row as it was. Never a plain `blur`: `fillTextField` focuses and
blurs every box it fills, and those focus events are *trusted*.

`fieldsAnswering` asks which fields would have produced that answer, by the
fill's own rules (`optionFor`/`radioFor` for a select or radio group, normalized
equality for text — or the same digits for two phone-shaped values, `samePhone`,
so "+1 (555) 123-4567" is the stored "+1 555 123 4567" but the local number never
equals the international one — the file name for an upload). `decideLearning`
(`shared/learning.ts`, pure; `learningPolicy` is the one place `learnFromTyping`,
`learnTickBoxes` and `learnLongAnswers` are read) applies **one rule: next time, the same question gets what the user left in
it.** In order:

- **nothing** — the switch off, or a box **set aside** by a lesson from an earlier page (`before.setAside`:
  `ignoredBy`, or an ignored row not learned on this page). Set aside *on* this page
  by what the user just did — or reopened by the field chip's "Something else…" — the
  latest answer counts instead.
- **a lone tick box** (`decideTick`; `learnTickBoxes`, on a form only) — kept for its
  *own* question, never linked: `readAnswer` reads `Yes`/`No`, `fieldsAnswering`
  returns nothing, so one "Yes" never ticks every consent box. Ticked → **create** a
  `yesNo` answer (or **update** a learned one); our tick taken off → the learned answer
  follows to No, else `ignore`; unticked when we never ticked it → nothing (we never
  untick).
- **emptied after we filled it** → `ignore` ("Won't fill"). Emptying never empties the
  profile.
- **an upload** whose file is exactly one stored document → a link to it.
- **one field holds it** and it is distinctive (≥3 characters, not yes/no/none, not
  1–2 digits) *or* it is the field we guessed → **link**: a lesson to that field
  (nothing if the row was already a confident match to it). Several fields hold it
  and our guess is one → a link to the guess. A low guess the user answered becomes a
  lesson — what Confirm used to do; the international phone over our local one moves
  the box to `phone`.
- **a first answer** — the box was recognised (`high`) as a detail the profile has
  **nothing** for, we did not fill it → the detail takes it (`Decision.save`,
  `Controller.saveFirstAnswer`, which re-reads the field inside `mutateProfile` and
  writes only if it is still empty; stamped, so it syncs).
- **not on a form** (`onForm`: nothing in this frame was recognised — the field
  chip's gate) → nothing. A contact form's "Subject" is not an application.
- **a group of tick boxes** (`checkboxes`, `learnTickBoxes`) → **create** (or
  **update**) a `choices` answer: the ticked boxes' labels, one per line. The engine
  waits `GROUP_SETTLE_MS` after the last tick, so three ticks are one "Remembered".
  `fillCheckboxGroup` ticks only when every line names exactly one box, else nothing.
- **long text** (textarea, contenteditable, >`MAX_REMEMBERED_LENGTH` = 120
  characters; `learnLongAnswers`, up to `MAX_LONG_ANSWER`) → **create** a `longText`
  answer, or **update** a learned one — **except** an edit of *our* fill of a saved
  long detail (`before.longDetail`: cover letter, additional information, a long field
  the user made), which is that letter tailored for one employer → nothing.
- **the box held a learned answer** (`before.learnedField`) → **update** its value:
  an answer remembered from a page follows the latest one, and every question it
  fills follows with it.
- **anything else** → **create**: a new answer kept for this question — a
  `CustomField` with **`learned: true`**, named after the question (`answerName`),
  kind `yesNo` for a yes/no, plus a lesson to it (`Controller.createAnswer`). Typed
  over a fill a heuristic or a wording made, it is **narrow** (below).

**A saved detail is never overwritten from a page** — a built-in that holds a value,
or a field the user made. Typing over one gives the *question* its own answer
instead. The only page writes are a first answer into an *empty* detail, a new
learned answer, and an update to a learned answer — every one named on the pill with
Undo. **A learned answer's `label` is never a wording** (`phrasesFor` skips it): it
is the question it came from, and "Name" as a wording would fill every name box. It
fills the questions its lessons name, and any wordings the user adds; a second
question answered with the same distinctive value links to it, so one answer
gathers its questions.

**Override lessons are narrow** (`narrowSignature`): a `create` or `ignore` that
replaces a value a built-in heuristic or a wording filled keeps *every* part of the
input (name, section, options), and one with nothing beyond its question is pinned to
its `host`. `uniqueSignature` stops at the first form unique on the page — for a lone
"Name" box on a wizard's referee step that is just "name", and the referee would take
over every "Name" box on the web. Links stay minimal and global. A row a lesson
decided keeps that lesson's signature when relearned (otherwise a fresh, less
specific signature would sit beside it and the old one keep winning).

**Every learning is named on the pill with an Undo** for `UNDO_FLASH_MS` —
"Remembered · Notice period", "Updated · Notice period", "Won't fill · Expected
salary" (`LearnNote`, `labels.learnText`; a sibling of the pill's button,
`.cf-pill-pair`; the open card shows the same note in its footer). A field-chip
choice is named for a moment without one: the menu is where it is changed. The frame
that learned it keeps a `LearnEvent` (the row as it was — `engine.rowState` — the
lesson before at that signature, a created field, a written value); Undo puts all of
it back (`undoLearn`: deletes a created answer, restores a value only if the field
still holds the new one, restores the old lesson, `engine.restoreRow`), and a
question that was **new** (or a box taken for an empty detail) is then set aside, so
the next form does not learn it all over again. The box stays the user's for the rest
of the page (`undone`). A subframe's Undo: `MSG.UNDO_TAB` → background →
`MSG.UNDO_LEARN` to every frame, and the one holding the token acts.

`Controller.learn` serializes through a promise chain, stores the lesson (`teach` in
`lessons.ts` — one per signature, replacing), and `engine.learned` updates the row in
place without writing; its tag reads **Remembered**.

Lessons and custom fields **sync**, like the profile (see Syncing). Options splits
them by what they are. **Profile** holds values: beside the details form, **"Your
answers"** (`#custom-section`) — the user's own and the learned ones, newest first
(`createdAt`), each with its answer and "Fills questions like" (wordings plus learned
questions), a learned one marked. **Questions** holds which questions get filled:
**"Also asked as"** (`#also-section`) — a card for each built-in that fills other
questions, **folded** to its name, value and question count (`openAlso` keeps the open
ones across a redraw; a search opens what it matched), open showing its wordings,
editable, and the questions remembered for it, quoted, each with ×; `lessonNote`
writes "in “reference 1”", "on site.com only", "by position" beside a lesson tied to
more than its words — and one "Add a wording" row for any detail; then **"Won't
fill"** (`#wontfill-section`) — the `ignore` lessons, each with Fill again. All three
lists grow by themselves, so each shows `PAGE_SIZE` at a time with Show more and a
search box once it is longer than a page (`listViews`/`pageView` in `options.ts`,
`shared/listSearch.ts` — every word, any order, diacritics ignored); the query and the
count survive a redraw. The page redraws them when lessons or custom fields change
elsewhere, unless focus is inside one.

### Names in two scripts
A name written in another script (Hebrew, Cyrillic…) is kept twice: `firstName`/
`lastName`/`fullName` as written, and `firstNameLatin`/`lastNameLatin`/`fullNameLatin`
in Latin letters (`shared/nameScript.ts`). A box that says *latin / english /
romanized / transliterated* (`LATIN_MARK`) is the Latin field's outright:
`FIELD_REQUIRES` keeps the Latin fields out of any box without the mark —
autocomplete included, so `given-name` alone is the name as written — and
`FIELD_EXCLUDES` keeps the plain ones out of a box with it. A box that just says
"First name" is decided in `classify` step 2b (gated by `settings.preferLatinNames`,
read only by the Controller): a *heuristic* match to a plain name becomes the Latin
one when the question is in Latin letters (`isLatinScript`; any letter of another
script makes it not), the profile keeps the Latin spelling, and no box that says
"English" took it already. **Only towards Latin, never back**: a form asked in
another script with the name as written empty is left for the user, whose answer is
then a first answer with Undo — filling it with the English name would have them
type over our fill, and that learns an `ignore`. Lessons and the user's wordings are
never switched. Options → Profile gives the six their own "Name" heading at the top
of Your details (`#name-fields`, then "Contact and address", then "Phone number"; one
form, one Save).

### Phone numbers in parts
Forms ask for a number in pieces: a dial-code list and the rest, a prefix and the
rest, a US area code · exchange · line. `shared/phoneParts.ts` (pure) **derives** six
fields from `phone` and `phoneLocal`, never stored (`PhonePartKey`, excluded from
`TextFieldKey`, so typecheck keeps them out of `profile.values`; `normalizeProfile`
drops any that appear): `phoneCountryCode`, `phoneAfterCode`, `phonePrefix`,
`phoneAfterPrefix`, `phoneLocalPrefix`, `phoneLocalSuffix` (the last four named
after the `tel-area-code`/`tel-local`/`tel-local-prefix`/`tel-local-suffix`
autocomplete tokens). The split follows the user's own spaces and dashes; an
unspaced international number loses its country code by `splitDialCode` (E.164 codes
are prefix-free, so the first known one is it); a run of digits is split only by a
fixed plan (`+1` 3-3-4, `+972` 05x/07x/0x) — anything else is undefined, and an
undefined part is never filled. `fieldValue` computes them
and `setFieldValue` refuses them, so fill, learning, lessons and the field chip all
work unchanged; a page can never "save a first answer" into one.

`phoneGroups` (`content/fieldDetect.ts`, step 1b of `classify`, gated by
`settings.splitPhoneNumbers`, read only by the Controller) finds 2–4 consecutive
candidates **alone in their container**, with phone words or a dial-code list (a list
of country names counts as one under phone words), none
more plainly another field, in a shape `partsFor` knows (code/prefix/short/number by
options and `maxlength ≤ 4`). Two whole-number boxes never group; a flat form holding
every input in one element is left alone (fails closed). **A group is filled whole or
not at all**: if any member's part is missing or will not go in (`fits` in `fill.ts`),
every member is `low`. Part words always need phone context ("Name prefix" is Mr/Ms;
a bare "Country code" may be ISO), and "include area code" says a whole number.

`fill.ts`: **a value longer than a box's `maxlength` is never written** (a phone
value falls back to digits only — the native setter ignores the limit, which once put
a whole number in a 3-character box). `optionFor(el, value, hint)` (over any list:
`choiceFor`) matches a dial code as a whole token ("+1" is never "+1242"; US/Canada
broken by the profile's `country`, else fail closed) — and, on a list that shows no
codes, by its country ("Israel" for +972); a `country` by any of its names, codes or
flag ("IL", "ISR", "ישראל"); and a prefix with or without its trunk 0. `fillSelect`
sets the option itself (`selected`), since two options may share a value. `answer.ts`
reads choices back by the same hint, and a kept field beats a derived part with the
same digits (a US number after its +1 *is* the local number). The chip's menu offers
parts only on a phone box or a list that shows one. Options → Profile gives the two numbers
their own "Phone number" heading inside Your details (`#phone-fields`, in the same
`#profile-form` and under the same Save as the grid above it), with the live "Your
number in parts" line under them (`phoneSplitLines` in `labels.ts`).

### Countries and dropdowns
`shared/countries.ts` (pure) is the one table of countries: ISO2 · ISO3 · dial code,
names from `Intl.DisplayNames` in English and the page's languages (`pageLocales`),
a few aliases (USA, UK, Holland…). `countryOf(text)` fails closed on a word that is
two countries ("Korea", "Congo").

**Dropdowns a site drew** (`settings.fillDropdowns`, on; read only by the Controller)
— `shared/widgets.ts` tells them apart: a **typeahead** (`isCombobox`: an input with
`role=combobox`, `aria-autocomplete`, or a library's class — react-select, MUI
Autocomplete, Select2's search, vue-select, Choices, Google Places), a candidate of
its own kind with `dropdown: true`, so its lessons stay as they were; and a **list
button** (`isListButton`: `aria-haspopup=listbox` or a `role=combobox` that is no
box), kind **`listbox`** — never one drawn beside a native select it stands in for
(`besideSelect`). `widgetValue` reads what either shows (a typeahead may empty its
box and show the pick beside it — looked for in its own control only, never another
list's), and a prompt is nothing. A `<datalist>` is filled at once by its options
(`listValue`).

`content/dropdown.ts` `fillDropdown` works one as a hand does: type the search term
(`searchTerms` — a dial code by its country's name, the page's language first) or
press the button, wait up to `DROPDOWN_WAIT_MS` for options (the list it
`aria-controls`, else options newly on show), pick by `choiceFor`, press it, and
check the widget shows it. **It fails closed**: no one option, or no change, and what
was typed is cleared and the list closed — the row "would not take" the value. A
typeahead that never opens a list is a text box after all and takes the value. The
engine works them **one at a time** (`dropdownChain`), reports each when done, and
**never while the user is in another box** (deferred until a `focusout`). A trusted
press on a drawn option (or Enter in a typeahead) is the user's answer to its
dropdown — the one that `aria-controls` the list, else the one pressed last — read
`PICK_SETTLE_MS` later and committed once (`entry.committed`); a location typeahead
that failed closed learns the user's full pick ("London, UK"), which fills it next
time. The E2E `dropdowns.html` holds all of it.

### The field chip
`content/bindChip.ts` — the explicit way to say what fills a box, and the one
control the extension puts on someone else's page. When the user **moves into** a
box (`onFocusInput`: a trusted `focusin` within `MOVE_IN_MS` of a press on that box
or its label, or a Tab/Enter — a focus is trusted whoever caused it, the site's
`focus()` on step two and our own fill's focus included, and never while the engine
is writing), a chip stands where its name chip sits (`positionAbove`; the name chip
is hidden meanwhile, `suppressTag`): the field's name, "Set field" (dashed) for a
question nothing recognised, "Not filled here" for one an `ignore` lesson set
aside. It is drawn as a control — a paper pill outlined in the accent — never like
the ink name chips, which cannot be pressed.

- **Gate** (`Controller.onFocusInput`, the one reader of `offerFieldMenu`): a
  recognised box, or any box in a frame where something was recognised. A chat box
  or a lone comment field elsewhere gets nothing.
- **The menu** (`shared/binding.ts` `bindChoices`, pure): only values the user
  keeps that this control can take — the stored documents for an upload, yes/no
  fields for a tick box, values with a matching option (`optionFor`/`radioFor`) for
  a select or radio group, every detail with a value otherwise — then
  "Something else…". Nothing fits → a pointer at Options.
- **What it shows** (`menuView`, pure): up to `ALL_SHOWN_UP_TO` (6) values, all of
  them — what fills the box first, then the recent picks, then reading order. More
  than that, and only what fills the box and up to `RECENT_SHOWN` recent picks are
  listed, under a **search box** (`.cf-search`, primitives.css) that finds any value
  by its name or any part of its whole value (`matchesQuery`, up to
  `RESULTS_SHOWN`); the line under the items (`bindMenuHint`) says how many more
  there are, or that nothing matches. The search takes the focus as the menu opens
  on a fine pointer, never on a phone (a keyboard over the list). Arrows walk the
  search and the items, Enter in the search takes the first, Escape clears the query,
  then closes the menu with the focus back in the box; a pick puts it back there too.
- **Recent means picked here**: a lesson made by a chip pick carries `chosen: true`
  (`Controller.bindInput` → `storeLesson`), and `lessons.chosenRecency` lists the
  fields of those, the newest `createdAt` first — so the order needs no storage of
  its own and syncs with the lessons. An answer learned from typing is not a pick,
  and fills (hits) never move a field.
- **A pick** (`Controller.bindInput`): a lesson for that input, through
  `signatureFor` (the deciding lesson's signature, else `uniqueSignature`) and the
  learning chain; `engine.bind` shows it in place and writes **only into a box that
  is empty or still holds exactly our untouched fill** — local → international
  replaces our own value; the user's answer is never written over. An input with no
  row (ignored, or prefilled and unrecognised) gets one, appended. The profile is
  never changed from the menu.
- **"Something else…"** (`Controller.somethingElse`, `engine.reopen`) — none of these;
  the box may be a new question, or a wrong fill. Our untouched fill comes out, the row
  stops naming a field, and the focus goes back into the box (under the engine's
  `writing` guard, so it does not bring the chip back). A box we had recognised as a
  detail learns `ignore` at once — narrow when a built-in or a wording made the call,
  named "Won't fill" with an Undo that also puts our fill back (`refill`). A box nothing
  knew, or one already set aside, stores nothing. Either way the box is opened to
  learning (`learned`, `ignoredBy` cleared — even a question an earlier page set aside),
  and what the user commits next is learned by the one rule under the same signature,
  replacing the `ignore`. Left blank, "Won't fill" stands.
- **Out of the page's way**: a shadow host (`BIND_HOST_ID`, in `OWN_SELECTOR`)
  holding `type="button"` buttons and, in a long menu, one `type="search"` box in no
  form (never a candidate; the engine skips our hosts anyway); `input`, `focusin` and
  key events stop at the host, and the engine's `onActivity` ignores our own UI, so a
  key typed in the search is never a move into a box; appended inside the box's
  `dialog`/`[role=dialog]`/`[aria-modal]` when it has one (click-outside handlers,
  focus traps and the top layer then count it as inside); pointer and key events
  stopped at the host; position corrected when a transformed ancestor re-bases
  `position: fixed`; `RELEASE_MS` of grace after blur, because on a phone the tap
  that reaches the chip blurs the box first. It appears on the focus a press gives the box,
  *before* the press is released, so the host takes no pointer events until that
  press ends (`letPressFinish`): a tick box's click must finish where it began, or
  the box never ticks. Its hint is hidden text, not an
  `aria-label`, so the button never shares the box's label name.
- Drawn by the frame that holds the box, like the name chips. An upload hidden
  behind a site's own button cannot be focused, so it has no chip.

### The card
`FillerModal` extends `Sheet`. It is the report and nothing else — the Job view
(the posting, re-read from the page), the fullscreen toggle and the ⋯ menu are gone
(October 2026). Header: site name · `Done` chip · the report's worst-status dot ·
the on/off switch · ×. Footer: `Fill again` alone (sweep again, in every frame,
never over an answer) — on a queue tab too; above it, on a queue tab, the **queue
block** with Next → and Stop queue (see The queue knows its tabs). **There is no
coral primary** — the one thing left
to do is the user's own submit on the site. **Reset is deliberately not on the
card**: it blanks every field just filled and throws the report away; it lives on
the popup as a quiet "Reset this page" link.

### The flow banner
`src/shared/flowState.ts` (pure) picks one of five states, worded in
`labels.FLOW_TEXT`: `alreadyDone` (the job database has this URL as `done` —
shown first, Next retired), `empty` (the profile has nothing to fill with —
worded about the profile, never the page), `nothing` (a page whose questions are
all new — answer them and each is remembered), `watching` (nothing on the page at
all — the card opened from the always-on pill), `ready` ("Filled — submit on the site when you
are ready"). The quiet states ride in the footer.

### The queue knows its tabs
`background/session.ts` keeps `queueTabs` (tab → posting, the slots) and
`queueChildTabs` (a tab opened from a queue tab → its root tab: the employer's
form behind "Apply on company website"; it gets the queue on its pill but takes no slot) in
`chrome.storage.session`. A tab is recorded **the moment it is created**, not after
the batch — the page asks as soon as it loads — and the content script asks once
more 1.5s later in case it still won. `queueTab(sender.tab.id)` answers only for
the sender's own tab.

**Closing a queue tab finishes it**, always — it is not a setting: the user
submits by hand, so closing the tab is the one "done" the extension hears.
`finishOnClose` moves a `new` posting to `done` and nothing else, then the next
posting opens. **Next → always closes its tab** too (`SESSION_SKIP` — the message
keeps its old name), `SKIP_CLOSE_DELAY_MS` after the press (so the press is seen to
land), and frees the slot at once. Next on a
posting removed while its tab was open (Clean up) closes the tab and leaves the
posting removed — logging `done` after a tombstone would bring it back. Tabs that closed while the worker slept are finished the
same way in `liveTabs()`. A child tab finishes nothing.

**Stop closes the queue's tabs and finishes none of them** (December 2026: Stop
used to leave them open, and closing them afterwards marked every one done — Stop
is "not now", never "done"). `stopSession` sets `active: false` at once (a top-up
mid-stagger re-reads it before every open), then in the chain `closeQueueTabs`
**unmaps first** — Next's pattern, so the close the browser reports is not taken for
a finish — and removes the tabs. Child tabs (an employer's form) stay open, let go
of: unmapped into `queueLingerTabs`, so the page hears `inQueue: false` and
`refreshQueue` takes the queue off its pill; the switch waits for them (below). One press, no
confirm; the posting a Stop closed is offered again by the next Start (it resets
`opened`). There is no Resume: Start on the same batch carries it on, its count
where it was, because progress is the batch's own.

**On a queue tab the queue is part of the card — one object, not two marks in
opposite corners** (December 2026: a bottom-left queue chip used to carry the
count and Stop, and opened the same card as the pill; the card had a queue line
with Stop of its own and Skip in its footer — the count three times, Stop three
times, two ways into one card). Each action now has one home on the page:

- **Folded, the pill** carries the queue after this page's counts — "5 filled ·
  2 new  ● Queue 9/60" (`pillQueueText`, the `.cf-pill-queue` span, inside the
  half that opens the card) — and **Next →** as its last half (`.cf-next`,
  `data-k="queue:next"`): one press, the posting done, its tab closed, the next one
  open — the same as closing the tab. While a learning is named the halves are main ·
  Undo · Next, the count left out for the moment; Next stays last. The pill's words
  give way (ellipsis) before it leaves a 390px screen. **Stop is never on the pill**:
  it closes every queue tab and is pressed once a session at most.
- **Open, the card's queue block** above the footer (`.cf-queue-block`): state and
  batch beside the dot, the count, the bar, "2 open · 49 waiting", then **Next →**
  and **Stop queue** in halves (Stop only while the queue runs). Next is in both
  states because the pill folds away while the card is open — the pattern of the
  learning Undo, on the pill and in the open card's footer.
- The pill shows on **every** queue tab — before anything is filled, and with the
  switch off ("Paused", `pillText`'s `off`; `pause()` folds the card there instead
  of dropping it, `standDown`), because the queue must stay in reach.
- On a posting already done Next is **retired** (`aria-disabled`): pressed on the
  pill it opens the card with the "Already done" help open; in the block it toggles
  that help. `nextPosting` refuses.

A queue tab asks `QUEUE_TAB` again whenever `jobUrls` or the session record
(`QUEUE_SESSION_KEY`) changes, so the pill and the queue block count a posting
finished in another tab, and come off a tab a Stop let go of, without a reload.

**The queue looks the same on every surface** — its state in words beside one dot
(`.cf-queue-dot` in primitives.css: filled while running, `.idle` a hollow grey
ring), its batch, its count, and its controls named in full — "Stop queue", never a
bare "Stop": the pill's count and Next on a queue tab; the card's queue block; the
popup's **queue block** (the same `.cf-queue-block`, shown only while a queue runs,
on any tab: state and batch + count, bar, "2 open · 46 waiting", then Stop queue
across it — no Next: moving on from a posting is done on the posting); and Options'
session panel (Start queue / Stop queue). Words: `ACTION_LABELS.next`/`stopQueue`/
`startQueue`, `QUEUE_CONTROL_ARIA.next`/`stop` (say what happens to the posting and
the tabs), `pillQueueText`, `queueStateText(state, batchName)`, `queueCountText`,
`queueLeftText`, `pillAria`, `batchName`.

### Surfaces
- **Popup** — the on/off switch in the header (the same act as the card's; off
  reads "Paused on this browser"), Fill (100%, or "Show report" when the card is
  folded — it fills one page even while paused), then Queue · Options in equal
  halves, never hidden; "Reset this page" under the
  detail line once something was filled; the queue block (while the queue runs, on
  any tab) with Stop queue across it — no Skip or Next, which live on the posting's
  pill; the popup stays open on a Stop. Queue deep-links to the URL importer. The footer carries the
  sync line (below) once an account is connected.
- **Options** — six tabs: Queue · Profile · Questions · Settings · Sync · Help,
  following the `tab-`/`panel-` id convention (deep-linking comes free:
  `#tab&at=<section>&focus=<selector>`). At ≤640px the six stay one row down to a
  360px screen (2px padding floor — the tabs share the rest; the E2E measures it), and
  the strip spans exactly the panel (`.topbar` has no side padding of its own). **Easy
  in and out of a long tab**: every tab opens on a **section switch** (`.seg`, a
  `role=tablist` of `.seg-btn`s spanning the section) that shows **one view at a
  time** — Queue: Queue (stats, session, Add to the queue, and the Getting started
  card under the switch) · Postings · Clean up; Profile: Details · Documents · Answers n;
  Questions: Also asked as n · Won't fill n; Settings: Behavior · Queue tabs · Review
  card; Sync: Sync · Backup; Help: How it works · Setting up sync —
  so the way back is the same one press as the way there — a jump row that only went
  down was tried and dropped. Each button's `data-sections` lists its view; the switch
  moves into the view's first section so the folder still joins its tab.
  `revealSection` shows the view holding its target (`showViewOf`), so every deep link
  and the checklist's Go → keep working. The tab strip is sticky, and **pressing the
  open tab again scrolls to its top**. The way to the other tab is a **navigation row**
  (`button.nav-row[data-tab][data-at]`: title, one-line description, the page's
  `--icon-chevron` turned to point on, the whole row one target; no paper and a
  **dashed accent outline** — the field chip's dashed "Set field" edge — so it never
  passes for one of the solid cards above it, accent-weak on hover) at the foot of
  Details and of Also asked as — not a secondary button, which reads as an action
  here, and not an inline link. An E2E that presses or measures something outside a
  tab's first view picks that view first (`showSection(page, id)`). A view's sections
  are hidden with `hidden`, so no other code may toggle `hidden` on a section inside
  a view — the checklist is a `div` for that reason. The Queue view is, in
  order: Job queue (stats + session panel: idle, `#session-batch` — the batches with
  postings waiting, the one Start offers preselected — Tabs at once and Start
  queue; running, its batch, the tabs open and Stop queue) → **Add to the queue**
  (`#import-section`: **Add to** (`#add-target`: New batch, then every batch with
  postings waiting — see Batches; Add goes into the batch Add to *shows*, and storage
  follows it — a rebuilt list keeps its value, and `renderQueue` draws one at a time,
  so a stale read never paints last), paste, **one press** of `#add-urls`, and `#add-result` beside the button says
  "Added 10 links to the queue. In a new batch." with an **Undo**, which tombstones
  exactly those and puts Add to back if that add moved it —
  there is no dialog. The line goes after `ADD_RESULT_MS` (10s), on the next add, or
  when the box is typed in; the clock stops while the pointer is on the line or focus
  is in it, so the Undo never vanishes from under the hand reaching for it); the
  Postings view is newest first (`lastAddedAt`), ten at a time (`PAGE_SIZE`), and is
  **built as Clean up is** (December 2026: it had batch cards above three filters, a
  different header and no count) — the heading with its `?` and one line
  (`CONCEPT_HELP.postings`), **Clean up's five filters** as the same fields in the same
  order (`url-status`, `url-match` + `url-sites`, `url-keep` worded **Leave out if** —
  on a list that shows, what Keep if spares is left out — `url-from`/`url-to`/`url-ages`,
  `url-batch`), each with its `?` (`POSTINGS_HELP`, worded "Shows"), the action row
  (Open all new · Mark all done · Clear filters, then the result with its Undo), the
  count line (`#url-summary`, `postingsSummary`:
  "16 postings", "4 postings match"), then the rows. **One code path draws both
  panels**: `FilterPanel` (`{prefix, get, put, redraw}`, `POSTINGS_PANEL` over
  `postingsFilter`, `CLEANUP_PANEL` over `cleanupFilter`, both a `CleanupFilter`
  matched by `cleanupMatches`) with `renderFilterPanel` (`renderStatusChips`,
  `renderSiteChips`, `renderBatchSelect`, `renderAddedRange`), `initFilterPanel`,
  `filterIsSet` and `clearFilterPanel` — a change to one view's filters is a change to
  both. **Open all new**
  (`openAllUrls` in `shared/batches.ts`) opens the `new` postings the list shows — the
  Batch picked, or every batch — never the batch a queue is running (the queue opens
  those), worded as Clean up's Remove ("Open 5 new postings"), disabled when there are
  none; each in a tab of
  its own, without a queue (no slots) — but **closing one finishes its posting**, as a
  queue tab's close does (`openedTabs` in `chrome.storage.session`, beside `queueTabs`;
  `onTabClosed`; `settings.openedTabsFinish`, on, read only by `finishesOpenedTabs`).
  **Mark all done** marks every `new` posting the list shows `done` (`markDone` in
  `jobUrls.ts`) — the running batch's too: the queue skips a done posting. **Past ten
  either asks first** (`asksFirst`, `CONFIRM_ABOVE` in `batches.ts`; `#postings-confirm`,
  a `.confirm.calm` — accent, not the warning red, because nothing is removed — its
  count following the list while open; Cancel or Escape gives the focus back to the
  button); ten or fewer acts on the press. **Both have an Undo** (`#postings-result`,
  held like `#add-result`): Mark's sets each back with `unfinish`; Open's is
  `MSG.UNDO_OPEN` → `undoOpen` — it stops a run still staggering, **unmaps first** (Stop's
  pattern, so the close finishes nothing), closes the tabs still open, and `unfinish`es
  what a closed one finished. `OPEN_URLS` answers at once with the run's `since`, which
  the Undo names: `unfinish` reaches only a `done` logged at or after it. Words:
  `openNewText`, `markDoneText`, `postingsConfirmText`, `postingsResultText`,
  `postingsUndoneText` in labels.ts. **Removing
  postings is Clean up's alone** — there is no Remove stale or Clear all (December
  2026: Clean up does both, with a preview, a confirm and an Undo; and removing done
  postings loses what keeps a finished link from being added again as new) — see
  Stale, under Job-URL database. **A row carries
  no status tag** (the filters say it): its small line does — `postingLine`, "added
  yesterday · done today · earlier batch", in relative days as Clean up's rows are; its
  own status select and Remove trail it. **Clean up**
  (`#cleanup-section`, `shared/cleanup.ts` pure) removes a slice of the queue: Status
  (Any · New · Done · Stale, each counted against the other filters), **Link has**
  (any comma-separated term, anywhere in the decoded, folded URL — the top sites are
  chips that write themselves into the box), **Keep if** (any term spares — read after
  the domain only, path · query · `#`, so it judges the posting and never spares a whole
  site whose name holds the word), **Added**
  (two date boxes, either end open, with one-press chips — Today, Last 7 days… — that
  fill them, and the range in words under them, `addedRangeText`), and **Batch** (the
  queue's own batches, `batchSummaries` — `batchOf` per posting, so they sync with
  the log). Every filter combines (AND). The
  preview under the button is exactly what Remove takes — every match,
  `CLEANUP_PAGE` (100) at a time with Show more (Remove takes every ticked match,
  drawn or not; a filter change goes back to the first page). Each filter's name carries a `?` explaining exactly how it
  matches (`CLEANUP_HELP` in help.ts, typed by `CleanupFilterKey`); each filter is a
  `.field` (its name over its control) and its panel opens at the end of that field,
  under the control. A row unticked stays kept (`cleanupKept`) through filter
  changes, redraws and the Remove itself. **Remove asks first** (`#cleanup-confirm`,
  the count kept live while open, naming the other browser with sync on), then
  tombstones in one `mutateJobUrls` (`deleteUrls`) and shows "Removed n postings" with
  an Undo, held like `#add-result` (`holdableResult`). Filter state lives in module
  variables: `renderQueue` redraws the view on every storage change.
- **Counts** beside a label — the section switch's "Answers 25", "Won't fill 2",
  the filter chips' "All 9" — are the shared soft badge `.cf-count`
  (primitives.css): an inset pill with a hairline and tabular figures, turning to
  paper with accent figures inside a chosen control (`[aria-selected]`/
  `[aria-pressed]`). A new count uses it rather than plain text.
- **The sync badge** — a `.chip` in the Options top bar (every tab; a link to the
  Sync tab) and a line in the popup footer: "Synced · 2 min ago", "Syncing…",
  "Sync failed", "Not synced yet". `shared/syncBadge.ts` decides
  the state (`syncBadgeState`, pure) and `labels.SYNC_BADGE_TEXT` words it; shown
  only with sync on and an account connected. Its dot uses `.cf-dot.idle` (a grey
  dash) for the two neutral states.

Cross-context messaging goes through the typed `MSG` contract in
`src/shared/messages.ts` (payloads must be structured-clone friendly).

### UI layer
The look is **Soft / Warm** (warm paper neutrals, one clay accent, icon status
dots, gentle shadows) — see `design/` for the source of truth. It is a design
*system*, enforced in three files plus a guardrail test, not just a stylesheet:

`src/ui/tokens.css` + `src/ui/primitives.css` are the **only** place colours,
spacing, touch targets, buttons, rows, dots, sheets, chips, and the stat tile are
defined. Both files use a `:root, :host` selector list so one copy serves the
light-DOM pages (which `<link>` them) and the two shadow roots (which inline them
via `src/ui/shadowCss.ts`). Before this existed each surface had a private copy
and they contradicted each other — popup dark mode was literally the inverse of
options dark mode. Add a rule here, not in a surface's own file, if two surfaces
could ever want it.

Colour lives **only** in tokens.css. The primary button has one fill
(`--btn-primary`, a coral gradient in light / solid accent in dark), read by
`.btn-primary` and nowhere else. Status dots are `--on-status` masked to a
per-status SVG (`--icon-check/alert/x/dash`), so the coloured circle keeps a
distinct *shape* — status is never colour alone, and `.cf-dot.ok/.warn/.none`
stay the class names (E2E asserts `.cf-dot.none`). Both the dots and the stat
tiles are keyed on `.high/.low/.none` *and* `.ok/.warn/.none`, because the modal
renders from the `MatchConfidence` value and the options queue from the tone —
spell any new status in both lists or one surface silently loses its colour.

Surfaces layer the warm tones by **alternating**, which is what the reference
does: the page behind everything is `--canvas`, and from there each level flips
side — a recessed body (`--surface`), the paper objects standing on it (`--bg`,
plus a hairline `--border`), and an inset *within* one of those objects back to
`--surface` (`--surface-2` is a half step, for hovers on paper). Both surface
tones sit on the same side of `--bg` in either scheme.

The shadow sheets and the options page start that alternation at different
levels, and neither is wrong: the **review card** is a paper card
floating on someone else's page, so their rows and tiles are `--surface` insets;
the **options tab panel** is the recessed body (its active folder tab takes the
same tone, because tab and body are one sheet) and its sections, rows, stat tiles
and bare controls are paper objects on it. If a new element looks flat, it is
sitting on its own tone — count the levels rather than picking a colour.

A **secondary button is not an inset** — it is paper with a border that fills in
on hover, the reference's outlined button. Nor is a **per-row action ever the
primary fill**: Confirm shipped as a primary once and turned a sixteen-row report
into sixteen CTAs. The card has no primary at all now (`modal.test.ts` asserts
it): the one thing left after a fill is the user's own press on the site. Buttons
inside a popover are `.btn-ghost`: the popover already has a border, and one per
item makes it a stack of boxes.

The popup is itself a panel (`--bg`), not a page, so its progress card has
something to recess into. Labels *inside* a surface are sentence case: uppercase
plus letter-spacing is reserved for page furniture. Secondary actions are labelled
in **one or two words** ("Fill again", "Queue", "Options"), not sentences — as prose
they wrapped inside a 360px popup and left the row ragged.

`src/shared/labels.ts` is the wording counterpart to help.ts: `STATUS_TEXT` (tile
/ word / aria for each `MatchConfidence` — `none` is **"new"**, never
"unmatched": an unrecognised question is not a failure), `FLOW_TEXT`
(the five banner states), `ACTION_LABELS`, `pillText` and `pillQueueText`, typed `Record<>` so
a new status or action fails `npm run typecheck` until it is worded. Every surface
renders its status words and button verbs from here.

The `none` dot is a neutral grey **question mark** (`--icon-teach`, `--muted-2`),
not the red ✕ it was: a page of red crosses beside new questions read as a page
of failures.

A `<select>` draws the page's chevron, not Chrome's arrow (which ignores padding and
sat 4px from the border): `--select-chevron` in tokens.css is the one coloured copy
of `--icon-chevron` (a `background-image` cannot be masked), one per scheme in
`--muted`, at the `--space-5` inset every other chevron has — `designSystem.test.ts`
holds all three. A select's background is set with `background-color`, never the
shorthand, which would wipe the chevron.

`src/ui/palette.ts` is the **one** legitimate copy of the token colours, for the
two marks drawn on the *host* page (the field highlight in `fill.ts`, the name
chips beside it in `fieldTags.ts`) —
content-script light-DOM never sees tokens.css, so it cannot read a `var(--…)`.

`src/ui/designSystem.test.ts` is the guardrail that makes "zero inconsistencies,
now and in the future" mechanical: it fails the build if any CSS/TS outside the
token layer hardcodes a colour, if a `var(--…)` names a token nothing declares,
if a second primary fill appears, if a status is missing its colour/icon/word, or
if `palette.ts` drifts from the tokens it mirrors. It reads the sources off disk
because Vite hands vitest an *empty* string for a `.css?inline` import.

**A control drawn as a fixed square must pin `min-width`/`min-height` too**, and
that test enforces it (a rule is "a control" if it says `cursor: pointer`). The
light-DOM pages carry bare element rules — `options.css` styles every `button` as
a secondary button, `min-height: var(--tap)` included — and `min-height` beats
`height`. `.cf-help-btn` lost that fight silently: it asked for 28×28 and rendered
**28×44**, so every `?` on the options page was a tall rounded rectangle wherever
the disc paints. Nothing could see it — the shadow surfaces have no bare `button`
rule, and on a coarse pointer the button grows to 44×44 and comes out square
anyway, so the mobile-first pass was clean as well. `input[type=checkbox]` and the
simulator's handles already carried the same line.

Geometry is otherwise invisible to vitest — jsdom evaluates neither the cascade
nor layout — so the rest is measured in the E2E: the `?` is square on a *fine*
pointer, and the card's `.cf-close` is one tap tall.

Mobile is the priority target (Kiwi). `--tap: 44px` is the height of every
button on *every* pointer (the reskin matched `design/reference-updated/` and
dropped the old denser 32px desktop button — buttons are one comfortable size
everywhere now), and `@media (pointer: coarse)` extends that floor to the other
native controls; status is never colour alone (dots carry an icon shape); and the
review card becomes a full-width bottom sheet under 640px.

`design/reference-updated/design.html` is the current visual source of truth for
**values** (it supersedes `design/design-system.md`): rounder than the first cut
(`--radius-btn/-card/-xl` = 13/14/20), buttons and chips at weight 500, a
two-layer `--shadow-2`, a third text level `--muted-2`, and a dark palette whose
insets are *darker* than the paper (not lighter). The options Settings tab uses
folder tabs, `.switch` toggles and a **two-column** grid of setting rows; the popup's
queue block and the card's queue block carry the queue's state in words beside
`.cf-queue-dot` (see The queue knows its tabs).

`design/reference/states-gallery.html` is the source of truth for the **flows** the
mockup never drew — the modal's redirect/applied/blocked states, the pill, the
overflow menu and the help disclosure. Where the two
disagree, design.html wins on values (colour, radius, density, casing) and the
gallery wins on structure (which controls a state has, and how loud each one is).

### Options layout
The Options page follows one set of layout rules (December 2026: each view had
solved layout on its own — eight ways to pair a label with a control, buttons in five
places, 0 to 24px between the same two things). The primitives sit at the top of
`options.css`, between its "Layout: one edge, one rhythm" marks.

1. **One left edge.** Every label, control, hint and action row in a section starts
   on the section's content edge; labels sit **above** their controls. Two exceptions,
   both conventions: the **setting row** (title and caption left, its switch right on
   the title line) and the **list row** (the item left, its own controls trailing).
2. **One field** — `.field`: `.field-label` (13px/500, `--fg`) → the control →
   `.field-hint` (12px, `--muted`). A `label.field` when it wraps one control, a
   `div.field` with a `label.field-label[for]` (or a span) when it holds a group. A
   control's text is `--text-base`, never the label's size. Every control has a
   visible label, except a search box and a section's one control its heading names
   (both carry an `aria-label`). **A field is never a card**: cards are list items
   and setting rows.
3. **Fields side by side**: `.field-grid` (columns `auto-fill minmax(220px, 1fr)` —
   so grids line up under each other; `.wide` spans the row; `.pair` is two halves)
   or `.field-row` (wrapping; `.field.narrow` for a number, at a fixed width on the
   same edge).
4. **Actions come after what they act on, on the left**: `.actions`, primary first,
   then secondaries, then the status line or result with its Undo. On a phone the
   buttons fill the row between them (never wrapping their labels) and the status
   takes its own line. Inline buttons only in a **compound control** (`.compound`:
   one value and the button that completes it — a wording and Add, the redirect URI
   and Copy). A **list** has its filters, search and bulk actions *above* it,
   "add one" after it, per-item controls trailing. A **bar** (`.confirm`,
   `.sync-mismatch`) is its message with an action row under it. The **savebar** is
   `[Save …] Unsaved changes`.
5. **One rhythm**: `--gap-hint` 4 (control → hint, heading → its line), `--gap-label`
   6 (label → control), `--gap-item` 8 (list items, chips, buttons in a row),
   `--gap-field` 16 (field → field, header → body → actions), `--gap-group` 24 (before
   an h3 subgroup), all on the `--space-*` scale. A tab's sections and every `.stack`
   are flex columns at `--gap-field`, so spacing comes from the container, never from
   a child's margin; `[hidden]` is `display: none !important` and an empty status,
   list or Show more takes no gap. `options.css` spells no raw length in a margin,
   padding or gap — the layout simulator's scale drawing alone, fenced between
   `@raw-spacing-start`/`-end`.
6. **One button vocabulary**: one size and padding for every button; `.btn-primary`
   (at most one per view — never `.primary`), the secondary, outlined `.btn-danger`
   for removing many (and its confirm), `.btn-ghost`; a one-item Remove is quiet:
   `.btn-ghost.btn-danger`. A file input is the real control, visually hidden but
   focusable (`.file-input`), its `<label for>` drawn as the button (`.file-pick`).
7. **A section is**: the section switch (first section of a view), a header (h2,
   its `?`, at most one short line), the body, the action row, the status. What takes
   longer to say goes behind the `?`, in help.ts (the Review card's drag instructions
   are `SETTINGS_HELP.modalLayout`'s body, its line its `short`).

`designSystem.test.ts` holds the tokens, the raw-length ban, the retired classes
(`.row`, `.grid`, `.fld`…), no `style=` and no `.primary`, and that every control in
options.html is named. The E2E "Options: one left edge and one rhythm" measures every
tab and view at 1100 and 390px: each visible child of a section or `.stack` on the
content edge and 16px from the last (4 after a heading's line, 24 before a subgroup,
8 from a list's caption), and each `.field`'s words on its control's edge, 6px above
it.

### In-app help
`src/shared/help.ts` is the **only** place the extension explains itself: the
Settings `?` toggles and captions (`SETTINGS_HELP`, `Record<keyof Settings, …>` —
a new setting fails typecheck until it is explained), the Help tab
(`CONCEPT_HELP`, the sync guide `SYNC_SETUP_STEPS`/`SYNC_TROUBLESHOOTING`), the
Clean up filters (`CLEANUP_HELP`), and
the card's banner `?`. Copy written into a surface instead of the catalog is a
bug. `help.test.ts` also refuses any entry that promises to send ("press Apply").

`src/ui/help.ts` (`helpButton`/`helpPanel`/`richText`) builds the disclosure for
the shadow root and the light-DOM pages. **`richText` renders backticks and
nothing else** — a `**word**` ships as literal asterisks. Disclosure, never
`title=` tooltips — a hover tooltip does not exist on a phone. The `?` is a masked
icon (`--icon-help`) placed **on the last word of the text it explains**, never
pushed to an edge: every surface places it with `trailHelp`, which binds the
button and that word in a `nowrap` `.cf-help-tail`, drawn inline and centred on
the line (`vertical-align: middle`, negative block margins so the line box does
not grow). Never a flex row of text + `?` — a title that wrapped on a phone left the
`?` at the block's far edge, between two lines. The E2E measures every `?` on
every Options view at desktop and phone width. A settings row's title is rendered
from `SETTINGS_HELP` (the `<h5>`s in options.html are empty), and must stand on
its own; its `short` caption is a sentence of its own — capital, full stop
(`help.test.ts`) — never the title's second half. A settings row's caption is a line
of the *row* (so the control sits on the title line).

### Data model & storage
`src/shared/types.ts` is the source of truth. Everything persists in
`chrome.storage.local` via typed wrappers in `storage.ts`:

- `profile` — `values` (the 20 built-in text fields), `keywords` (extra wordings
  per built-in field), `customFields` (`CustomField`: `c_` id, label, kind
  `text`/`longText`/`yesNo`/`choices` — one choice per line, a tick-box group's
  answer — value, keywords). `normalizeProfile` reads any older
  shape (the old unused `custom` map is dropped).
- `lessons` — `Lesson[]`: signature, target (`{field}` or `{ignore: true}`),
  label, taughtOn, hits. Hits are counted, batched, by the content script.
- `jobUrls`, `settings`; the CV and cover letter in `cvStore.ts` (base64 —
  content scripts share the *page's* origin, so not extension IndexedDB). A stored
  doc carries `uploadedAt` (set by `setDoc`; it travels with the doc unit, so it
  syncs); `getDoc` falls back to the doc's `docStamps` time for a file stored
  before that field existed. Options shows "uploaded <day>" beside the file, with
  **Download** (an anchor download, under its own name) and **Preview** (a new tab
  on a blob URL). Preview is an allowlist (`shared/docPreview.ts` `previewType`:
  PDF, PNG/JPEG/GIF/WebP, plain text) and the blob takes *that* type, never the
  stored one — a blob made there has the extension's origin, so an HTML or SVG file
  must never open as a page. A Word file has Download only.
- `profileStamps`, `lessonStamps`, `settingsStamps`, `docStamps` — when each
  synced unit last changed (see Syncing). Written in the same `set` as the data,
  by `stampedSet`; every save of synced state goes through it.
- `dropRetiredKeys` (on update) removes what older builds left: `jobDetails`,
  `siteConfigs`, the `typedAnswers` counts, and the `RETIRED_SETTINGS` inside the
  settings (`exportOptions`, `openCardOnQueueTabs`, `modalFullscreen`,
  `addLinksInOnePress`, `fillEmptyDetails`, `rememberTypedAnswers`, …).

`FieldKey` is the built-in twenty-one plus the six derived phone parts (above) (`resume` = the CV file; `additionalInfo` is
the box most forms end on — Lever's `name="comments"`, "Additional information" —
a `LONG_TEXT_FIELDS` member, a text area in Options, matched in a text area or a
one-line box alike, but never on the singular "comment" (a blog's box); `phone` is
the **international** number and `phoneLocal` the local one — a box that only says
"Phone" takes `phone`, one that says local/national (or `autocomplete=tel-national`)
takes `phoneLocal`, by `FIELD_EXCLUDES`, and `phoneLocal` is last in `TEXT_FIELDS`
because that order is the tie-break); `FieldId` is a
`FieldKey` or a custom id. `shared/profileFields.ts` is the one catalog over both
(`fieldLabel`, `fieldValue`, `fieldChoices`, `keywordMatch`) so a custom field is
a field everywhere. The cover letter is both a text field and a file; the page
decides which by the control it offers.

`settings.modalLayout` (`shared/modalLayout.ts`) is where the card sits and how
big it is on desktop. **The drag-and-resize simulator in Options → Settings is the
only thing that writes it**; a drag on a page is a page-lifetime override
(`Controller.draggedLayout`). Desktop only — at or below `NARROW_WIDTH` (640px) the
card is a full-width bottom sheet and inline styles are cleared. Every read goes
through `clampLayout`.

### The sheet
`src/content/sheet.ts` (`abstract class Sheet<D extends SheetData>`) is the shell
behind the review card: `FillerModal` supplies only `buildCard`/`buildPill`/
`repaint`. Mount, `applyLayout`, drag, the
three resize grips, collapse-to-pill and `destroy` all live there once.

**A repaint must not lose the user's place.** `paint` replaces the whole
`.cf-card`, which is how these surfaces show any change at all — so without
`captureUserPlace`/`applyUserPlace` every edit also scrolled to the top, dropped
focus and wiped anything typed but not committed. Picking the 14th of sixteen
field rows put you back at the first one. Three rules, each with a test:

- **Identity is `data-k`, stamped by the subclass** on what a control *is*
  (`switch:on`), never on where it sits — position is exactly
  what a rebuild changes. A key that no longer resolves restores nothing and is
  not an error: the edit being rendered may have deleted that row.
- **Scroll is restored after `applyLayout()`**, never before. The card is sized
  there, and a `scrollTop` written to an element with no height yet clamps to 0.
- **Uncommitted text comes back for the focused control only.** These inputs
  commit on `change`, i.e. on blur. Writing a remembered value into an *unfocused*
  field would be the opposite bug — stale data beating a fresh render.
  (`selectionStart` throws on `type="number"`; the caret is a nicety and must not
  cost the value.)

`designSystem.test.ts` fails the build if any surface stylesheet sets a box
property on `.cf-card`, which would beat the 640px bottom-sheet rules.

The card's `×` **minimizes** to the pill — closing must never destroy the report.

**The pill is a floating button** (`settings.movablePill`, on; read only by
`pillPlacement` in `shared/pillPlace.ts`, pure): drag it anywhere and, let go, it
slides to the nearer **left or right** edge at the height it was dropped
(`placeFromDrop`), on a desktop and a phone alike. A press that moves less than
`PILL_DRAG_SLOP` is a press — nothing is captured on the way down, or the click
would land on the pill instead of on Undo or Next; past it the pill takes the
pointer and the click after the drop is swallowed (`suppressClickUntil`, a time, not
a `once` listener: a touch drag may fire no click). The spot is `settings.pillPlace`
— `{side, y}`, `y` the centre as a fraction of the window's height, so it holds
through any resize — written through `patchSettings` on every drop
(`Controller.placePill`), so every tab's pill moves; it is a `LOCAL_SETTINGS` key (a
phone and a laptop want different spots). `null` is the stylesheet's corner.
`data-side` anchors it (`.cf-pill[data-side]` in primitives.css outranks the phone's
centring), and `Sheet.placePill` writes its `top` from `innerHeight` on every paint
and resize. **While a drag is held, a paint skips the pill** (`pillHeld`) — a paint
replaces the element holding the pointer — and the drop repaints. The open card is
not moved by it: `modalLayout` is still the simulator's alone.
`nudgeLayout` moved from
`options.ts` into `shared/modalLayout.ts` so the card and the simulator — a scale
drawing of the same rectangle — cannot disagree about which way a handle goes.

The simulator's frame is the user's **screen**, not the options window:
`modelledViewport` takes `screen.avail*` and subtracts the browser chrome
*measured* from the options tab itself (`outerHeight - innerHeight` — tab strip,
address bar, and the bookmarks bar if one is open), so the frame has the aspect
ratio and the pixel count the modal will really get. Two paths cannot measure and
say so instead of guessing silently: an iframe (the dev harness) or an implausible
delta falls back to `NOMINAL_CHROME`, and a phone-sized result falls back to
`REFERENCE_VIEWPORT`, because clamping a desktop-only layout to a 390px screen
would destroy it.

That reading is taken **once per page load** (`sampleScreen`). Every "re-read once
the window settles" rule fails on the same fact — one resize produces several
repaints, so "settled" arrives before the window has stopped — and the result is a
frame that changes shape under the user's hand. Resizing the options window must
move nothing: the E2E `Options: resizing the window…` asserts the frame ratio, the
card's fraction of it, *and* the stored layout across four window sizes.

"Preview at full size" renders the real `FillerModal` over the options page, and
the two views are bound **both ways**: the frame drives the preview through
`FillerModal.place` (which re-places the card *without* rebuilding it — `render`
replaces the whole `.cf-card`, which mid-drag would throw away the element holding
the pointer capture), and the preview drives the frame through `onLayoutPreview`
(per pointermove, live) and `onLayoutChange` (on release, persists). Those two
callbacks are deliberately separate: `main.ts` writes storage in `onLayoutChange`,
so firing it per pointermove would be a storage write per frame. The preview's own
close button runs the options page's teardown, because a no-op `onClose` left the
× dead and the button lying.

Two rules that panel breaks easily. `paint()` clamps **for display only** and must
never assign back to the stored layout — `modal.ts` follows the same rule, and this
panel did not, so one short options window permanently shrank a card configured on
a big screen; only a real gesture (`commit`) may clamp. And the limit chips are
built once and only ever shown or hidden — they are rewritten on every
`pointermove`, and rebuilding six elements a frame is not free — but they **flow**
rather than holding six reserved cells: `.sim-limits` reserves exactly one chip's
height, which is all that was needed, because 0→1 is the only transition that can
shift the buttons below and six chips cannot reach a second line in an 820px
panel. Reserving all six bought a still block at the price of a permanently empty
two-row band on a panel that is usually showing no limits at all.
`layoutLimits`/`describeLimits`/`activeLimits` say which edges have
run out of room and why — screen edge (accent) vs minimum size (warn), in colour
*and* words — and `snapLayout` pulls a drag onto the edge or the 16px gutter,
without which "flush" is reachable only by luck.

### Queue sessions
`src/shared/queue.ts` (pure) — `nextToOpen` picks the batch's waiting URLs that fit
the free slots, and `batchProgress` summarizes the batch for the headers. The queue
is **derived** from the job-URL database (status `new`), never copied.

**A queue runs one batch** (`shared/batches.ts`, pure; December 2026 — the user works
through postings in rounds). A batch is the links added between one queue start
and the next, or into a batch picked in Add to; it is named by the day it began
(`batchName`, with the time when two began on one day). `batchSummaries` lists them,
newest first; `nextRunBatch` is what Start offers — the batch the last queue ran
while it has postings waiting, else the newest that has; `carryOnBatch` is the one
reader of `settings.queueCarriesOn` (off by default): when the batch drains, carry
on with the next instead of ending. **Add to** (`resolveAddTarget`/`batchForAdd`):
after a queue start the next add begins a new batch and Add to moves onto it, so the
adds after it join; a batch picked there sticks until the next start. A **finished** batch (nothing
waiting, `addableBatches`) takes no more: Add to leaves it out, and a stored choice on
one reads as New batch (`resolveAddTarget` — nothing written, so it reopens if a
posting is set back to New). Both choices
are synced units (`queue.runBatch`, `queue.addTarget` — `getQueueChoices`,
`setRunBatch`, `setAddTarget`).

`src/background/session.ts` drives it: at most `settings.sessionBatchSize` job
tabs exist at once, and *finishing one opens the next* — closing it (which marks
it done) or `SESSION_SKIP`. Opens are staggered (`STAGGER_MS`) and serialized
through a promise chain, because two events landing together would otherwise both
claim the same slot. State splits by lifetime: `{ active, batchSize, startedAt,
batch, opened, restoreFillingOff, endedAt }` in `chrome.storage.local`, the tab maps
(and `queueLingerTabs`) in `chrome.storage.session`. `startSession(size, batch)`
records `runBatch`, points Add to at a new batch, and resets `opened`; while one
runs it only resizes.

**A batch's state is shown, never stored** (`batchState`, pure: `running` — the
active session's batch — `started` "In progress", `fresh` "Not started", `finished`
— nothing waiting — and `stale`, finished and older than the stale line;
`BATCH_STATE_TEXT` words them). The Batch lists of Postings and Clean up
(`renderBatchSelect`) name them all, grouping the open — the running one first — and
the finished in `<optgroup>`s, the state in each option's words (`batchOptionText`).
There are no batch cards: the session panel and the queue blocks carry the running
batch's progress.

**Progress is the batch's, not the database's.** `batchProgress(list, inFlight,
batch)` counts the batch's own postings — waiting, open, done. A batch stopped at
9/60 and started again reads 9/60; yesterday's batch never inflates today's total.
Idle, the surfaces report the batch Start would run.

**The switch follows the queue** (`settings.queueTurnsOn`, on by default, read
only in `fillingForQueue`): a fresh `startSession` with `fillAutomatically` off
turns it on and records `restoreFillingOff`; `restoreFillingIfOver` turns it back
off once the session is inactive, its last queue tab has closed *and* every
employer form a Stop left open (`queueLingerTabs`) has closed too — the user may be
mid-application there, and `pause()` would strip its card and outlines. A resize
keeps the flag; a switch that was already on is never touched.

**The queue keeps to its tab group** (`settings.queueKeepsGroup`, on by default, read
only in `queueGroup`): `tabs.create` from the worker opens outside any group, so
`topUp` puts each tab into the one the queue is in — `queueGroup` in
`chrome.storage.session`, set by a Start pressed in a grouped tab (`sender.tab.groupId`)
and by `onTabGrouped` (`tabs.onUpdated`) when the user groups the queue's tabs. One
tab dragged out moves nothing while another is still in the group; the last one out
takes the queue along. A closing tab may be reported as leaving its group, so a tab
that no longer exists is ignored. Joining is never fatal — a refusal leaves the posting
open, ungrouped. A group goes with its last tab, and remaking one with its name and
colour needs the `tabGroups` permission, which we do not ask for.

A posting with a tab on it is still `new` — there is no `opened` status — so the
session record keeps **`opened`, every URL this session has opened**, and
`nextToOpen` skips them (`seen`). Without it a tab whose finish lost a race would
reopen at the next top-up. A fresh
`startSession` resets it (a resize keeps it). The session's own job-list writes
(`finishPostings`, Next) are serialized through `writeJobs`, because two tabs
closing together each read-modify-write the whole list. Likewise `topUp` adds each
tab it opens to the map **as it is now**, never to a copy taken before the stagger:
a tab closed meanwhile was written back as a dead slot. (The `test/setup.ts`
storage mock clones on get and set, as Chrome does — handing out the stored object
had hidden that race.) Never restore the old behaviour of opening every URL in one
loop — 60 links meant 60 tabs.

### Job-URL database
`src/shared/jobUrls.ts` (pure) — `addUrls` dedupes by URL (the unique key) and
returns `addedUrls` (what an Undo takes out); a **tombstoned** URL is not "already
there" — it is revived as a later `new` event, so a removed link can be added
again,
`applyStatus` records status transitions with timestamped history,
`deleteUrls` tombstones many in one pass, and `restoreUrls` is **every** removal's
Undo: each posting's own previous status, logged `RESTORE_GAP_MS` (1ms) after its
tombstone — exactly, so `lastAddedAt` knows a `new` that close behind a `deleted` for
an Undo, not a re-add, and the posting keeps its place and its batch (a hand cannot
re-add that fast; a posting whose last event is no longer that tombstone is left
alone), `markDone` moves many `new` postings to `done` in one pass, and `unfinish`
is the Undo of a bulk finish (Mark all done, or the tabs Open all new opened and the
user closed): a `new` logged `RESTORE_GAP_MS` after a `done` at or after `since`, which
`isRestore` also knows for an Undo (same place, same batch),
`jobUrlStats` aggregates for the dashboard. `urlImport.ts`
extracts/normalizes/dedupes URLs from a pasted text blob.

**A posting is `new` or `done`, nothing else.** The extension never submits, so
it cannot tell applied from skipped from looked-and-moved-on; `done` is the user's
own word — closing a queue tab (`finishOnClose`), Next →,
or the row's control in Options → Queue. **No timer or heuristic may assign it.**
Earlier builds' six statuses are mapped on read by `normalizeEntry`
(`LEGACY_STATUS`: `opened` → `new`; `redirected`/`applied`/`skipped`/`markedDone` →
`done`), in the status *and* every history event, and the two-step fields
(`openedAt`, `appliedAt`, `sourceUrl`, `redirectUrl`) are dropped. It stays
idempotent — the sync merge normalizes its own output again — which is why two
events the mapping made identical collapse but different consecutive ones stay.

`STATUS_RANK` (`new` 0, `done` 1, `deleted` 2) is the sync merge's deterministic
tie-break for two events in one millisecond, and `ALL_JOB_STATUSES` is derived
from it.

**A posting's batch** is on its add event: `{status: 'new', at, batch}`, the
`batch` written only when the add joins an existing batch (`addEvent`); `batchOf`
is `batch ?? at` of its latest `new` event that is not a removal's Undo — so an
older posting is a batch of its own, and setting a posting back to New keeps its
batch. `addUrls(list, urls, now, batch)` leaves a link already there in its batch.
Two copies of one event (same status and time) join by `joinEvent` — one with a
batch beats one without, the larger batch wins — in `normalizeEntry` and the sync
merge alike, so the merge stays commutative and an older build that drops the
field loses nothing once both are updated.

**Stale is a view of `done`, never a status** (`jobView`, `JOB_VIEW_LABELS`): a done
posting whose batch is older than the batch the latest queue ran (`queue.runBatch`,
on either browser). Nothing is written to a posting, so `done` stays the user's word
and no timer assigns anything; before any queue has run nothing is stale.
`staleBefore` is the one reader of `settings.markStalePostings` (off: no line).
When a posting was finished is
`finishedAt`: its latest move into `done`, passing over a `done` logged straight
after a `deleted` — that is an Undo of a removal, not a finish, so Clean up's
Undo brings stale postings back stale and a restored row does not read "done today".

### Syncing
Two browser profiles on different Google accounts, one state: **everything**,
except the card's `modalLayout` (a rectangle measured
against *one* screen — replicating it is the stranding `clampLayout` exists to
undo), the pill's spot (`pillPlace`, the same kind of thing), the `syncEnabled` and `syncAutomatically` switches, the on/off switch (`fillAutomatically` — a
pause on the browser in front of you), and the OAuth client and
tokens. Those are `LOCAL_SETTINGS` (`syncUnits.ts`) and `DEVICE_ONLY_TEXT`; every other
setting syncs, including one added later, unless it is named there.

**The Sync tab says what syncs** (a "What syncs" disclosure, folded by default: synced vs stays
on this browser), because all of it happens in the background. It is rendered
from the model — `SYNC_DOMAINS` worded by `SYNC_SCOPE_TEXT: Record<SyncDomain, …>`,
the synced settings by their `SETTINGS_HELP` titles, `LOCAL_SCOPE_TEXT:
Record<LocalSetting, …>` — so a new family of synced data fails typecheck until
it is worded, and `help.test.ts` asserts every setting is on exactly one side.

The wire format (`syncState.ts`, `SYNC_SCHEMA` 4) is `{ schema, jobUrls, state }`:

- **`jobUrls` is the storage format verbatim** — no mapping layer to drift. Its
  merge: **`history` is set-unioned and `status` is *derived* from it** (newest
  event wins; same-millisecond ties by `STATUS_RANK`). The obvious rule — "the
  stronger status wins" — is wrong: rank is monotonic, so a posting could never
  be set back to `new`. A correction is just a later event.
- **`state` is everything else as stamped units** (`syncUnits.ts`):
  `profile.values.<k>`, `profile.keywords.<k>`, `customField.<id>`,
  `lesson.<signatureKey>`, `settings.<k>`, `doc.resume`/`doc.coverLetter`, each
  `{ at, value }` (`null` = removed). The merge is a **last-writer-wins register
  per unit**: newest `at`; at the same instant a value beats a removal, then a
  stable content key (`canonical`, sorted-key JSON). Small units are what make it
  fair — two devices editing different fields both keep their edit. A lesson is
  keyed by its **signature**, not its id (one lesson per signature, so two devices
  teaching the same input converge), and keeps the **higher hit count** whichever
  side wins; the hit count is left out of the content key and of change
  detection, so a hit never outvotes a re-teach.

**Stamps are written when a change is saved, not when it is synced**:
`saveProfile`/`saveLessons`/`saveSettings`/`setDoc`/`clearDoc` diff the units
before and after (`diffStamps`) and date what changed. A unit with no stamp
predates the feature and travels at `at: 0` — and a setting still at its default
with no stamp is not sent at all, so on the first merge an untouched default
cannot outvote a value the other user chose. `applySnapshot` writes merged state
**raw**, adopting the far side's stamps — re-stamping would date every synced
value to now.

The whole merge is **commutative, associative and idempotent** —
`syncState.test.ts` asserts it directly. That is also what makes the
compare-and-swap retry safe: a lost race is repaired by merging again.

Things that follow, each with a test:

- **Deletion is a tombstone, never a splice**: a `'deleted'` log event for a
  posting (`deleteUrls` — Clean up's Remove), a `null` unit for everything else.
  A union can only grow, so a spliced entry returns on the next sync. Both kinds
  of tombstone are pruned after 90 days at the storage edge (`pruneTombstones`,
  `pruneUnits`), never in the merge, which must not depend on `now`.
- **Schema 3 replaced the opaque site-config carry.** A schema-2 build refuses a
  schema-3 file ("written by a newer version — update this device") instead of
  rebuilding it from the keys it knows and deleting the rest on the far side —
  which is also why the Drive file is still `jobs.json`: a new name would let
  not-yet-updated browsers keep syncing their job lists without a word. Schema 1
  and 2 files (an old backup, the remote file on first run) are read as a job
  list with no other state.
- **Schema 4 is schema 3's shape with learned answers in it.** A schema-3 build would
  read a learned answer's name ("Name") as a wording and fill it everywhere, so it is
  refused there ("update this device"); a schema-3 file is read here whole
  (`SAME_SHAPE`).
- **Forward compatibility is a one-shot decision.** `JobLogStatus` is
  deliberately open (`| (string & {})`), unknown entry fields survive by spreading
  both sides, and a unit this build cannot place is carried in the uploaded
  snapshot (`applySnapshot` returns the merged `state`, not one rebuilt from
  storage). `parseSnapshot` refuses an unknown `schema` outright: merging is
  all-or-nothing, so a stale peer can be *blocked* but must never corrupt.
- **Two different profile emails never merge** (`shared/syncIdentity.ts`
  `emailMismatch`, checked in `runSync` on every pass before anything is
  written), because connecting the wrong account would fold a stranger's profile
  into this one. A side with no email merges with anything (a fresh browser, a
  fresh file); case and spaces are ignored. Refused, the run writes nothing at
  either end and records `lastError` + `emailMismatch`; the Sync tab shows both
  emails with **Combine anyway** (`syncNow(true)`), the only way past it — an
  automatic sync never passes it. After that the newer email wins on both ends,
  so nothing more is remembered. This replaced a "Combine?" toast before the first
  merge (`awaitingConfirm`, now dropped on read): missed, it left sync waiting for
  ever with nothing saying why.
- **After a sync or import, the options page reloads** if anything besides the
  job list changed (`showArrived` compares values, not stamps), carrying its
  status line across in `sessionStorage` — a dozen sections read storage once at
  load. Not while a savebar is showing: it says to reload instead.

The **backup file** (Sync → Export/Import backup) is the same snapshot, and
importing it is the same merge — so it combines rather than restores, and a
removal made after the backup was taken wins over it.

`src/background/` — `googleAuth.ts` uses `launchWebAuthFlow` + PKCE, **not
`getAuthToken`**, and that is the feature: `getAuthToken` returns a token for
whatever account the *browser profile* is signed into, so two profiles would get
two separate Drives and nothing would ever sync. The chooser is how the same
account gets picked twice. `drive.ts` keeps one `jobs.json` in `appDataFolder`
(hidden, `drive.appdata` scope only) and **compare-and-swaps every write** —
without it two simultaneous syncs both read version N and the second erases the
first. `sync.ts` serializes runs through a promise chain, like `session.ts`.

The UI is its own **tab**, not a section under Settings: it has a connected
account to report, and below the layout simulator it sat a screen and a half past
anything anyone was looking for. Triggers are the **Sync now** button,
`chrome.runtime.onStartup`, and — with `settings.syncAutomatically` (on by
default) — a local change and opening Options. All are events that wake the
worker; there is still no timer and no `alarms` permission.

**Auto-sync** (`background/autoSync.ts`): a top-level `chrome.storage.onChanged`
listener reacts only to `jobUrls` and the four stamp keys (stamps change only when
a synced unit changes — never for a local setting, a hit count, `syncStatus` or
`syncAuth`) and debounces `AUTO_SYNC_DELAY_MS` (5s, a plain `setTimeout`: storage
events keep the worker alive). The run goes through **`syncIfReady(reason)`**, the
one gate for every sync nobody pressed and the one reader of `syncAutomatically`:
sync on, client + account present, **never `combineAnyway`** (an automatic sync
never merges past an email mismatch), `open` throttled to once a minute
(`MSG.SYNC_AUTO`, sent by Options at boot), `startup` regardless of the setting.

Three things keep it from feeding itself, each with a test:

- **`localDigest`** — `snapshotDigest(buildSnapshot())` (cyrb53 over `canonical`)
  stored in `syncStatus` right after `applySnapshot`, *before* the upload, so a
  change made during the upload is not folded in. A `change` run whose digest
  still matches has nothing to send: the event that woke it was the sync's own
  write. This holds whatever Chromium does with a write of an unchanged value.
- **No-op runs do not upload**: when the merged snapshot equals the remote file's
  raw text (canonically), Drive is left alone — the raw text, so an older schema
  on Drive is still rewritten.
- A burst coalesces: a timer firing while a run is in flight sets `again` and
  reschedules once it ends.

`syncStatus` also carries `runningSince` (the badge's "Syncing…", stale after 2
min) and **`arrivedAt`** — set when a run changed anything here besides the job
list (`deviceFingerprint`, values only, before vs after apply). An open Options
page watches it and goes through the same `reflectArrival` path as Sync now
(reload, or "save your edits, then reload" with a savebar open), because a dozen
sections read storage once and saving a stale form would re-stamp the old values
over what arrived. A Sync now pressed on the page suppresses that for its own
run (`syncingHere`).

**The OAuth client is the user's, entered in Options → Sync**, not a build-time
constant — a Google Cloud project is per-person, and as two constants an
installed build could only ever tell its user to go and edit a source file they
may not have. `syncConfig.ts` holds it in `chrome.storage.local` under
`syncClient` (this device only; never in the snapshot), and the steps for creating
one are in `CONCEPT_HELP.syncClient`, behind the section's `?`, because it is a
thing the extension explains to the person doing it. Three rules there:

- **`googleAuth` reads the client on every call**, never at load — the worker
  outlives the options page, and a client pasted a minute ago has to be the one
  the next Connect uses.
- **Changing the client id drops the tokens** (`setSyncClient` → `disconnect`).
  A refresh token belongs to the client that issued it, so keeping it leaves the
  account line naming an account no token can be got for — connected, and
  failing at every sync.
- **The redirect URI is shown and copyable in the panel**, because it is derived
  from *this* browser's extension ID and so cannot be printed in the help text.
  Each browser's has to be added to the client; a manifest `key` pins the ID to
  one string instead, but adding both URIs works without it.

Until a client is entered, Connect is disabled and says so, and the backup file
still moves everything by hand.

**With "Sync this browser" off, the Google controls are not shown** — the account
line, Connect / Sync now / Disconnect and the OAuth client form (`.sync-when-on`).
None of it can run then. "What syncs" and the backup file stay: one says what
turning it on would do, the other works without it.

**The how lives in one place: Help → "Setting up sync"**, the Help tab's last
section, rendered from `SYNC_SETUP_STEPS` and `SYNC_TROUBLESHOOTING` (`help.ts`).
It is written for someone who has never opened Google Cloud — every step that
happens on a Google page links to that page, the "Create the client" step draws
this browser's live redirect URI with its own Copy, and the errors are titled in
Google's own words ("Access blocked: This app's request is invalid" is a redirect
URI missing from, or pasted into the wrong box of, the client). The Sync tab
deep-links there rather than carrying a copy, and `CONCEPT_HELP.syncClient` says
*why* and points at it — the numbered steps used to be one paragraph inside it, and
`help.test.ts` keeps them out.

## Non-obvious constraints (do not regress)

- **Never submit.** Nothing in the extension presses a site's submit button, and
  nothing may. Filling is the whole job; the user submits on the site.
- **No per-site configs.** Everything the extension learns is global and keyed on
  the input (`InputSignature`), never on the site — the exceptions are an input with
  no words and no usable name, and an override lesson with nothing beyond its
  question (`narrowSignature`), each pinned to its `host` because a global lesson
  there would match boxes everywhere that it was never about.
- **Signatures match exactly and fail closed.** A lesson applies only when every
  stored part is equal; one that matches two inputs on a page fills neither.
  Never add fuzzy matching — a wrong value in an employer's form is worse than a
  blank one.
- **Never write over an answer.** The engine fills only empty inputs, and never
  again one the user typed in (detected by `isTrusted`). Nothing writes over a
  value — learning least of all: the box holds the answer it learned from. The
  field chip writes only into an empty box or over our own untouched fill.
- **A saved profile value is never overwritten from a page** — a built-in that
  holds a value, or a field the user made. Typing over one gives that *question* its
  own answer. A page may write only a first answer into an *empty* detail, a new
  learned answer, or a learned answer's new value — always named on the pill with an
  Undo. Do not bring back corrections of a saved value.
- **Learn on a committed answer, never on a plain blur.** Our own fills focus and
  blur every box with *trusted* focus events; `change` is the signal (see
  Learning). One rule: the same question gets what the user left in it — a tick box
  only for its own exact question (never linked), a group as its ticked labels, long
  text but never an edit of our saved cover letter, and nothing on a page where
  nothing was recognised. Events heard inside our own write (`ownWrite`) are never
  the user's, trusted or not. A learned
  answer's name is never a wording.
- **A document goes into an upload at most once per page.** A site re-drawing its
  upload box is not a new question; filling each re-draw sent the CV over and over
  and undid the site's Remove. Only "Reset this page" or the field chip passes it.
  The attach counts from the moment the file is handed over (`onHanded`), never from
  what the box holds after the site's handler — widgets empty it. A document the page
  already shows by name is attached nowhere on it (`skipFilesOnForm`).
- **The field chip appears only when the user moves into a box** — a press on it
  or its label, or Tab — never on a trusted `focus()` from the site or our fill,
  and only on a form (something recognised in the frame). It is the one control on
  the page; never a ring of buttons over every input.
- **Only the top frame draws.** Every frame fills and learns; a subframe reports
  upward (`MSG.FRAME_REPORT`) and never answers the popup.
- **Leave other forms alone.** Password-bearing forms, search, card fields,
  one-time codes and our own UI are never candidates (`collectCandidates`). The
  engine runs on every site; this is what makes that acceptable.
- **Unrecognised inputs are not marked on the page**; recognised ones carry an
  outline and their name chip. A ring round every unknown box on every site is
  the extension talking over the web.
- **The report holds still.** Rows are ordered once and later arrivals are
  appended; statuses change in place, rows never move.
- **Two statuses: `new` and `done`.** Do not add more without asking; `done` is
  only ever the user's word. Stale is a *view* of done (`jobView`), never stored. On a posting already done the card and its pill retire Next
  (`aria-disabled`, never the `disabled` property, so the press can still explain
  itself) and `nextPosting` refuses.
- **Closing a queue tab only ever moves `new` → `done`** (`finishOnClose`) — and so
  does closing a tab Postings → Open all new opened (`openedTabsFinish`). A
  child tab finishes nothing. **An Undo that closes tabs unmaps them first**
  (`undoOpen`), like Stop, so its close finishes nothing. **Stop finishes nothing**: it unmaps the queue's tabs
  before closing them, and their postings stay `new`.
- **Everything syncs except `LOCAL_SETTINGS` and the OAuth client/tokens**, and
  every synced thing is listed in the Sync tab's "What syncs", rendered from the
  model. A new kind of synced data needs a `SyncDomain` and its wording.
- **Every save of synced state is stamped** (`stampedSet`). A write to
  `profile`/`lessons`/`settings`/`cv`/`coverLetterFile` that bypasses the
  wrappers is undated, and an undated change loses to the other device.
- **Content scripts share the PAGE's origin**, not the extension's — so the CV
  is stored in `chrome.storage.local` (base64, needs `unlimitedStorage`), NOT
  extension IndexedDB. See `cvStore.ts`.
- **Never make the sync merge depend on `now`, or on which argument came first.**
  Both break the properties two-way sync rests on. Pruning belongs at the storage
  edge, tie-breaks must be symmetric.
- **Only a refusal from Google throws the refresh token away.** `accessToken()`
  disconnects on `SyncAuthRevokedError` — `invalid_grant`/`invalid_client`, i.e.
  a grant that will never work again — and on nothing else. An unconditional
  `catch` there is the same bug twice over: `postToken` also throws when the
  machine is offline or a proxy answers with an HTML 502 (which is why it reads
  the body as *text* and parses defensively, rather than `res.json()` on the way
  past), and `syncOnStartup` runs on `chrome.runtime.onStartup` — precisely when
  a resuming laptop has no network. Disconnecting there costs a full trip
  through the consent screen to repair nothing.
- **Upload what `applySnapshot` stored, not what `mergeSnapshots` returned.** It
  returns the pruned snapshot for exactly this reason: writing the unpruned merge
  back meant the remote `jobs.json` never shed a tombstone and grew for the life
  of the account. Both ends hold the same answer when a sync returns.
- **The file's write token is `version`, and there is no other.** Drive v3
  dropped resource etags; an `If-Match` built from the *list* response describes
  the query, not the file, and honouring it would 412 every write on a single
  device. `If-Match: '*'` ("as long as it still exists") is all that header may
  ever say here. Relatedly, `authed()` retries once on 401 with a forced
  refresh: expiry is judged on this machine's clock alone, so Drive is the only
  thing that knows a token has really died.
- **Only ever hand `http(s)` to the browser.** `shared/appLink.ts` is an
  **allowlist** and `navigableUrl` is the one place `settings.keepInBrowser` is
  read; `session.ts`'s two opens go through it. Never re-widen it to a blocklist:
  an `intent://` or `linkedin://` link is a valid URL with a host, and on Android
  `chrome.tabs.create` would launch the app — a dead end where nothing can be
  filled. An `intent://` link is rewritten to its `browser_fallback_url`,
  re-checked through `webOnly`.
- **Closing the review modal must never destroy it.** `onClose` minimizes to the
  pill (`FillerModal.minimize`); destroying it left "Reset & Re-run" as the only
  way back, which wipes every field just filled.
- **Every mark the extension draws on the host page carries an `OWN_SELECTOR`
  attribute and contains no form control the engine could fill** — the field menu's
  one `type="search"` box, in a shadow root and no form, is the only control of any
  kind. `fieldTags.ts`'s chips, the card and the field chip are in the page's DOM;
  without `TAG_ATTR`/`MODAL_HOST_ID`/`BIND_HOST_ID` in
  `extensionUi.ts` they would be — if one ever wrapped an `<input>` — a candidate
  for the engine to fill. `pointer-events: none` is the
  belt, not the braces.
- **A label-less `highlight` re-colours an existing chip; it must never remove one.**
  `confirmField` re-colours a field's outline after a Confirm and passes no label,
  because nothing has been renamed. Removing the chip there unnames the one field the
  user has just acted on; leaving the stripe alone leaves a yellow chip on a green
  mark. `retintTag` is the whole of it.
- Field matching normalizes attributes with diacritics stripped, so "Résumé"
  matches "resume" (`normalizeAttr` in `src/shared/fieldKeys.ts`).
- **Playwright must use `channel: 'chromium'`** — the headless shell can't load
  extensions. `worker.url()` is a method, not a property.

## Testing conventions

TDD: for pure/testable logic (question text, signatures, lessons, matchers,
selector generators, heuristics, storage codecs) write the failing Vitest test
first, then implement. Vitest runs under jsdom with a small `chrome.*` mock in
`test/setup.ts`; `*.test.ts` files sit next to the code they cover. jsdom has no
layout, so `collectCandidates` takes an injectable `visible` (tests pass
`isDisplayed`), and no way to forge `isTrusted`, so the engine takes an injectable
`isUserEvent`.

**`test/fixtures/scenarios.mjs` is the scenario catalog** and the single source of
URLs: the fixture server prints it, generates its index page at
`http://localhost:5199/` from it, and `e2e/extension.spec.ts` calls `urlFor(id)`.
Adding a flow means adding a scenario here, a fixture page, and an E2E spec. No
fixture has a config — there are none.

The server listens on **two ports** so there are three origins — `localhost:5199`
(board), `127.0.0.1:5199` (employer), `127.0.0.1:5200`. A different port is a
different site to the extension, which is what proves a lesson learned on one site
fills on another (`questions.html` served from both). `/queue-seed.txt` serves the
URL list the session E2E uses.

Off the queue the card starts **folded to its pill**, so an E2E that reads the
card opens it the way a user does (`openCard`). New rows are listed *first* —
locate a row by its question, never by position. A test that learns types the way
a user does (`answer`: `fill`, then Tab — CDP's events are trusted, and the blur
fires the `change` learning listens for). A switch is pressed on its track, as a
user presses it: the knob sits over the invisible checkbox.

**Wait for `document.body.dataset.ready` before writing storage under an options
page.** `main()` ends by setting it; `load` fires long before, while the boot is
still awaiting its reads. `onExtensionPage` waits for it.
