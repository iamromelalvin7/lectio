<p align="center"><img src="design/lectio-icon-1024.png" width="112" alt="Lectio icon"></p>

<h1 align="center">Lectio</h1>

<p align="center">A calm desktop reader for your own book folder. Windows, offline first.</p>

Lectio reads the **Book Library** folder on your Desktop and turns it into a library. Drop a book into the folder and it appears, sorted into a category. There is no account, no sync and no database: your books stay where they are, and Lectio keeps its notes in its own app data.

## Download

Get the installer from the [latest release](https://github.com/iamromelalvin7/lectio/releases/latest): `Lectio_1.0.0_x64-setup.exe`. It installs for your user only, so it doesn't need admin rights.

The installer isn't code-signed, so Windows SmartScreen may warn you the first time. Choose **More info**, then **Run anyway**.

## Getting started

1. Create a folder named `Book Library` on your Desktop.
2. Put your books in it. Subfolders are fine.
3. Open Lectio. Books are grouped into categories (Programming, Engineering, Mathematics, Self-help and so on) from their titles and metadata.

**Supported formats:** EPUB, PDF, MOBI, AZW / AZW3, FB2, CBZ and plain text.

## Features

**Library**
- Automatic categories, with a sidebar you can collapse to an icon rail.
- Search, covers, progress bars and an optional "group series" view.

**Reading**
- Two-page, one-page or continuous-scroll layouts, for ebooks and PDFs.
- Text size or PDF zoom: type any value, or step through sizes.
- Go to any page by typing its number.
- Contents panel, search inside the book, bookmarks.
- Immersive fullscreen (F11). The bars hide until you need them.

**Highlights**
- Four highlight colours in every format, including PDFs.
- Recolour or remove a highlight by selecting it again.
- A highlights list for each book, with jump-to and delete.

**Look up words**
- **Define:** offline dictionary definitions from WordNet. Nothing leaves your computer.
- **Explain:** an AI explanation of the selected passage, streamed from Groq (optional, see below).

**Themes**
- Six themes: Parchment, Chalk and Sepia (light); Midnight, Graphite and Black (dark).
- The light/dark toggle switches between the light and dark theme you picked.
- The custom title bar follows the theme.

## AI explanations (optional)

**Explain** uses Groq, which has a free tier.

1. Create a key at [console.groq.com/keys](https://console.groq.com/keys).
2. In Lectio, open **Settings → AI explanations** and paste the key.

The key is stored in Windows Credential Manager, not in a file, and is only sent to Groq. Everything else in Lectio works without a key.

## Keyboard

| Action | Keys |
|---|---|
| Next / previous page | → / ←, Page Down / Page Up, Space / Shift+Space |
| Scroll a line (scroll layout) | ↓ / ↑ |
| Larger / smaller / reset size | Ctrl + / Ctrl − / Ctrl 0 |
| Search in book | Ctrl F |
| Contents | T |
| Fullscreen | F11 |
| Close a panel or the book | Esc |

## Building from source

You need [Node.js](https://nodejs.org) 20+ and [Rust](https://rustup.rs), plus the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for Windows.

```sh
npm install
npm run tauri dev      # run the app with hot reload
npm test               # category classifier tests
npm run tauri build    # build the NSIS installer into src-tauri/target/release/bundle/nsis
```

**Built with:**
- [Tauri 2](https://tauri.app) and Rust.
- Vanilla JavaScript on [Vite](https://vite.dev).
- [foliate-js](https://github.com/johnfactotum/foliate-js) for ebooks.
- [pdf.js](https://mozilla.github.io/pdf.js/) for PDFs.
- The [Newsreader](https://fonts.google.com/specimen/Newsreader) typeface.

## Credits

- Definitions come from [WordNet 3.1](https://wordnet.princeton.edu/), © Princeton University, used under the WordNet licence (shipped with the app as `wordnet/LICENSE`).
- foliate-js (MIT), pdf.js (Apache-2.0) and Newsreader (SIL Open Font License) keep their own licences.
