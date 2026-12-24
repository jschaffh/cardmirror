<p align="center">
  <img src="./logo.png" alt="The CardMirror Live logo: an orange folder with a lightning bolt" width="240" />
</p>

<h1 align="center">CardMirror Live</h1>

CardMirror Live is a text editor for high school and college policy
debate evidence. It is an unofficial fork of
**[CardMirror](https://github.com/ant981228/cardmirror)** by Anthony
Trufanov, with tools for keeping other debate apps in step with your
speech doc while you work, and some extras of its own.

Like CardMirror, it replaces the editor side of
**[Verbatim](https://github.com/ashtarcommunications/verbatim)**, the
Microsoft Word add-in most US debate teams use: the same pockets, hats,
blocks and tags, the same F-key shortcuts, the same send-to-speech
workflow and the same Word-compatible `.docx` files, without Word. It
stays fast on the multi-megabyte files debaters work in.

This project is not run or endorsed by CardMirror's author, so please
don't report problems with CardMirror Live to the original project.

## What this version adds

- **Live connection for companion apps.** An app you allow, such as a
  flowing app, can follow your speech doc as it changes and make edits in
  it, each as a single undo step. It is sent headings, tags and cites,
  never card text. Details for app authors:
  [`reference-docs/live-bridge.md`](./reference-docs/live-bridge.md).
- **File search for those apps, if you turn it on.** An allowed app can
  list your search folders and put a block from a file into your speech
  doc. Off until you switch it on in Settings → Plugins.
- **Animated themes.** RGB, aurora, comet and other slow light effects on
  the toolbars, with one-click looks and a speed slider (Settings →
  Appearance → Theme effect). Off by default, and never behind your
  document.
- **Smoother window resizing** on very long documents.
- **Its own name and icon**, so you can keep it next to the normal
  CardMirror.

Everything else comes from CardMirror 1.21.1.

## Before you install

- **Keep backups.** This is an early release of a fork. Keep a copy of
  anything critical in a second format.
- **It shares settings with the normal CardMirror.** If you have both,
  they use the same settings and app data folder.
- **It doesn't update itself.** New versions appear on the
  [Releases page](https://github.com/jschaffh/cardmirror-live/releases).
- **It isn't signed with an Apple developer certificate**, so macOS warns
  you the first time you open it.

## Install

### macOS

1. Download the `.dmg` from the
   [Releases page](https://github.com/jschaffh/cardmirror-live/releases). One
   download runs on both Apple silicon and Intel Macs.
2. Open it and drag **CardMirror Live** to your Applications folder.
3. **First launch only.** Open the app once and dismiss the warning, then
   go to **System Settings → Privacy & Security**, scroll down to the
   message about CardMirror Live and click **Open Anyway**.

   If macOS says the app is damaged, open Terminal and run:
   ```sh
   xattr -dr com.apple.quarantine "/Applications/CardMirror Live.app"
   ```

### Windows and Linux

There are no ready-made downloads of CardMirror Live for Windows or Linux
yet, and it hasn't been tested there. You can
[build it from source](#run-from-source), or use the
[original CardMirror](https://github.com/ant981228/cardmirror/releases),
which supports both and also has a [web version](https://cardmirror.app/).

## Guides

[`MANUAL.md`](./MANUAL.md) is the full user manual, and
[`CHANGELOG.md`](./CHANGELOG.md) lists what changed in each version.
[`PRIVACY.md`](./PRIVACY.md) and [`TERMS.md`](./TERMS.md) are the original
project's. [`ARCHITECTURE.md`](./ARCHITECTURE.md) and
[`PROJECT.md`](./PROJECT.md) explain how it is built. A
[video walkthrough](https://www.youtube.com/playlist?list=PLXM5iwKNQkSs)
of the original covers the basics.

Card sharing and co-editing go through the original project's relay
server. If sharing seems broken, check
[its status page](https://cardmirror.betteruptime.com/) first. Everything
else works offline.

## Support the original author

CardMirror is built and maintained by one person, and nearly everything
here is their work. If this is useful to you, support them:

- **Subscribe at [Debate Decoded](https://debate-decoded.ghost.io/)**, the
  best way to keep CardMirror going.
- **[Tip once on Ko-fi](https://ko-fi.com/anthonytrufanov)**, no account
  needed.

## (Optional) Set up AI features

A few features call out to an AI model:

- AI-formatted citations from a pasted URL or freeform quote.
- AI repair of OCR / PDF extraction errors in a selection (Mod-Shift-R).
- AI image alt-text and table-from-image (right-click an image).
- AI commenting / explain features in the comments column.

Two providers are supported; pick either one:

- **Anthropic** (the default) talks directly to Anthropic's Claude
  API. Get an API key from
  [console.anthropic.com](https://console.anthropic.com/) (you'll
  need to top up a small amount of credit — Anthropic doesn't have
  a free tier for the API).
- **OpenRouter** talks to [openrouter.ai](https://openrouter.ai/),
  which fronts models from many labs behind one key — use it if you
  already have OpenRouter credit or want a specific non-Claude
  model. You choose the model by its id (e.g.
  `anthropic/claude-sonnet-4.6` or `openai/gpt-4o`) in the
  **OpenRouter model** field.

To enable them:

1. Get an API key from the provider you picked.
2. In CardMirror Live, click the ⚙ gear icon in the ribbon.
3. Toggle **AI features** on, choose your provider under
   **AI provider**, and paste your key into that provider's key
   field (**Anthropic API key** or **OpenRouter API key**).

The key is stored locally on your machine and is sent directly to
the provider you picked when you trigger an AI feature. It doesn't
travel through a third-party server.

**Translation** (Mod-Shift-T on a selection → copied to the clipboard)
also has an Anthropic backend, but it works **without** any AI setup: the
default MyMemory backend needs no key. You can also plug in a Google Cloud
Translation key. Configure it under Settings → Editing → Translation.

## Run from source

You only need this if you want to **build CardMirror Live yourself**
(to change it, or to use it on a platform without a download). For day-to-day use,
download a release above.

### 1. Install Node.js

CardMirror is built with JavaScript / TypeScript and needs **Node.js**
to run. Node is a regular desktop installer.

- **macOS** — open [nodejs.org](https://nodejs.org/) in your browser
  and click the blue **"LTS"** download button. Open the `.pkg`
  file from Downloads and click through the installer.
- **Windows** — open [nodejs.org](https://nodejs.org/) and click the
  blue **"LTS"** download button. Open the `.msi` file from
  Downloads and click through the installer.
- **Linux** — the easiest path is the official installer at
  [nodejs.org/en/download](https://nodejs.org/en/download/) — pick
  your distro and follow the few commands it shows.

You don't need to verify the install — if the next step works, Node
is installed.

### 2. Download the source

1. Open
   [the CardMirror Live page on GitHub](https://github.com/jschaffh/cardmirror-live)
   in your browser.
2. Click the **green `<> Code` button** near the top of the file list.
3. Click **"Download ZIP"** at the bottom of the dropdown.
4. Unzip the download. You'll get a folder called
   **`cardmirror-live-main`**. Move it somewhere you can find later —
   your Desktop or Documents is fine.
5. **Open the `cardmirror-live-main` folder and look inside.** Some
   unzippers double-wrap. You want the folder that directly
   contains `package.json`, `README.md`, `index.html`, and `src/`
   — if you only see another `cardmirror-live-main` folder, that's the
   wrapper; open it.

### 3. Open a terminal inside that folder

A "terminal" is a window where you type commands. You're going to
open one already pointing at the CardMirror folder.

- **macOS** — enable Finder → right-click → *Services → New
  Terminal at Folder* once via System Settings → Keyboard →
  Keyboard Shortcuts → Services → Files and Folders, then
  right-click the folder.
- **Windows** — open File Explorer in the folder, click the address
  bar, type `cmd`, press Enter.
- **Linux** — right-click inside the folder and pick *Open Terminal
  Here* (Nautilus / Dolphin / Thunar all offer it), or open in terminal and
  `cd` to the filepath.

To make sure you're in the right directory, type `ls` (macOS / Linux)
or `dir` (Windows) and press Enter. You should see `package.json`,
`README.md`, `src`, `apps`. If you don't, your terminal is likely one
folder too high up — verify your current folder with the `pwd` command
(macOS / Linux / Windows PowerShell) or by typing `echo %cd%` (Windows, non-PowerShell).

### 4. Install dependencies

```sh
npm install
```

Downloads everything CardMirror needs. Takes 30 seconds to a couple
of minutes. Deprecation warnings are normal; only red `error` lines
indicate trouble.

### 5. Run the web edition

```sh
npm run dev
```

After a few seconds, open `http://localhost:5173/` in your browser.

### Run the desktop edition (from source)

```sh
npm run desktop:dev
```

This builds the Electron main process, starts the Vite dev server,
and launches the desktop window. Same code, same renderer — but in
a native window with file-system access.

### Coming back later

Open a terminal in the same folder; run `npm run dev` (or
`npm run desktop:dev`) again. To pick up newer code, download a
fresh ZIP and rerun `npm install` in it.

## Other commands

These all run inside the terminal pointed at the CardMirror folder
(same setup as the install steps above):

```
npm test            # run all tests
npm run test:bench  # performance benchmarks
npm run typecheck   # strict TypeScript check
```

### Testing round-trip against your own .docx files

The round-trip test suite and the round-trip benchmark both walk a
folder of `.docx` fixtures and run universal preservation checks on
each one (text length, heading IDs, mark counts, indent / spacing
multisets, etc.). Point them at any folder by setting
`CARDMIRROR_DOCS_DIR`:

```
CARDMIRROR_DOCS_DIR="/path/to/your/docx/files" npm test
CARDMIRROR_DOCS_DIR="/path/to/your/docx/files" npm run test:bench
```

When the variable isn't set, the suite looks under
`reference-docs/example docs/` (the project owner's local corpus).
When that folder doesn't exist either — the default state on a fresh
clone — the file-dependent tests skip cleanly and the rest of the
suite still runs.

## Round-trip a docx

The CLI imports a Verbatim/Advanced-Verbatim docx, normalizes it through
our schema, and re-exports a fresh docx:

```sh
npm run round-trip path/to/input.docx [path/to/output.docx]
```

The output is fully native to Verbatim — same canonical style ids, same
direct-formatting conventions. Stylepox and other non-Verbatim cruft is
dropped on import (per [`ARCHITECTURE.md §3`](./ARCHITECTURE.md)).

## Public API

```ts
import {
  schema,        // the ProseMirror schema
  fromDocx,      // .docx bytes → ProseMirror doc
  toDocx,        // ProseMirror doc → .docx bytes
  exportDoc,     // schema doc → { documentXml, relsXml }
  importDoc,     // document.xml → schema doc
  newHeadingId,  // generate a fresh stable heading UUID
} from 'cardmirror';
```

### Example: read a docx, modify, write it back

```ts
import { fromDocx, toDocx } from 'cardmirror';
import { readFile, writeFile } from 'node:fs/promises';

const buf = await readFile('input.docx');
const doc = await fromDocx(buf);

// `doc` is a ProseMirror Node — walk it, transform it, edit it...
console.log(`${doc.nodeSize} chars in tree`);

const out = await toDocx(doc);
await writeFile('output.docx', out);
```

### Schema highlights

```
doc:        sequence of block-level kinds
pocket:     Heading 1 paragraph (with stable id)
hat:        Heading 2 paragraph (with stable id)
block:      Heading 3 paragraph (with stable id)
card:       structured: tag (card_body | undertag | cite_paragraph | analytic | table)*
tag:        Heading 4 (only inside card)
cite_paragraph, card_body: body paragraphs inside cards
analytic:   outline-4 paragraph (Analytic style; can be standalone or in-card)
undertag:   Undertag-styled paragraph
paragraph:  unstyled body text (first-class — can sit between any nodes)
table:      table_row+ (at doc level OR inside a card / analytic_unit)
table_row:  (table_cell | table_header)+
table_cell: paragraph+
image:      inline atom (base64 bytes + EMU dimensions + alt; round-trips through .docx)
```

Every paragraph-like textblock carries round-trip-only attrs
`indent` (left indent in OOXML dxa) and `spacing` (verbatim
`<w:spacing>` map). Tables carry `rawTblPr` (table-level borders /
style / shading captured opaquely); cells carry `rawTcPr`
(per-cell borders, shading, vAlign).

Marks: `cite_mark`, `underline_mark`, `underline_direct`,
`emphasis_mark`, `undertag_mark`, `analytic_mark`, plus direct
formatting `bold`, `italic`, `strikethrough`, `superscript`,
`subscript`, `link`, `highlight`, `font_color`, `font_size`,
`shading`, `pilcrow_marker`, `font_family`, `comment_range`
(anchors a thread to a range of text).

See [`src/schema/`](./src/schema/) for full specs and
[`ARCHITECTURE.md §4`](./ARCHITECTURE.md) for design rationale.

## Plugin API (experimental)

The desktop app can load plugins — one GitHub repo per plugin,
publishing a manifest + built bundle as release assets. A plugin
registers commands that appear in the command palette, the keybindings
editor, and the printed shortcut reference like native ones, and can
extract structured card data from the current selection, jump back to
a card's source, and exchange messages with companion apps (such as a
flowing app) over the local **cardmirror-bridge** — a loopback HTTP
handshake, never the network.

Two things to know before writing one:

- **Plugins are full-trust code.** They run inside the editor with the
  same access the editor has, so installs are limited to a curated
  allowlist (served by the relay; self-hosted relay operators curate
  their own via `RELAY_PLUGIN_ALLOWLIST`). For development, use
  "Load plugin from file…" in Settings → Plugins, or unlock arbitrary
  repos with `__plugins('community-on')` in the developer console.
- **The plugin-facing API surface is a draft** (a sandboxed v2 may
  change it); the bridge handshake and HTTP routes are frozen.

The full contract — manifest fields, install flow, the capability API,
and the bridge protocol — lives in
[`reference-docs/cardmirror-plugin-api.md`](./reference-docs/cardmirror-plugin-api.md).

## Acknowledgements

CardMirror is built on [ProseMirror](https://prosemirror.net/), the
modular rich-text editor framework created and maintained by
[Marijn Haverbeke](https://marijnhaverbeke.nl/). Nearly every editor
primitive CardMirror leans on — the schema-validated transactions,
the typed-tree document model, NodeViews, plugin state, the keymap
and history modules — is ProseMirror's.

The idea to use ProseMirror, as well as credit for dozens of course-corrections along the way, belongs to [text editor wizard Slim Lim](https://slim.computer/). 

If you're curious how ProseMirror works under the hood,
[Marijn's launch post](https://marijnhaverbeke.nl/blog/prosemirror-1.html)
is the best high-level introduction, and
[the ProseMirror docs](https://prosemirror.net/docs/) cover the
APIs in depth.

Thank you to Marijn and the ProseMirror community for the years of
careful library design that made this project tractable. If
ProseMirror has been useful to you too, Marijn's work is supported
directly at <https://marijnhaverbeke.nl/fund/>.

CardMirror's voice control was shaped by ideas pioneered in the
hands-free-editing community — [Talon](https://talonvoice.com/),
[Cursorless](https://www.cursorless.org/), and
[Pokey Rule](https://github.com/pokey).

Features and code have been contributed by
[Shreeram Modi](https://github.com/shreerammodi),
[Q Cooper](https://github.com/mosuqc),
[cora](https://github.com/coralynnkc), and
[Neo Cai](https://github.com/caineoyuan). Each contribution is
credited where it shipped in the [changelog](./CHANGELOG.md).

Special thanks to Q Cooper and Missouri State debate for beta
testing.

The app's interface icons are from the
[Untitled UI free icons](https://www.untitledui.com/free-icons),
used under their free license. See
[`THIRD-PARTY-NOTICES.md`](./THIRD-PARTY-NOTICES.md) for the full
third-party attributions and license terms.

## License

CardMirror Live, like CardMirror, is licensed under the
[PolyForm Noncommercial License 1.0.0](./LICENSE).
Required Notice: Copyright (c) 2026 Anthony Trufanov. You can read,
fork, modify, and share the source for any noncommercial purpose
(personal use, hobby projects, debate-team and academic use,
research, government use, charitable / public-interest
organizations); commercial use requires a separate license. See
[`LICENSE`](./LICENSE) for the full terms.

Underlying dependencies (ProseMirror and friends) ship under their
own permissive licenses, preserved in `node_modules/`.
