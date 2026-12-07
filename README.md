# Tabbypad Markdown

A dead simple notepad for **multiple Markdown notes**, built entirely in the
browser. Every note is stored locally, rendered as Markdown while you type, and
exportable as `.md` files.

**[Open the app](https://brianmoney.github.io/tabbypad-markdown/)**

![The note grid](docs/grid.png)

![The split Markdown editor](docs/editor.png)

This is a fork of [Tabbypad](https://notepad.js.org/tabbypad/), which is part of
[notepad.js.org](https://notepad.js.org/) by Amit Merchant. See
[What this fork changes](#what-this-fork-changes) for the differences.

## Features

- **Rendered by default** — opening a note shows it as rendered Markdown, not
  raw syntax. The pencil button in the header switches to the split editor, and
  the icon flips back to the rendered view once you are done.
- **Live Markdown preview** — the split editor has the Markdown source on the
  left and rendered output on the right. On narrow screens the preview
  stacks below the editor, and the split-panes button hides it when you want
  full width.
- **Markdown cards** — the grid shows rendered notes rather than raw syntax.
  Drag a card to place it wherever you like: the arrangement sticks, and the
  sort button cycles Newest → Oldest → My order so you can always switch back.
- **One switch for both formats** — the *Markdown* pill in the navbar toggles
  rendering for the whole app; with it off, Tabbypad Markdown behaves like a
  plain-text notepad. The preference is remembered.
- **`.md` everywhere** — single-note downloads and the ZIP bundle use `.md`
  when Markdown mode is on, `.txt` when it is off.
- **Move notes between devices** — download every note as a ZIP bundle, carry
  the file to another device however you like (email, USB stick, cloud drive),
  and use the import button there. Import never overwrites what a device
  already has, and card colours travel along in a small manifest.
- **Search and sort** across notes by newest, oldest, or your own dragged
  order.
- **Resizable note window** — drag the bottom-right corner of a note to the
  size you like; double-click the corner to reset. The size is remembered.
- **Colour-coded notes, fullscreen writing, light and dark themes.** On phones
  every note opens already maximized; the corner button toggles back to the
  windowed card, and on desktop the corner button maximizes the note window.
- **Offline and installable** — a service worker precaches the app; the web
  manifest adds it to your home screen or dock.
- **Local only** — notes live in IndexedDB on your device. No accounts, no
  servers, no analytics, no third-party requests.

![Dark theme](docs/editor-dark.png)

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| <kbd>Alt</kbd>+<kbd>N</kbd> | New note |
| <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>S</kbd> | Save the open note |
| <kbd>Esc</kbd> | Close the note (or clear the search box) |

## Run it locally

There is no build step: the app is plain HTML, CSS and ES modules, and every
dependency is vendored in `js/vendor/`.

```bash
npm run serve          # http://127.0.0.1:8080
PORT=3000 npm run serve
```

Any static file server works (`python -m http.server`, `npx serve`, etc.). A
server is required rather than opening `index.html` directly, because browsers
block ES module imports from `file://` URLs.

## Tests

```bash
npm test               # node --test tests/
```

Node 20+ is required (no dependencies to install). The suite covers two areas:

- `tests/render.test.mjs` — Markdown rendering against the real vendored
  parser: headings, lists, tables, fenced code, external-link hardening, raw
  HTML and `javascript:` neutralisation, renderer failure fallbacks, excerpt
  truncation (surrogate pairs, CJK text, unclosed code fences), export names
  and the preference helpers.
- `tests/site.test.mjs` — static integrity: every asset referenced by
  `index.html` exists, no remote scripts or analytics, the manifest and service
  worker reference real files, `app.js` imports resolve, `render.mjs` exports
  what the app imports, every `getElementById` target exists in the HTML, and
  vendored licenses are documented.

## Project layout

```
index.html              app shell and note modal
manifest.json           PWA metadata
sw.js                   offline cache (network-first with cache fallback)
css/style.css           upstream Tabbypad styles
css/markdown.css        Markdown mode, view/split editor and rendered typography
js/app.js               application logic (ES module)
js/render.mjs           pure rendering/export helpers (no DOM, unit tested)
js/vendor/              markdown-it, jQuery, Popper, Bootstrap, JSZip, auto-animate
scripts/serve.mjs       zero-dependency dev server
tests/                  Node test suite
docs/                   screenshots and the optional Pages workflow
```

## How it works

- Notes are objects `{ id, content, created_at, color }` in the IndexedDB store
  `NotesDB` → `notes`. Existing upstream notes load unchanged; only the
  presentation changes when Markdown mode is on.
- Rendering uses [markdown-it](https://github.com/markdown-it/markdown-it) with
  `html: false`, so raw HTML in a note is escaped instead of executed, and
  `linkify` + `breaks` on for chat-style writing. External links get
  `rel="noopener noreferrer"`.
- Cards render at most 900 characters (`CARD_EXCERPT_CHARS`) and the modal
  preview at most 20,000 (`PREVIEW_EXCERPT_CHARS`); truncation closes an
  unclosed code fence so the excerpt still renders.
- The preview re-renders 120 ms after you stop typing.
- The dragged card order (`tabbypadNoteOrder`), sort choice
  (`tabbypadSortOrder`) and note-window size (`tabbypadNoteSize`) live in
  `localStorage`; the notes themselves stay in IndexedDB.
- The ZIP bundle carries a `notes.json` manifest beside the note files with
  each note's id and colour. Importing skips notes whose id already exists on
  the device, so re-importing the same bundle is always safe.
- ChatGPT/Deep Research exports embed invisible web-search citation markers
  (`citeturn…search…` wrapped in private-use characters). The app hides them
  when displaying; the stored note keeps its original text.

## What this fork changes

Relative to [Tabbypad in `amitmerchant1990/notepad`](https://github.com/amitmerchant1990/notepad/tree/master/tabbypad):

- Extracted the `tabbypad/` directory into a standalone repository with its own
  history, `README`, PWA manifest, service worker and GitHub Pages workflow.
- Added Markdown rendering, the split live-preview editor, the Markdown toggle
  and `.md` exports.
- Added ZIP-bundle import (with a colour manifest) so notes can be moved or
  restored on another device without any server.
- Removed the Google Analytics tag and the "buy me a coffee" pop-ups; the About
  dialog credits the original project instead.
- Pointed branding at this fork so it does not impersonate notepad.js.org.

## Privacy notes

Notes never leave the browser. Two things to keep in mind:

- Markdown images (`![alt](https://…)`) and autolinked URLs are fetched by the
  browser when rendered, which reveals your IP to that host — same as visiting
  the link. There is no other network traffic.
- Clearing site data or uninstalling the PWA deletes your notes. Download the
  ZIP bundle if you want a backup.

## Deploying

Pages publishes the repository root from `main` (Settings → Pages → *Deploy
from a branch*), so every push to `main` goes live at
<https://brianmoney.github.io/tabbypad-markdown/>. The app itself is only
`index.html`, `manifest.json`, `sw.js`, `css/`, `img/` and `js/`; every path is
relative, so the same files work on any static host, including a subdirectory.

A GitHub Actions workflow that runs the tests and publishes just those files is
kept in [`docs/pages-workflow.yml`](docs/pages-workflow.yml). To switch to it,
copy the file to `.github/workflows/pages.yml`, push it with a token that has
the `workflow` scope, then set Pages → *Build and deployment* → Source to
"GitHub Actions".

## Credits and license

- Original app: **Tabbypad** by [Amit Merchant](https://www.amitmerchant.com/),
  MIT licensed — <https://notepad.js.org/tabbypad/>
- Markdown parsing: [markdown-it](https://github.com/markdown-it/markdown-it)
- Other vendored libraries and their licenses: see
  [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)

Tabbypad Markdown is released under the MIT License; see [LICENSE.txt](LICENSE.txt).
