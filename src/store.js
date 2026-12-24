// Reading progress and preferences live in the webview's localStorage, keyed by file path.
const KEY = 'lectio:v1'

const state = (() => {
  try {
    return JSON.parse(localStorage.getItem(KEY)) ?? {}
  } catch {
    return {}
  }
})()
state.books ??= {}
state.meta ??= {}
state.coverless ??= {}
state.highlights ??= {}
state.stats ??= {}
state.stats.days ??= {} // 'YYYY-MM-DD' → { ms, pages }
state.stats.books ??= {} // path → { ms, pages, last }
state.ui = { expanded: [], groupSeries: true, ...state.ui }
state.settings = { theme: 'paper', fontSize: 18, layout: 'spread', ...state.settings }
delete state.settings.pageTurnEffect // from a removed option

let timer
export const flush = () => {
  clearTimeout(timer)
  localStorage.setItem(KEY, JSON.stringify(state))
}
const persist = () => {
  clearTimeout(timer)
  timer = setTimeout(flush, 300)
}
// Write immediately whenever the window might be closing, not just on the debounce.
window.addEventListener('beforeunload', flush)
window.addEventListener('pagehide', flush)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flush()
})

export const settings = state.settings

export const saveSettings = patch => {
  Object.assign(state.settings, patch)
  persist()
}

export const getProgress = path => state.books[path]

export const saveProgress = (path, patch) => {
  state.books[path] = { ...state.books[path], ...patch, openedAt: Date.now() }
  persist()
}

export const recentPaths = () =>
  Object.entries(state.books)
    .filter(([, b]) => b.openedAt)
    .sort(([, a], [, b]) => b.openedAt - a.openedAt)
    .map(([path]) => path)

export const isCoverless = id => Boolean(state.coverless[id])

export const markCoverless = id => {
  state.coverless[id] = true
  persist()
}

// Per-book details the folders can't hold: tags, author, classifier suggestions.
export const getMeta = path => state.meta[path] ?? {}

export const saveMeta = (path, patch) => {
  state.meta[path] = { ...state.meta[path], ...patch }
  persist()
}

// A moved file keeps its reading position and details under its new path.
export const renamePath = (from, to) => {
  if (from === to) return
  for (const table of [state.books, state.meta, state.highlights, state.stats.books]) {
    if (table[from]) {
      table[to] = table[from]
      delete table[from]
    }
  }
  flush()
}

// The library moved to another folder: every book keeps its position, notes and stats.
export const renameRoot = (from, to) => {
  const norm = p => p.replace(/[\\/]+$/, '')
  const old = norm(from)
  const next = norm(to)
  if (!old || old.toLowerCase() === next.toLowerCase()) return
  const lower = old.toLowerCase()
  for (const table of [state.books, state.meta, state.highlights, state.stats.books]) {
    for (const key of Object.keys(table)) {
      const k = key.toLowerCase()
      if (k === lower || k.startsWith(`${lower}\\`) || k.startsWith(`${lower}/`)) {
        table[next + key.slice(old.length)] = table[key]
        delete table[key]
      }
    }
  }
  flush()
}

// Highlights, per book. See highlights.js for what each one holds.
export const getHighlights = path => state.highlights[path] ?? []

export const saveHighlights = (path, list) => {
  if (list.length) state.highlights[path] = list
  else delete state.highlights[path]
  persist()
}

export const ui = state.ui

export const saveUi = patch => {
  Object.assign(state.ui, patch)
  persist()
}

// Finished: marked by you, or reached the end of the book.
export const isFinished = path => {
  const b = state.books[path]
  return Boolean(b?.finished) || Math.min(1, b?.read ?? b?.fraction ?? 0) >= 0.995
}

export const setFinished = (path, finished) => {
  const b = { ...state.books[path] }
  if (finished) b.finished = true
  else {
    delete b.finished
    // Unmarking a book read to the end keeps it out of Finished too.
    if ((b.read ?? 0) >= 0.995) b.read = 0.99
  }
  state.books[path] = b
  persist()
}

// How long you take per page (ms), learned per book while you read.
export const getSpeed = path => state.books[path]?.msPerPage

export const saveSpeed = (path, msPerPage) => {
  if (!state.books[path]) return
  state.books[path].msPerPage = Math.round(msPerPage)
  persist()
}

const dayKey = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

export { dayKey }

// Time spent reading and pages turned, per day and per book.
export const logReading = (path, ms, pages = 0) => {
  const day = (state.stats.days[dayKey()] ??= { ms: 0, pages: 0 })
  day.ms += ms
  day.pages += pages
  const b = (state.stats.books[path] ??= { ms: 0, pages: 0 })
  b.ms += ms
  b.pages += pages
  b.last = Date.now()
  persist()
}

export const readingStats = () => state.stats

// Every book's highlights, for flashcards.
export const allHighlights = () => state.highlights

export const updateHighlight = (path, id, patch) => {
  const list = state.highlights[path]
  const h = list?.find(x => x.id === id)
  if (!h) return
  Object.assign(h, patch)
  persist()
}
