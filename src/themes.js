// App themes. Each one colours the whole app: library, title bar, reader chrome and the page.
// Light themes and dark themes are remembered separately so the sun/moon button can flip
// between the two you chose. Ids paper/sepia/night are kept from the old page-colour setting.

const rgba = (hex, alpha) => {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

const theme = ({ id, name, dark, lib, reader, book, pdf = 'none' }) => {
  const ink = lib.ink
  const vars = {
    '--paper': lib.paper,
    '--paper-2': lib.paper2,
    '--ink': ink,
    '--ink-2': lib.ink2,
    '--ink-3': lib.ink3,
    '--rule': rgba(ink, dark ? 0.1 : 0.12),
    '--hover': rgba(ink, 0.06),
    '--accent': lib.accent,
    '--accent-fill': lib.accentFill ?? lib.accent,
    '--on-accent': lib.onAccent,
    '--mark': lib.mark ?? lib.accent,
    '--field': dark ? rgba(ink, 0.05) : 'rgba(255, 255, 255, 0.6)',
    '--field-focus': dark ? rgba(ink, 0.09) : lib.fieldFocus ?? '#fffdf8',
    '--surface': lib.surface,
    '--track': rgba(ink, 0.16),
    '--selected': rgba(ink, dark ? 0.08 : 0.07),
    '--stack-1': lib.stack1,
    '--stack-2': lib.stack2,
    '--danger': dark ? '#e08a76' : '#a33a2a',
    '--r-chrome': reader.chrome,
    '--r-page': reader.page,
    '--r-desk': reader.desk,
    '--r-ink': reader.ink,
    '--r-ink-2': reader.ink2,
    '--r-rule': rgba(reader.ink, dark ? 0.09 : 0.1),
    '--r-hover': rgba(reader.ink, dark ? 0.07 : 0.06),
    '--r-mark': dark ? 'rgba(201, 166, 107, 0.45)' : 'rgba(184, 146, 74, 0.38)',
    '--r-pdf-filter': pdf,
  }
  return { id, name, dark, vars, book, swatch: reader.page, preview: { side: lib.paper, page: reader.page, ink: reader.ink, accent: lib.accent } }
}

const INVERT = 'invert(0.9) hue-rotate(180deg) brightness(0.95)'

export const THEMES = [
  theme({
    id: 'paper', name: 'Parchment', dark: false,
    lib: { paper: '#f5f1e8', paper2: '#ece6da', ink: '#0b192c', ink2: '#4b5a6e', ink3: '#78869a', accent: '#132f53', onAccent: '#f5f1e8', surface: '#fbf8f2', stack1: '#e4ddcf', stack2: '#d9d1c1' },
    reader: { chrome: '#f2ede3', page: '#faf7f1', desk: '#e8e2d6', ink: '#0b192c', ink2: '#5d6878' },
    book: { fg: '#0b192c', bg: '#faf7f1', link: '#132f53' },
  }),
  theme({
    id: 'chalk', name: 'Chalk', dark: false,
    lib: { paper: '#f3f3f1', paper2: '#e9e9e6', ink: '#18191b', ink2: '#56595e', ink3: '#878a8f', accent: '#2b4c7e', onAccent: '#ffffff', fieldFocus: '#ffffff', surface: '#fafaf9', stack1: '#dededb', stack2: '#d2d2ce' },
    reader: { chrome: '#efefec', page: '#fdfdfc', desk: '#e3e3e0', ink: '#1b1c1e', ink2: '#66686c' },
    book: { fg: '#1b1c1e', bg: '#fdfdfc', link: '#2b4c7e' },
  }),
  theme({
    id: 'sepia', name: 'Sepia', dark: false,
    lib: { paper: '#efe5d1', paper2: '#e6dac3', ink: '#3b2f22', ink2: '#6f5f4b', ink3: '#9a8871', accent: '#7a4b1c', onAccent: '#f6efe1', fieldFocus: '#f8f1e3', surface: '#f5ecdb', stack1: '#ddcfb4', stack2: '#d2c3a6', mark: '#5a3a1a' },
    reader: { chrome: '#e9dfc9', page: '#f1e7d2', desk: '#ddd2ba', ink: '#3b2f22', ink2: '#7a6a55' },
    book: { fg: '#3b2f22', bg: '#f1e7d2', link: '#7a4b1c' },
    pdf: 'sepia(0.32) saturate(1.1) brightness(0.96)',
  }),
  theme({
    id: 'night', name: 'Midnight', dark: true,
    lib: { paper: '#0b192c', paper2: '#0f213a', ink: '#f5f1e8', ink2: '#aeb6c2', ink3: '#78869a', accent: '#c9a66b', onAccent: '#0b192c', surface: '#12263f', stack1: '#1b3150', stack2: '#23395a', mark: '#f5f1e8' },
    reader: { chrome: '#0b192c', page: '#0e1d33', desk: '#08131f', ink: '#e9e4d8', ink2: '#8d97a6' },
    book: { fg: '#e9e4d8', bg: '#0e1d33', link: '#c9a66b' },
    pdf: INVERT,
  }),
  theme({
    id: 'graphite', name: 'Graphite', dark: true,
    lib: { paper: '#1f1f1f', paper2: '#262626', ink: '#ecebe8', ink2: '#a9a7a2', ink3: '#7b7975', accent: '#c9a66b', onAccent: '#1f1f1f', surface: '#2a2a2a', stack1: '#333333', stack2: '#3b3b3b', mark: '#ecebe8' },
    reader: { chrome: '#1f1f1f', page: '#252525', desk: '#181818', ink: '#e6e3dc', ink2: '#9a9893' },
    book: { fg: '#e6e3dc', bg: '#252525', link: '#c9a66b' },
    pdf: INVERT,
  }),
  theme({
    id: 'black', name: 'Black', dark: true,
    lib: { paper: '#000000', paper2: '#0b0b0b', ink: '#e8e6e1', ink2: '#9a9893', ink3: '#6e6c68', accent: '#c9a66b', onAccent: '#000000', surface: '#111111', stack1: '#1c1c1c', stack2: '#242424', mark: '#e8e6e1' },
    reader: { chrome: '#000000', page: '#000000', desk: '#000000', ink: '#d8d5ce', ink2: '#8a8883' },
    book: { fg: '#d8d5ce', bg: '#000000', link: '#c9a66b' },
    pdf: 'invert(1) hue-rotate(180deg) brightness(0.9)',
  }),
]

export const themeById = id => THEMES.find(t => t.id === id) ?? THEMES[0]
