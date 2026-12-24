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
  for (const table of [state.books, state.meta, state.highlights]) {
    if (table[from]) {
      table[to] = table[from]
      delete table[from]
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
