import { defineManifest } from '@crxjs/vite-plugin';

export default defineManifest({
  manifest_version: 3,
  name: 'Chromium Filler',
  version: '0.5.4',
  description: 'Fills job application forms on any site as they appear, learns from the answers you type, and never submits for you.',
  // `identity` is for syncing through a Google Drive app folder (see
  // src/shared/syncConfig.ts). Deliberately no `alarms`: sync runs on Sync now, at
  // browser startup, and (with "Sync automatically") a few seconds after a change
  // and when Options opens — all events that wake the worker, never a timer. No `scripting`
  // or `activeTab` either: the content script is declared below, and the popup
  // reaches the page with `tabs.sendMessage`, which the host permission covers.
  // No `tabs` either (the Web Store rejected 0.5.0 for it, unused): it only exposes
  // a tab's url/title/favIconUrl, and nothing here reads them. `tabs.create`, `get`,
  // `query`, `remove`, `sendMessage`, `onCreated` (with `openerTabId`) and
  // `onRemoved` all work without it. Read a tab's URL and it has to come back.
  // Nor `tabGroups`: the queue keeps to its tab group with `tabs.group`, `tab.groupId`
  // and `tabs.query({ groupId })`, which need nothing. Only a group's name and colour do.
  permissions: ['storage', 'unlimitedStorage', 'identity'],
  // Already broad enough for googleapis.com; nothing was added for sync.
  host_permissions: ['<all_urls>'],
  // A `key` pins the extension ID. Unpacked, the ID is derived from the install
  // path, so without one the same extension on two machines is two different
  // applications to Google, with a redirect URI each. Optional: Options → Sync
  // shows this browser's URI to copy, and adding both to the same OAuth client
  // works as well. Paste the "key" field from a packed .crx, or from
  // `chrome://extensions` → Pack extension, to avoid that.
  // key: '<base64 public key>',
  // The three review statuses — filled / to check / unmatched — as the report's own
  // bars, on the warm-ink tile. Sources and the reasoning are in `design/icon/`.
  // Chrome does not swap the action icon per toolbar theme, so one tile has to
  // survive both: the bars carry the DARK-block `--ok`/`--warn`/`--err`, because
  // the surface they sit on is dark.
  //
  // These four PNGs are GENERATED. `design/icon/icon.svg` is the only file to edit;
  // `npm run icons` re-derives every size from it (scripts/generate-icons.mjs, which
  // documents the rounding rules). Chrome will not take an SVG here, which is the
  // only reason bitmaps exist at all. Do not hand-edit a PNG — the next run of the
  // script silently overwrites it.
  //
  // Below 64px the script re-derives the geometry on that size's own pixel grid
  // rather than scaling: a scaled edge lands on a fractional pixel and renders as a
  // grey smear, which at 16 is a fifth of the icon. There were hand-drawn per-size
  // SVGs for a while and they are gone on purpose — three copies of one design is
  // three things to remember to redraw together, and the first eyeballed 16 came
  // out wider and stretched and read as a different icon beside the others.
  //
  // Worth knowing before optimising the 16: at 2x device pixel ratio Chrome draws
  // the toolbar button from icon-32.png, so on any HiDPI screen the 16 is only ever
  // seen on the extensions page.
  icons: {
    16: 'icons/icon-16.png',
    32: 'icons/icon-32.png',
    48: 'icons/icon-48.png',
    128: 'icons/icon-128.png',
  },
  action: {
    default_popup: 'src/popup/popup.html',
    default_title: 'Chromium Filler',
    // Same four files as `icons`. Both keys are needed: `icons` is the extensions
    // page, the store listing and the puzzle-piece menu; `default_icon` is the
    // toolbar button. Omit this one and the toolbar falls back to a grey initial.
    default_icon: {
      16: 'icons/icon-16.png',
      32: 'icons/icon-32.png',
      48: 'icons/icon-48.png',
      128: 'icons/icon-128.png',
    },
  },
  options_page: 'src/options/options.html',
  background: {
    service_worker: 'src/background/service_worker.ts',
    type: 'module',
  },
  // Every frame, not only the top one: Greenhouse, Lever, iCIMS and others embed the
  // application form in an iframe on the company's careers page, and a script in
  // the top frame cannot see into it. A subframe fills and learns where it is and
  // reports its rows to the top frame's card (`MSG.FRAME_REPORT`); it never draws.
  content_scripts: [
    {
      matches: ['<all_urls>'],
      js: ['src/content/main.ts'],
      run_at: 'document_idle',
      all_frames: true,
      match_about_blank: true,
    },
  ],
});
