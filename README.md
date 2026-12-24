<p align="center"><img src="design/lectio-icon-1024.png" width="112" alt="Lectio icon"></p>

<h1 align="center">Lectio</h1>

<p align="center">A calm desktop reader for your own book folder. Windows, offline first.</p>

Lectio keeps your books in a **Book Library** folder, wherever you choose, and turns it into a library. Add books from anywhere on your computer and Lectio copies them in and sorts them into categories. There is no account, no sync and no database: your books are ordinary files in ordinary folders, and Lectio keeps its notes in its own app data.

## Download

**[Download Lectio for Windows](https://iamromelalvin7.github.io/lectio/)**, or get `Lectio-Setup.exe` from the [latest release](https://github.com/iamromelalvin7/lectio/releases/latest). It installs for your user only, so it doesn't need admin rights. While installing, you choose which read-aloud voices to include, and can play a sample of each.

The installer isn't code-signed, so Windows SmartScreen may warn you the first time. Choose **More info**, then **Run anyway**.

## Getting started

1. Open Lectio and choose **Add books** (or drag books onto the window). Pick as many as you like.
2. Lectio copies them into your library and sorts each into a category and subcategory (Programming › Python, Self-Help › Habits and so on). With a Groq key it sorts with AI; without one, an offline classifier reads each book's title, metadata and contents.
3. The library starts as `Book Library` on your Desktop. To keep it somewhere else, use **Change location** on the empty library or in **Settings → Library**; Lectio can move your books there.

You can also drop books straight into the library folder in File Explorer: they're sorted the same way. Folders you make yourself are kept.

**Supported formats:** EPUB, PDF, MOBI, AZW / AZW3, FB2, CBZ and plain text.

## Features

**Library**
- **Add books** from anywhere (several at once, or by dragging them in), sorted into categories automatically, with a sidebar you can collapse to an icon rail.
- Keep the library in any folder, and move it later from Settings.
- Search, covers, progress bars and an optional "group series" view.
- **Continue reading** at the top, and sorting by title, author, recently read or progress.
- **Search inside your books:** the library search also finds words in the text of every book, and opens the book at the match. Lectio indexes your books in the background, on your computer.
- Mark a book **Finished** from its details (right-click or ⋯). Finished books get their own shelf.
- **Remove from library** in a book's details moves the file to the Recycle Bin, so you can restore it (with its position and notes).

**Reading**
- Two-page, one-page or continuous-scroll layouts, for ebooks and PDFs.
- Text size or PDF zoom: type any value, or step through sizes.
- Go to any page by typing its number.
- Contents panel, search inside the book, bookmarks.
- **Time left** in the chapter and the book, learnt from how fast you read.
- **Back to where you were:** after jumping to another page (contents, a link, search, the slider), a button takes you back, and then forward again.
- **Reading settings** for ebooks: typeface (the book's own, serif or sans), line spacing and margins.
- **Footnotes** open in a small pop-up instead of jumping away from the page.
- **Page thumbnails** for PDFs, in the contents panel.
- **Read aloud** with natural [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) voices, made offline on your computer, or ElevenLabs voices with your own key. Each sentence is marked as it's read; choose the voice and speed, and pause mid-sentence. To start somewhere else, select a few words and choose **Read from here**; it works while reading too, and jumps straight there.
- **Listen** to AI answers: Explain, chapter summaries and Ask answers have a **Listen** button that reads them in your read-aloud voice. Book reading pauses meanwhile.
- Immersive fullscreen (F11). The bars hide until you need them.

**Highlights**
- Four highlight colours in every format, including PDFs.
- Recolour or remove a highlight by selecting it again.
- A highlights list for each book, with jump-to and delete.
- **Notes** on any highlight.
- **Export** a book's highlights and notes to a Markdown file.
- **Flashcards:** turn a highlight into a card, then review the cards that are due. Cards come back on a spaced schedule (Again, Hard, Good, Easy). A card asks your note as a question, or hides key words of the passage.

**Reading stats**
- Time read today, this week and in all, your daily streak, a 14-day chart and time per book. Counted only while the book is in front of you.

**Look up and ask**
- **Define:** offline dictionary definitions from WordNet. Nothing leaves your computer.
- **Explain:** an AI explanation of the selected passage, streamed from Groq (optional, see below).
- **Ask this chapter:** summarise the chapter you're reading, or ask a question about it (Groq, optional).

**Themes**
- Six themes: Parchment, Chalk and Sepia (light); Midnight, Graphite and Black (dark).
- The light/dark toggle switches between the light and dark theme you picked.
- The custom title bar follows the theme.

## Read aloud voices

**Kokoro** (the default) is free and works offline from the first launch: the voice model comes with the installer (that's why it's about 100 MB), along with the voices you pick on its **Choose voices** page. Nothing you read leaves your computer. On a typical laptop it makes speech about twice as fast as it's read.

There are 28 English voices (American and British, female and male). **Settings → Read aloud → Manage voices** lists them by accent and gender: play a sample, tick the voices you want and choose **Save** to download them (about 0.5 MB each) or remove the ones you unticked. The voice menu in the read-aloud bar lists the voices you have.

**ElevenLabs** (optional) has the most lifelike voices, but needs internet and uses your ElevenLabs credits. A free account gets about 10,000 characters a month, roughly a chapter.

1. Create a key at [elevenlabs.io](https://elevenlabs.io/app/settings/api-keys) (Text to Speech access is enough).
2. In Lectio, open **Settings → Read aloud**, add the key, and choose **ElevenLabs**.

You can switch between Kokoro and ElevenLabs voices at any time from the voice menu in the read-aloud bar. The key is stored in Windows Credential Manager.

## Updates

Lectio checks its GitHub releases for a new version when it starts and every few hours. When there is one, a slim bar under the title bar offers **Update now** or **Later**; nothing pops up, and Lectio never restarts on its own. With **Settings → Updates → Download updates automatically** on (the default), the update downloads in the background first, and the bar offers **Restart to update**. Updates keep the voices you have. Settings also has **Check for updates**.

Lectio 1.0.0 has no updater, so install 1.1.0 once by hand; later versions arrive by themselves.

## AI features (optional)

**Explain**, **Summarise this chapter** and **Ask** use Groq, which has a free tier. Long chapters are sent as evenly spaced excerpts so they stay within the free limits.

1. Create a key at [console.groq.com/keys](https://console.groq.com/keys).
2. In Lectio, open **Settings → AI explanations** and paste the key.

The same key also sorts books you add: Lectio sends Groq each new book's title, author, subjects, a few lines of its contents and its opening (never the whole book). Without a key, books are sorted offline.

The key is stored in Windows Credential Manager, not in a file, and is only sent to Groq, with the passage, chapter or book details involved. Everything else in Lectio works without a key.

## Keyboard

| Action | Keys |
|---|---|
| Next / previous page | → / ←, Page Down / Page Up, Space / Shift+Space |
| Scroll a line (scroll layout) | ↓ / ↑ |
| Larger / smaller / reset size | Ctrl + / Ctrl − / Ctrl 0 |
| Add books (library) | Ctrl O |
| Search in book | Ctrl F |
| Contents | T |
| Fullscreen | F11 |
| Save a note | Ctrl Enter |
| Close a panel or the book | Esc |

## Building from source

You need [Node.js](https://nodejs.org) 20+ and [Rust](https://rustup.rs), plus the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for Windows.

```sh
npm install
npm run tauri dev      # run the app with hot reload
npm test               # unit tests (categories, flashcards, export)
npm run tauri build    # build the NSIS installer into src-tauri/target/release/bundle/nsis
```

`npm install` also gathers what the installer bundles: the Kokoro model and voices (into `src-tauri/kokoro/`, about 100 MB, downloaded once) and Microsoft's `DirectML.dll` (into `src-tauri/dll/`).

**Releasing an update:** installers are signed so installed copies only accept real updates. With the private key from `npx tauri signer generate -w ~/.tauri/lectio.key` (keep it safe and out of git):

```sh
TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/lectio.key)" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" npm run tauri build
node scripts/update-manifest.mjs "What's new"
# upload the installer, its .sig and latest.json from src-tauri/target/release/bundle/nsis to a GitHub release tagged v<version>,
# plus a copy of the installer named Lectio-Setup.exe: the download page (docs/, on GitHub Pages) links to that name on the latest release
```

**End-to-end tests** drive the real app through WebView2's debugging port. They save your library state first and put it back afterwards, and read-aloud runs muted.

```sh
# terminal 1 (Git Bash)
WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9223" npm run tauri dev
# terminal 2
npx playwright install chromium   # once
npm run test:e2e                  # LECTIO_E2E_AI=1 also runs the Groq tests (uses your key)
```

**Built with:**
- [Tauri 2](https://tauri.app) and Rust.
- Vanilla JavaScript on [Vite](https://vite.dev).
- [foliate-js](https://github.com/johnfactotum/foliate-js) for ebooks.
- [pdf.js](https://mozilla.github.io/pdf.js/) for PDFs.
- [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) (Apache-2.0) with [kokoro-js](https://github.com/hexgrad/kokoro) and [ONNX Runtime](https://onnxruntime.ai) for read aloud.
- The [Newsreader](https://fonts.google.com/specimen/Newsreader) typeface.

## Credits

- Definitions come from [WordNet 3.1](https://wordnet.princeton.edu/), © Princeton University, used under the WordNet licence (shipped with the app as `wordnet/LICENSE`).
- foliate-js (MIT), pdf.js (Apache-2.0) and Newsreader (SIL Open Font License) keep their own licences.
