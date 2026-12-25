import { invoke } from '@tauri-apps/api/core'
import { message, open as openDialog } from '@tauri-apps/plugin-dialog'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { coverSrc, resetCoverQueue, showCover, watchCover } from './covers.js'
import { classify, extractTags } from './classify.js'
import { onThemeChange } from './appearance.js'
import { refreshThemeGroup, renderSettings } from './settings.js'
import { groupSeries, parseSeries } from './series.js'
import { allHighlights, dayKey, getMeta, getProgress, isFinished, readingStats, recentPaths, renamePath, saveMeta, saveUi, setFinished, ui, updateHighlight } from './store.js'
import { GRADES, cardFront, describeGap, isDue, schedule } from './cards.js'
import { indexProgress, onIndexChange, searchText, syncIndex } from './indexer.js'
import { TAXONOMY, UNCATEGORISED, categoryIcon, categoryRank, findCategory, iconSvg, subcategoryRank } from './taxonomy.js'

const $ = id => document.getElementById(id)
const FORMATS = 'PDF, EPUB, MOBI, AZW3, FB2, CBZ or TXT'
const NEW = 'New'

let library = { root: '', exists: true, books: [] }
let byPath = new Map()
let signature = null
let selection = {} // { category?, subcategory?, series? }
let query = ''
let onOpen = () => {}
const expanded = new Set(ui.expanded)
const titleTags = new Map()

const el = (tag, className, text) => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

const formatSize = bytes =>
  bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`

const hueOf = text => [...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)

const categoryOf = book => book.category ?? NEW

const readFraction = path => {
  const p = getProgress(path)
  return Math.min(1, p?.read ?? p?.fraction ?? 0)
}

const tagsOf = book => {
  const meta = getMeta(book.path)
  if (!titleTags.has(book.path)) titleTags.set(book.path, extractTags({ title: book.title }))
  return [...new Set([...(meta.userTags ?? []), ...(meta.tags ?? []), ...titleTags.get(book.path)])]
}

export const initLibrary = open => {
  onOpen = open
  $('add-books').addEventListener('click', () => addBooks())
  watchDrops()
  // Ctrl+O, the usual "open a file" shortcut, adds books from anywhere in the library.
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'o') return
    if ($('library').hidden || document.querySelector('dialog[open]')) return
    e.preventDefault()
    addBooks()
  })
  // Tests can't use the file picker or drag files in, so development builds expose these.
  if (import.meta.env.DEV) Object.assign(window, { __lectioAddBooks: addBooks, __lectioRefresh: refresh })

  $('search').addEventListener('input', e => {
    query = e.target.value.trim().toLowerCase()
    render()
  })

  $('genre-nav').addEventListener('click', e => {
    const chevron = e.target.closest('[data-toggle]')
    if (chevron) return toggleExpanded(chevron.dataset.toggle)
    const link = e.target.closest('[data-cat], [data-all], [data-finished]')
    if (!link) return
    if (link.dataset.finished != null) return select({ finished: true })
    select(link.dataset.all != null ? {} : { category: link.dataset.cat, subcategory: link.dataset.sub })
  })
  $('genre-nav').addEventListener('keydown', navKeys)

  $('crumbs').addEventListener('click', e => {
    const crumb = e.target.closest('[data-crumb]')
    if (crumb) select(JSON.parse(crumb.dataset.crumb))
  })

  $('group-toggle').addEventListener('click', () => {
    saveUi({ groupSeries: !ui.groupSeries })
    render()
  })

  $('shelf-body').addEventListener('click', e => {
    const textHit = e.target.closest('[data-text-open]')
    if (textHit) return onOpen(byPath.get(textHit.dataset.textOpen), { query, part: Number(textHit.dataset.part) })
    const grade = e.target.closest('[data-grade]')
    if (grade) return gradeCard(Number(grade.dataset.grade))
    if (e.target.closest('[data-reveal]')) return revealCard()
    const more = e.target.closest('.more-btn')
    if (more) return openMoveDialog(byPath.get(more.dataset.path))
    const heading = e.target.closest('[data-goto]')
    if (heading) return select(JSON.parse(heading.dataset.goto))
    const series = e.target.closest('[data-series]')
    if (series) return select({ ...JSON.parse(series.dataset.place), series: series.dataset.series })
    const card = e.target.closest('.book')
    if (card) onOpen(byPath.get(card.dataset.path))
  })
  $('shelf-body').addEventListener('keydown', e => {
    const more = e.target.closest?.('.more-btn')
    if (more && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault()
      openMoveDialog(byPath.get(more.dataset.path))
    }
  })
  $('shelf-body').addEventListener('contextmenu', e => {
    const card = e.target.closest('.book[data-path]')
    if (!card) return
    e.preventDefault()
    openMoveDialog(byPath.get(card.dataset.path))
  })

  $('open-settings').addEventListener('click', () => showSettings())
  $('open-stats').addEventListener('click', () => openPage({ stats: true }))
  $('open-cards').addEventListener('click', () => openPage({ cards: true }))
  initSortMenu()
  onIndexChange(() => {
    if (query && !$('library').hidden) renderTextStatus()
  })
  onThemeChange(() => {
    if (selection.settings && !query) refreshThemeGroup($('shelf-body'))
  })
  $('side-toggle').addEventListener('click', () => setSideCollapsed(!sideCollapsed()))
  $('search-expand').addEventListener('click', () => {
    setSideCollapsed(false)
    $('search').focus()
  })
  syncSideToggle()
  initMoveDialog()
  return refresh()
}

// Rescans the folder; rebuilds only when the set of books changed, then sorts any new arrivals.
export const refresh = async ({ force = false } = {}) => {
  const next = await invoke('list_books')
  const nextSignature = `${next.exists}|${next.books.map(b => `${b.id}:${b.category}/${b.subcategory}`).join('|')}`
  if (force || nextSignature !== signature) {
    signature = nextSignature
    library = next
    byPath = new Map(next.books.map(b => [b.path, b]))
    render()
    syncIndex(next.books.filter(b => b.category)).catch(error => console.warn('index', error))
  }
  autoSort()
}

// The sidebar can shrink to a rail of category icons. The state lives on <html> so the
// pre-paint script can restore it before the first frame.
const sideCollapsed = () => document.documentElement.dataset.side === 'collapsed'

const syncSideToggle = () => {
  const toggle = $('side-toggle')
  const label = sideCollapsed() ? 'Show sidebar' : 'Hide sidebar'
  toggle.setAttribute('aria-expanded', String(!sideCollapsed()))
  toggle.setAttribute('aria-label', label)
  toggle.title = label
}

const setSideCollapsed = collapsed => {
  document.documentElement.dataset.side = collapsed ? 'collapsed' : 'open'
  saveUi({ sideCollapsed: collapsed })
  syncSideToggle()
  renderNav()
}

// Settings, stats and flashcards are pages of their own: opening one clears the search.
const openPage = next => {
  if (query) {
    query = ''
    $('search').value = ''
  }
  select(next)
}

export const showSettings = () => openPage({ settings: true })

const select = next => {
  selection = next
  if (next.category && !next.series) {
    expanded.add(next.category)
    saveUi({ expanded: [...expanded] })
  }
  render()
  $('shelf').scrollTo({ top: 0 })
}

const toggleExpanded = category => {
  if (expanded.has(category)) expanded.delete(category)
  else expanded.add(category)
  saveUi({ expanded: [...expanded] })
  renderNav()
}

// Category › Subcategory tree built from the books actually present, so empty defaults stay hidden.
const buildTree = books => {
  const tree = new Map()
  for (const book of books) {
    const category = categoryOf(book)
    if (!tree.has(category)) tree.set(category, { name: category, books: [], subs: new Map() })
    const node = tree.get(category)
    node.books.push(book)
    if (book.subcategory) {
      if (!node.subs.has(book.subcategory)) node.subs.set(book.subcategory, [])
      node.subs.get(book.subcategory).push(book)
    }
  }
  const sorted = [...tree.values()].sort((a, b) => categoryRank(a.name) - categoryRank(b.name) || a.name.localeCompare(b.name))
  for (const node of sorted) {
    node.subs = new Map([...node.subs].sort(([a], [b]) => subcategoryRank(node.name, a) - subcategoryRank(node.name, b) || a.localeCompare(b)))
  }
  return sorted
}

export const render = () => {
  resetCoverQueue()
  const tree = buildTree(library.books)
  const node = tree.find(n => n.name === selection.category)
  if (selection.category && !node) selection = {}
  if (selection.subcategory && !node?.subs.has(selection.subcategory)) selection = selection.category ? { category: selection.category } : {}

  renderNav(tree)
  renderHead()
  syncDue()

  const body = $('shelf-body')
  body.replaceChildren()
  const page = query ? null : selection.settings ? 'settings' : selection.stats ? 'stats' : selection.cards ? 'cards' : null
  $('open-settings').toggleAttribute('aria-current', page === 'settings')
  $('open-stats').toggleAttribute('aria-current', page === 'stats')
  $('open-cards').toggleAttribute('aria-current', page === 'cards')
  $('shelf').classList.toggle('is-settings', Boolean(page))
  if (page === 'settings') return renderSettings(body, { root: library.root, library, onChange: () => refresh({ force: true }) })
  if (page === 'stats') return renderStats(body)
  if (page === 'cards') return renderCards(body)

  if (!library.exists || !library.books.length) {
    body.append(welcome())
    return
  }

  if (query) return renderSearch(body, tree)

  if (selection.finished) {
    const done = library.books.filter(b => isFinished(b.path))
    if (!done.length) {
      body.append(emptyState('No finished books yet.', 'Books you read to the end show up here. You can also mark a book as finished from its ⋯ menu.'))
      return
    }
    body.append(grid(done, { flat: true }))
    return
  }

  if (selection.series) {
    const group = groupSeries(scopeBooks()).get(selection.series)
    if (!group) {
      selection = { category: selection.category, subcategory: selection.subcategory }
      return render()
    }
    body.append(grid(group.books.map(({ book, position }) => ({ book, volume: position })), { flat: true }))
    return
  }

  if (selection.subcategory) {
    body.append(grid(node.subs.get(selection.subcategory)))
    return
  }

  if (node) {
    const loose = node.books.filter(b => !b.subcategory)
    if (loose.length) body.append(section(node.subs.size ? 'General' : node.name, loose))
    for (const [sub, books] of node.subs) {
      body.append(section(sub, books, { goto: { category: node.name, subcategory: sub } }))
    }
    return
  }

  const recent = recentPaths()
    .map(path => byPath.get(path))
    .filter(book => book && !isFinished(book.path))
    .slice(0, 6)
  if (recent.length) body.append(section('Continue reading', recent, { flat: true, variant: 'recent', keepOrder: true }))

  for (const n of tree) {
    body.append(section(n.name, n.books, { goto: n.name === NEW ? null : { category: n.name }, icon: categoryIcon(n.name) }))
  }
}

const scopeBooks = () =>
  library.books.filter(b =>
    (!selection.category || categoryOf(b) === selection.category) &&
    (!selection.subcategory || b.subcategory === selection.subcategory))

const renderHead = () => {
  const crumbs = $('crumbs')
  crumbs.replaceChildren()
  const trail = [['All books', {}]]
  if (selection.category) trail.push([selection.category, { category: selection.category }])
  if (selection.subcategory) trail.push([selection.subcategory, { category: selection.category, subcategory: selection.subcategory }])
  const seriesGroup = selection.series ? groupSeries(scopeBooks()).get(selection.series) : null

  let title = seriesGroup?.name ?? trail.at(-1)[0]
  if (selection.settings) title = 'Settings'
  if (selection.stats) title = 'Reading stats'
  if (selection.cards) title = 'Flashcards'
  if (selection.finished) title = 'Finished'
  if (query) title = `“${query}”`
  const page = !query && (selection.settings || selection.stats || selection.cards)

  const showTrail = !query && Boolean(selection.category)
  if (showTrail) {
    const crumbList = seriesGroup ? trail : trail.slice(0, -1)
    crumbList.forEach(([label, target], i) => {
      if (i) crumbs.append(el('span', 'crumb-sep', '›'))
      const button = el('button', 'crumb', label)
      button.type = 'button'
      button.dataset.crumb = JSON.stringify(target)
      crumbs.append(button)
    })
  }
  crumbs.hidden = !showTrail

  $('shelf-title').textContent = title
  const count = query ? searchMatches().length
    : seriesGroup ? seriesGroup.books.length
    : selection.finished ? library.books.filter(b => isFinished(b.path)).length
    : scopeBooks().length
  $('shelf-count').textContent = plural(count, 'book')
  $('group-toggle').setAttribute('aria-pressed', String(ui.groupSeries))
  $('group-toggle').hidden = Boolean(seriesGroup) || Boolean(page) || Boolean(selection.finished)
  $('shelf-count').hidden = Boolean(page)
  $('sort-pick').hidden = Boolean(page) || Boolean(seriesGroup)
  // Adding books belongs to the library as a whole, so the button is on All books only (and on
  // the empty library). Elsewhere: drag books in, or Ctrl+O.
  const home = !query && !page && !selection.category && !selection.series && !selection.finished
  $('add-books').hidden = !home || !library.books.length
}

const renderNav = (tree = buildTree(library.books)) => {
  const nav = $('genre-nav')
  const focusedKey = nav.contains(document.activeElement) ? document.activeElement.dataset.key : null

  const link = (label, count, attrs, { icon, sub = false, active = false }) => {
    const button = el('button', `genre-link${sub ? ' sub' : ''}`)
    button.type = 'button'
    Object.assign(button.dataset, attrs)
    button.dataset.key = JSON.stringify(attrs)
    if (active) button.setAttribute('aria-current', 'true')
    // In the icon rail the name is hidden, so it moves into the tooltip and accessible name.
    if (sideCollapsed()) {
      button.title = `${label} (${count})`
      button.setAttribute('aria-label', `${label}, ${count} books`)
    }
    if (icon) button.append(iconSvg(icon))
    button.append(el('span', 'genre-name', label), el('span', 'genre-count', String(count)))
    return button
  }

  const pageOpen = selection.settings || selection.stats || selection.cards || selection.finished
  const items = [link('All books', library.books.length, { all: '' }, { icon: 'books', active: !selection.category && !pageOpen })]
  const finished = library.books.filter(b => isFinished(b.path)).length
  if (finished) items.push(link('Finished', finished, { finished: '' }, { icon: 'check', active: Boolean(selection.finished) }))
  for (const node of tree) {
    const group = el('div', 'nav-group')
    const row = el('div', 'nav-row')
    const open = expanded.has(node.name) && node.subs.size > 0
    if (node.subs.size) {
      const chevron = el('button', 'chevron')
      chevron.type = 'button'
      chevron.dataset.toggle = node.name
      chevron.setAttribute('aria-expanded', String(open))
      chevron.setAttribute('aria-label', `${open ? 'Collapse' : 'Expand'} ${node.name}`)
      chevron.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>'
      row.append(chevron)
    } else {
      row.append(el('span', 'chevron-space'))
    }
    row.append(link(node.name, node.books.length, { cat: node.name }, {
      icon: categoryIcon(node.name),
      active: selection.category === node.name && !selection.subcategory,
    }))
    group.append(row)
    if (open) {
      const subs = el('div', 'nav-subs')
      subs.setAttribute('role', 'group')
      for (const [sub, books] of node.subs) {
        subs.append(link(sub, books.length, { cat: node.name, sub }, {
          sub: true,
          active: selection.category === node.name && selection.subcategory === sub,
        }))
      }
      group.append(subs)
    }
    items.push(group)
  }
  nav.replaceChildren(...items)
  if (focusedKey) [...nav.querySelectorAll('.genre-link')].find(b => b.dataset.key === focusedKey)?.focus()
}

const navKeys = e => {
  const links = [...$('genre-nav').querySelectorAll('.genre-link')]
  const index = links.indexOf(document.activeElement)
  if (index === -1) return
  const current = links[index]
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    links[Math.min(links.length - 1, Math.max(0, index + (e.key === 'ArrowDown' ? 1 : -1)))].focus()
  } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && current.dataset.cat && !current.dataset.sub) {
    e.preventDefault()
    if ((e.key === 'ArrowRight') !== expanded.has(current.dataset.cat)) toggleExpanded(current.dataset.cat)
  }
}

const searchMatches = () =>
  library.books.filter(book => {
    const meta = getMeta(book.path)
    const haystack = [book.title, book.category, book.subcategory, meta.author, parseSeries(book.title)?.name, ...tagsOf(book)]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return query.split(/\s+/).every(word => haystack.includes(word))
  })

const renderSearch = (body, tree) => {
  const matches = new Set(searchMatches())
  if (!matches.size && query.length < 3) {
    body.append(emptyState('Nothing on the shelf matches that.', 'Search by title, author, category, subcategory, series or tag, or type three letters or more to search inside your books.'))
    return
  }
  for (const node of tree) {
    const books = node.books.filter(b => matches.has(b))
    if (books.length) body.append(section(node.name, books, { flat: true, icon: categoryIcon(node.name) }))
  }
  if (query.length >= 3) {
    const wrap = el('section', 'shelf-section text-results')
    wrap.id = 'text-results'
    const head = el('header', 'section-head')
    head.append(el('h2', null, 'Inside your books'), el('span', 'section-count text-status'))
    wrap.append(head, el('div', 'text-hits'))
    body.append(wrap)
    if (!matches.size) wrap.classList.add('only')
    runTextSearch()
  }
}

// Text matches from every indexed book, newest search wins.
let textRun = 0
let textTimer = 0
const runTextSearch = () => {
  clearTimeout(textTimer)
  const mine = ++textRun
  renderTextStatus()
  textTimer = setTimeout(async () => {
    const q = query
    let hits = []
    try {
      hits = await searchText(q, library.books)
    } catch (error) {
      console.warn('text search', error)
    }
    if (mine !== textRun || q !== query) return
    renderTextHits(hits, q)
  }, 220)
}

const renderTextStatus = (hitCount = null) => {
  const status = $('text-results')?.querySelector('.text-status')
  if (!status) return
  const { done, total } = indexProgress()
  const searched = done < total ? `Searched ${done} of ${total} books; the rest are still being read.` : ''
  status.textContent = [hitCount != null ? plural(hitCount, 'book') : '', searched].filter(Boolean).join(' · ')
}

const renderTextHits = (hits, q) => {
  const box = $('text-results')?.querySelector('.text-hits')
  if (!box) return
  const found = hits.map(h => ({ ...h, book: library.books.find(b => b.id === h.id) })).filter(h => h.book)
  renderTextStatus(found.length)
  if (!found.length) {
    box.replaceChildren(el('p', 'text-none', `No book mentions “${q}”.`))
    return
  }
  box.replaceChildren(...found.slice(0, 30).map(hit => {
    const item = el('article', 'text-hit')
    const head = el('header', 'text-hit-head')
    const title = el('button', 'text-hit-title', hit.book.title)
    title.type = 'button'
    title.dataset.textOpen = hit.book.path
    title.dataset.part = String(hit.matches[0]?.part ?? 0)
    head.append(title, el('span', 'text-hit-count', plural(hit.count, 'match')))
    item.append(head)
    for (const m of hit.matches) {
      const b = el('button', 'text-snippet')
      b.type = 'button'
      b.dataset.textOpen = hit.book.path
      b.dataset.part = String(m.part)
      b.append(m.before ? `…${m.before} ` : '', el('mark', null, m.found), m.after ? ` ${m.after}…` : '')
      const where = hit.book.format === 'pdf' ? `Page ${m.part + 1}` : null
      if (where) b.prepend(el('span', 'text-where', where))
      item.append(b)
    }
    return item
  }))
}

const section = (title, books, { goto = null, flat = false, variant = '', icon = null, keepOrder = false } = {}) => {
  const wrap = el('section', `shelf-section ${variant}`.trim())
  const head = el('header', 'section-head')
  const heading = el('h2')
  if (goto) {
    const button = el('button', 'section-link')
    button.type = 'button'
    button.dataset.goto = JSON.stringify(goto)
    if (icon) button.append(iconSvg(icon))
    button.append(el('span', null, title))
    heading.append(button)
  } else {
    heading.textContent = title
  }
  head.append(heading, el('span', 'section-count', String(books.length)))
  wrap.append(head, grid(books, { flat, keepOrder }))
  return wrap
}

// Sort by title, recently read, author or progress; series stacks keep their volume order.
// Sort by: a small menu in Lectio's style rather than the system dropdown.
const SORTS = [['title', 'Title'], ['recent', 'Recently read'], ['author', 'Author'], ['progress', 'Progress']]
const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>'

const sortMenu = () => document.querySelector('.sort-menu')

const closeSortMenu = ({ focus = false } = {}) => {
  sortMenu()?.remove()
  $('sort-btn').setAttribute('aria-expanded', 'false')
  if (focus) $('sort-btn').focus()
}

const openSortMenu = () => {
  const current = ui.sort ?? 'title'
  const list = el('div', 'sort-menu')
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-labelledby', 'sort-label')
  for (const [value, label] of SORTS) {
    const option = el('button', 'sort-opt')
    option.type = 'button'
    option.tabIndex = -1
    option.dataset.sort = value
    option.setAttribute('role', 'option')
    option.setAttribute('aria-selected', String(value === current))
    option.append(el('span', null, label))
    option.insertAdjacentHTML('beforeend', CHECK)
    list.append(option)
  }
  list.style.left = `${$('sort-btn').offsetLeft}px`
  $('sort-pick').append(list)
  $('sort-btn').setAttribute('aria-expanded', 'true')
  list.querySelector('[aria-selected="true"]').focus()
}

const chooseSort = value => {
  saveUi({ sort: value })
  $('sort-value').textContent = SORTS.find(([v]) => v === value)[1]
  closeSortMenu({ focus: true })
  render()
}

const initSortMenu = () => {
  $('sort-value').textContent = SORTS.find(([v]) => v === (ui.sort ?? 'title'))?.[1] ?? 'Title'
  $('sort-btn').addEventListener('click', () => (sortMenu() ? closeSortMenu() : openSortMenu()))
  $('sort-btn').addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      openSortMenu()
    }
  })
  $('sort-pick').addEventListener('click', e => {
    const option = e.target.closest('.sort-opt')
    if (option) chooseSort(option.dataset.sort)
  })
  $('sort-pick').addEventListener('keydown', e => {
    const list = sortMenu()
    if (!list?.contains(e.target)) return
    const options = [...list.querySelectorAll('.sort-opt')]
    const i = options.indexOf(e.target)
    const go = n => { e.preventDefault(); options[(n + options.length) % options.length].focus() }
    if (e.key === 'ArrowDown') go(i + 1)
    else if (e.key === 'ArrowUp') go(i - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(options.length - 1)
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSortMenu({ focus: true }) }
    else if (e.key === 'Tab') closeSortMenu()
  })
  // Clicking anywhere else, or the window losing focus, closes it.
  document.addEventListener('pointerdown', e => {
    if (sortMenu() && !$('sort-pick').contains(e.target)) closeSortMenu()
  })
  window.addEventListener('blur', () => sortMenu() && closeSortMenu())
}

const sortBooks = books => {
  const by = ui.sort ?? 'title'
  if (by === 'title') return books
  const opened = b => getProgress(b.path)?.openedAt ?? 0
  const author = b => (getMeta(b.path).author ?? '').toLowerCase()
  const title = (a, b) => a.title.localeCompare(b.title)
  return [...books].sort((a, b) => {
    if (by === 'recent') return opened(b) - opened(a) || title(a, b)
    if (by === 'progress') return readFraction(b.path) - readFraction(a.path) || opened(b) - opened(a) || title(a, b)
    // Books without a known author go last.
    return (author(a) ? 0 : 1) - (author(b) ? 0 : 1) || author(a).localeCompare(author(b)) || title(a, b)
  })
}

// Books sharing a series become one stacked card unless series grouping is switched off.
const grid = (items, { flat = false, keepOrder = false } = {}) => {
  const list = el('div', 'grid')
  let entries = items.map(item => (item.book ? item : { book: item }))
  if (!keepOrder && entries.every(e => e.volume == null)) {
    const order = sortBooks(entries.map(e => e.book))
    entries = order.map(book => ({ book }))
  }
  if (flat || !ui.groupSeries) {
    for (const entry of entries) list.append(bookCard(entry.book, entry.volume))
    return list
  }
  const groups = groupSeries(entries.map(e => e.book))
  const placed = new Set()
  for (const { book } of entries) {
    const key = parseSeries(book.title)?.name.toLowerCase()
    const group = key && groups.get(key)
    if (!group) {
      list.append(bookCard(book))
    } else if (!placed.has(key)) {
      placed.add(key)
      list.append(seriesCard(key, group))
    }
  }
  return list
}

const coverFor = book => {
  const cover = el('span', 'cover')
  cover.dataset.coverId = book.id
  cover.style.setProperty('--hue', hueOf(book.category ?? book.title))
  const placeholder = el('span', 'cover-ph')
  placeholder.append(el('span', 'ph-title', book.title), el('span', 'ph-format', book.format.toUpperCase()))
  cover.append(placeholder)
  const src = coverSrc(book)
  if (src) showCover(cover, src)
  else watchCover(cover, book)
  return cover
}

const bookCard = (book, volume) => {
  const button = el('button', 'book')
  button.type = 'button'
  button.dataset.path = book.path
  button.title = book.title

  const more = el('span', 'more-btn')
  more.tabIndex = 0
  more.setAttribute('role', 'button')
  more.setAttribute('aria-label', `Details for ${book.title}`)
  more.title = 'Category, tags and finished'
  more.dataset.path = book.path
  more.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18" cy="12" r="1.2"/></svg>'

  const status = readingStatus(book)
  const row = el('span', 'book-row')
  row.append(status, more)
  const title = el('span', 'book-title', volume != null ? `Book ${volume}` : book.title)

  if (status.classList.contains('book-progress')) button.append(coverFor(book), row, title)
  else button.append(coverFor(book), title, row)
  return button
}

const seriesCard = (key, group) => {
  const first = group.books[0].book
  const button = el('button', 'book series-card')
  button.type = 'button'
  button.dataset.series = key
  button.dataset.place = JSON.stringify({ category: categoryOf(first), subcategory: first.subcategory ?? undefined })
  button.title = `${group.name} series`

  const stack = el('span', 'stack')
  stack.append(coverFor(first))
  const started = group.books.filter(({ book }) => getProgress(book.path)?.openedAt).length
  const meta = el('span', 'book-meta', `${plural(group.books.length, 'book')}${started ? ` · ${started} started` : ''}`)
  button.append(stack, el('span', 'book-title', group.name), meta)
  return button
}

// Started books get a bar and percentage; unopened ones show the file details.
const readingStatus = book => {
  const progress = getProgress(book.path)
  if (!progress?.openedAt) {
    return el('span', 'book-meta', `${book.format.toUpperCase()} · ${formatSize(book.size)}`)
  }
  const read = readFraction(book.path)
  const percent = isFinished(book.path) ? 100 : Math.max(1, Math.round(read * 100))
  const row = el('span', 'book-progress')
  row.setAttribute('role', 'progressbar')
  row.setAttribute('aria-valuenow', String(percent))
  row.setAttribute('aria-valuemin', '0')
  row.setAttribute('aria-valuemax', '100')
  row.setAttribute('aria-label', 'Read')
  const track = el('span', 'track')
  const fill = el('span', 'fill')
  fill.style.setProperty('--p', percent / 100)
  track.append(fill)
  row.append(track, el('span', 'pct', percent === 100 ? 'Finished' : `${percent}%`))
  return row
}

// An empty library: add books, and see (or change) where they'll be kept.
const welcome = () => {
  const box = emptyState('Your library is empty',
    `Add books from anywhere on your computer, or drag them here. Lectio copies them into your library and sorts them by subject. It reads ${FORMATS}.`)
  const add = el('button', 'btn primary', 'Add books')
  add.type = 'button'
  add.addEventListener('click', () => addBooks())
  const where = el('p', 'empty-where')
  where.append(`Library location: ${library.root} `)
  const change = el('button', 'text-link', 'Change')
  change.type = 'button'
  change.addEventListener('click', async () => {
    const { chooseLibraryLocation } = await import('./settings.js')
    if (await chooseLibraryLocation(library)) refresh({ force: true })
  })
  where.append(change)
  box.append(add, where)
  return box
}

const emptyState = (title, detail) => {
  const box = el('div', 'empty')
  box.append(el('p', 'empty-title', title), el('p', 'empty-detail', detail))
  return box
}

// Auto-sorting: books added to the library (or dropped straight into its folder) get a category
// and subcategory. With a Groq key the AI sorts them, a batch at a time, choosing from the
// taxonomy and your own folders; without one (or if it fails) the offline classifier does.
// Books already inside a category folder are never moved, so manual choices always win.
let sorting = false
let sortAgain = false

const autoSort = async () => {
  if (sorting) {
    sortAgain = true
    return
  }
  const pending = library.books.filter(b => !b.category)
  if (!pending.length) return
  sorting = true
  const placed = []
  try {
    if (pending.length > 1) toast(`Sorting ${plural(pending.length, 'book')}…`, { stay: true })
    const plans = await planPlacements(pending)
    for (const book of pending) {
      const plan = plans.get(book.path)
      if (!plan) continue
      try {
        const newPath = await invoke('move_book', { path: book.path, category: plan.target.category, subcategory: plan.target.subcategory ?? null })
        renamePath(book.path, newPath)
        saveMeta(newPath, plan.meta)
        placed.push({ book, target: plan.target })
      } catch (error) {
        console.error('auto-sort failed', book.path, error)
      }
    }
  } finally {
    sorting = false
  }
  if (placed.length) toast(sortSummary(placed))
  await refresh({ force: true })
  if (sortAgain) {
    sortAgain = false
    autoSort()
  }
}

const sortSummary = placed => {
  const unsure = placed.filter(p => p.target.category === UNCATEGORISED)
  if (placed.length === 1) {
    const { book, target } = placed[0]
    return unsure.length
      ? `Couldn't place “${book.title}” with confidence. It's in Uncategorised.`
      : `Sorted “${book.title}” into ${[target.category, target.subcategory].filter(Boolean).join(' › ')}`
  }
  const sure = placed.length - unsure.length
  const categories = new Set(placed.filter(p => p.target.category !== UNCATEGORISED).map(p => p.target.category))
  const main = sure ? `Sorted ${plural(sure, 'book')} into ${categories.size} ${categories.size === 1 ? 'category' : 'categories'}.` : ''
  const rest = unsure.length ? ` ${plural(unsure.length, 'book')} couldn't be placed with confidence and ${unsure.length === 1 ? 'is' : 'are'} in Uncategorised.` : ''
  return (main + rest).trim()
}

const AI_BATCH = 8

// Where each pending book goes: path -> { target: { category, subcategory }, meta }.
const planPlacements = async pending => {
  const plans = new Map()
  const rest = []
  for (const book of pending) {
    const series = parseSeries(book.title)
    const sibling = series && library.books.find(b =>
      b !== book && b.category && b.category !== UNCATEGORISED &&
      parseSeries(b.title)?.name.toLowerCase() === series.name.toLowerCase())
    if (sibling) plans.set(book.path, { target: { category: sibling.category, subcategory: sibling.subcategory }, meta: { source: 'series', confidence: 1 } })
    else rest.push(book)
  }
  if (!rest.length) return plans

  const { extractInfo } = await import('./extract.js')
  const infos = []
  for (const book of rest) infos.push(await extractInfo(book).catch(() => ({ title: book.title })))
  const offline = infos.map(info => classify(info))

  const ai = await invoke('ai_key_status').catch(() => false)
  const suggested = ai ? await aiPlacements(rest, infos) : new Map()

  rest.forEach((book, i) => {
    const result = offline[i]
    const pick = suggested.get(i)
    const meta = { tags: result.tags, suggestions: result.suggestions, author: infos[i].author }
    if (pick) plans.set(book.path, { target: pick, meta: { ...meta, source: 'ai', confidence: 0.9 } })
    else plans.set(book.path, { target: result, meta: { ...meta, source: result.confident ? 'auto' : 'review', confidence: result.confidence } })
  })
  return plans
}

// The categories the AI may choose from: the taxonomy, plus folders you made yourself.
const sortOptions = () => {
  const own = new Map()
  for (const b of library.books) {
    if (!b.category || b.category === UNCATEGORISED) continue
    const subs = own.get(b.category) ?? new Set()
    if (b.subcategory) subs.add(b.subcategory)
    own.set(b.category, subs)
  }
  const lines = TAXONOMY.map(c => {
    const subs = new Set([...c.subs, ...(own.get(c.name) ?? [])])
    own.delete(c.name)
    return `${c.name}: ${[...subs].join(', ')}`
  })
  for (const [name, subs] of own) lines.push(`${name}: ${[...subs].join(', ')}`)
  return lines
}

const aiPlacements = async (books, infos) => {
  const out = new Map()
  const options = sortOptions()
  const known = new Map(options.map(line => {
    const [name, subs] = line.split(/:\s*/)
    return [name.toLowerCase(), { name, subs: (subs ?? '').split(', ').filter(Boolean) }]
  }))
  for (let at = 0; at < books.length; at += AI_BATCH) {
    const batch = infos.slice(at, at + AI_BATCH).map(info => ({
      title: String(info.title ?? '').slice(0, 200),
      author: String(info.author ?? '').slice(0, 120),
      subjects: [info.subject, ...(info.subjects ?? [])].flat().filter(Boolean).join('; ').slice(0, 300),
      contents: (info.toc ?? []).slice(0, 25).join('; ').slice(0, 900),
      opening: String(info.text ?? '').replace(/\s+/g, ' ').slice(0, 700),
    }))
    let answer
    try {
      answer = await invoke('ai_sort_books', { books: batch, options })
    } catch (error) {
      console.warn('AI sorting is unavailable; using the offline classifier.', error)
      return out
    }
    answer.forEach((pick, k) => {
      const category = known.get(String(pick?.category ?? '').toLowerCase())
      if (!category) return // not a category Lectio knows: the offline classifier decides
      const wanted = String(pick.subcategory ?? '').replace(/\s+/g, ' ').trim()
      const sub = category.subs.find(s => s.toLowerCase() === wanted.toLowerCase())
        ?? (wanted && wanted.length <= 60 && !/[\\/:*?"<>|]/.test(wanted) ? wanted : null)
      out.set(at + k, { category: category.name, subcategory: sub })
    })
  }
  return out
}

// Add books from anywhere on the computer: they're copied into the library, then sorted.
const BOOK_EXTENSIONS = ['pdf', 'epub', 'mobi', 'azw', 'azw3', 'fb2', 'fbz', 'cbz', 'txt']

export const addBooks = async paths => {
  if (!paths) {
    const picked = await openDialog({ multiple: true, title: 'Add books', filters: [{ name: 'Books', extensions: BOOK_EXTENSIONS }] }).catch(() => null)
    if (!picked) return
    paths = Array.isArray(picked) ? picked : [picked]
  }
  const books = paths.filter(p => BOOK_EXTENSIONS.includes(p.split('.').pop().toLowerCase()))
  if (!books.length) return toast(`Lectio can add ${FORMATS} files.`)
  toast(`Adding ${plural(books.length, 'book')}…`, { stay: true })
  try {
    const result = await invoke('import_books', { paths: books })
    if (result.skipped) toast(`${plural(result.skipped, 'book')} ${result.skipped === 1 ? 'was' : 'were'} already in your library.`)
    else if (!result.added.length) toast('No books were added.')
  } catch (error) {
    toast(`Couldn't add the books: ${String(error?.message ?? error)}`)
  }
  await refresh({ force: true })
}

// Books dragged onto the window from File Explorer are added the same way.
const watchDrops = () => {
  getCurrentWebview().onDragDropEvent(({ payload }) => {
    const inLibrary = !document.getElementById('library').hidden
    document.documentElement.classList.toggle('is-dropping', inLibrary && (payload.type === 'enter' || payload.type === 'over'))
    if (payload.type === 'drop' && inLibrary && payload.paths?.length) addBooks(payload.paths)
  }).catch(() => {})
}

let toastTimer
const toast = (message, { stay = false } = {}) => {
  const box = $('toast')
  box.textContent = message
  box.hidden = false
  clearTimeout(toastTimer)
  if (!stay) toastTimer = setTimeout(() => { box.hidden = true }, 5200)
}

// Category & tags dialog: searchable full taxonomy plus your own folders; typing a new name creates it.
let editing = null

const canonical = (value, options) => {
  const clean = value.replace(/\s+/g, ' ').trim()
  return options.find(o => o.toLowerCase() === clean.toLowerCase()) ?? clean
}

const categoryOptions = () => {
  const names = new Set(TAXONOMY.map(c => c.name))
  for (const book of library.books) if (book.category) names.add(book.category)
  names.add(UNCATEGORISED)
  return [...names].sort((a, b) => categoryRank(a) - categoryRank(b) || a.localeCompare(b))
}

const subOptions = category => {
  const names = new Set(findCategory(category)?.subs ?? [])
  for (const book of library.books) {
    if (book.subcategory && book.category?.toLowerCase() === category.toLowerCase()) names.add(book.subcategory)
  }
  return [...names].sort((a, b) => subcategoryRank(category, a) - subcategoryRank(category, b) || a.localeCompare(b))
}

const fillList = (id, values) => {
  $(id).replaceChildren(...values.map(v => Object.assign(document.createElement('option'), { value: v })))
}

const initMoveDialog = () => {
  $('move-cat').addEventListener('input', () => fillList('sub-options', subOptions(canonical($('move-cat').value, categoryOptions()))))
  $('move-suggest').addEventListener('click', e => {
    const chip = e.target.closest('[data-suggest]')
    if (!chip) return
    const { category, subcategory } = JSON.parse(chip.dataset.suggest)
    $('move-cat').value = category
    $('move-sub').value = subcategory ?? ''
    fillList('sub-options', subOptions(category))
  })
  $('move-form').addEventListener('submit', e => {
    if (e.submitter?.value !== 'save') return
    e.preventDefault()
    saveMove()
  })
  $('move-dialog').addEventListener('close', () => { editing = null })
  $('move-remove').addEventListener('click', () => removeBook(editing))
}

// Removing a book moves its file to the Recycle Bin, so it can be restored. Its reading
// position, highlights and notes are kept: restoring the file brings them back.
const removeBook = async book => {
  if (!book) return
  const answer = await message(
    `“${book.title}” will be removed from your library and moved to the Recycle Bin. You can restore it from there.`,
    { title: 'Remove book', kind: 'warning', buttons: { ok: 'Move to Recycle Bin', cancel: 'Cancel' } },
  ).catch(() => 'Cancel')
  if (!(answer === 'Ok' || answer === 'ok' || answer === 'Move to Recycle Bin')) return
  try {
    await invoke('remove_book', { path: book.path })
    $('move-dialog').close()
    toast(`Moved “${book.title}” to the Recycle Bin.`)
    await refresh({ force: true })
  } catch (error) {
    $('move-error').textContent = `Couldn't remove the book: ${String(error?.message ?? error)}`
  }
}

const openMoveDialog = book => {
  if (!book) return
  editing = book
  const meta = getMeta(book.path)
  $('move-book').textContent = book.title
  $('move-cat').value = book.category ?? ''
  $('move-sub').value = book.subcategory ?? ''
  $('move-tags').value = tagsOf(book).join(', ')
  $('move-finished').checked = isFinished(book.path)
  $('move-error').textContent = ''
  fillList('cat-options', categoryOptions())
  fillList('sub-options', subOptions(book.category ?? ''))

  const suggestions = (meta.suggestions ?? []).filter(s => s.category !== book.category || s.subcategory !== book.subcategory)
  const box = $('move-suggest')
  box.replaceChildren()
  if (suggestions.length) {
    box.append(el('span', 'suggest-label', 'Suggested'))
    for (const s of suggestions) {
      const chip = el('button', 'suggest-chip', s.label ?? [s.category, s.subcategory].filter(Boolean).join(' › '))
      chip.type = 'button'
      chip.dataset.suggest = JSON.stringify(s)
      box.append(chip)
    }
  }
  box.hidden = !suggestions.length
  $('move-dialog').showModal()
  $('move-cat').focus()
}

const saveMove = async () => {
  const book = editing
  if (!book) return
  const category = canonical($('move-cat').value, categoryOptions())
  const subRaw = $('move-sub').value.trim()
  const subcategory = subRaw ? canonical(subRaw, subOptions(category)) : null
  if (!category) {
    $('move-error').textContent = 'Choose a category.'
    return
  }

  const tags = [...new Set($('move-tags').value.split(',').map(t => t.trim()).filter(Boolean))]
  const autoTags = new Set([...(getMeta(book.path).tags ?? []), ...(titleTags.get(book.path) ?? [])])
  const userTags = tags.filter(t => !autoTags.has(t))
  const removed = [...autoTags].filter(t => !tags.includes(t))

  try {
    let path = book.path
    if (category !== book.category || (subcategory ?? null) !== (book.subcategory ?? null)) {
      path = await invoke('move_book', { path: book.path, category, subcategory })
      renamePath(book.path, path)
    }
    if ($('move-finished').checked !== isFinished(path)) setFinished(path, $('move-finished').checked)
    saveMeta(path, {
      source: 'manual',
      userTags,
      tags: (getMeta(path).tags ?? []).filter(t => !removed.includes(t)),
    })
    titleTags.set(path, (titleTags.get(book.path) ?? []).filter(t => !removed.includes(t)))
    $('move-dialog').close()
    await refresh({ force: true })
  } catch (error) {
    $('move-error').textContent = String(error)
  }
}

// ---- Reading stats ----

const minutes = ms => Math.round(ms / 60000)
const formatTime = ms => {
  const m = minutes(ms)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`
}

const daysBack = n => {
  const out = []
  const d = new Date()
  for (let i = 0; i < n; i++) {
    out.unshift(dayKey(d))
    d.setDate(d.getDate() - 1)
  }
  return out
}

// Days in a row with at least a minute of reading, counting today only once you've read today.
export const readingStreak = (days, today = new Date()) => {
  const d = new Date(today)
  if (!((days[dayKey(d)]?.ms ?? 0) >= 60000)) d.setDate(d.getDate() - 1)
  let streak = 0
  while ((days[dayKey(d)]?.ms ?? 0) >= 60000) {
    streak++
    d.setDate(d.getDate() - 1)
  }
  return streak
}

const renderStats = body => {
  const { days, books } = readingStats()
  const week = daysBack(7)
  const fortnight = daysBack(14)
  const sum = keys => keys.reduce((t, k) => t + (days[k]?.ms ?? 0), 0)
  const allTime = Object.values(days).reduce((t, d) => t + d.ms, 0)
  const pagesWeek = week.reduce((t, k) => t + (days[k]?.pages ?? 0), 0)
  const streak = readingStreak(days)

  const wrap = el('div', 'stats')
  const figures = el('dl', 'stat-figures')
  for (const [label, value, note] of [
    ['Today', formatTime(days[dayKey()]?.ms ?? 0), `${days[dayKey()]?.pages ?? 0} pages`],
    ['Last 7 days', formatTime(sum(week)), `${pagesWeek} pages`],
    ['Streak', plural(streak, 'day'), streak ? 'in a row' : 'Read a minute today to start one'],
    ['All time', formatTime(allTime), plural(Object.keys(days).filter(k => days[k].ms >= 60000).length, 'reading day')],
  ]) {
    const item = el('div', 'stat')
    item.append(el('dt', null, label), el('dd', 'stat-value', value), el('dd', 'stat-note', note))
    figures.append(item)
  }
  wrap.append(figures)

  // Minutes per day for the last two weeks.
  const chart = el('section', 'stat-chart')
  chart.append(el('h2', 'stat-title', 'Minutes read, last 14 days'))
  const max = Math.max(30, ...fortnight.map(k => minutes(days[k]?.ms ?? 0)))
  const bars = el('ol', 'bars')
  bars.setAttribute('aria-label', 'Minutes read per day')
  for (const k of fortnight) {
    const m = minutes(days[k]?.ms ?? 0)
    const date = new Date(`${k}T12:00:00`)
    const li = el('li', 'bar')
    li.title = `${date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}: ${m} min`
    const fill = el('span', 'bar-fill')
    fill.style.setProperty('--h', String(m / max))
    if (k === dayKey()) li.classList.add('today')
    li.append(el('span', 'bar-value', m ? String(m) : ''), fill, el('span', 'bar-day', date.toLocaleDateString('en-GB', { weekday: 'narrow' })))
    bars.append(li)
  }
  chart.append(bars)
  wrap.append(chart)

  const ranked = Object.entries(books)
    .map(([path, b]) => ({ path, ...b, book: byPath.get(path) }))
    .filter(b => b.ms >= 60000)
    .sort((a, b) => b.ms - a.ms)
  const list = el('section', 'stat-books')
  list.append(el('h2', 'stat-title', 'Time per book'))
  if (!ranked.length) {
    list.append(el('p', 'stat-empty', 'Open a book and read for a minute or two; your time shows up here.'))
  } else {
    const table = el('ol', 'stat-rows')
    for (const b of ranked.slice(0, 30)) {
      const row = el('li', 'stat-row')
      const name = b.book?.title ?? b.path.split(/[\\/]/).pop().replace(/\.[^.]+$/, '')
      row.append(el('span', 'stat-book', name), el('span', 'stat-pages', `${b.pages} pages`), el('span', 'stat-time', formatTime(b.ms)))
      table.append(row)
    }
    list.append(table)
  }
  wrap.append(list)
  body.append(wrap)
}

// ---- Flashcards ----

let review = null // { queue: [{ path, id }], revealed }

const cardsNow = () => {
  const out = []
  for (const [path, list] of Object.entries(allHighlights())) {
    for (const h of list) if (h.card) out.push({ path, h })
  }
  return out
}

const syncDue = () => {
  const due = cardsNow().filter(c => isDue(c.h.card)).length
  const badge = $('cards-due')
  badge.hidden = !due
  badge.textContent = String(due)
  $('open-cards').title = due ? `Flashcards: ${plural(due, 'card')} due` : 'Flashcards'
}

const bookTitleOf = path => byPath.get(path)?.title ?? path.split(/[\\/]/).pop().replace(/\.[^.]+$/, '')

const renderCards = body => {
  const all = cardsNow()
  const now = Date.now()
  const due = all.filter(c => isDue(c.h.card, now)).sort((a, b) => a.h.card.due - b.h.card.due)
  if (!review || !review.queue.length) review = { queue: due.map(c => ({ path: c.path, id: c.h.id })), revealed: false }

  const wrap = el('div', 'cards')
  if (!all.length) {
    wrap.append(emptyState('No flashcards yet.', 'In a book, open Contents › Highlights and press the card button on a highlight. Your note becomes the question; without one, the key words of the passage are hidden.'))
    body.append(wrap)
    return
  }
  const current = review.queue.map(q => all.find(c => c.path === q.path && c.h.id === q.id)).find(Boolean)
  wrap.append(el('p', 'cards-sum', `${plural(all.length, 'card')} · ${due.length ? `${due.length} due now` : 'none due'}`))
  if (!current) {
    const next = all.map(c => c.h.card.due).sort((a, b) => a - b)[0]
    wrap.append(emptyState('All caught up.', `The next card is due in ${describeGap(Math.max(0, next - now))}.`))
    body.append(wrap)
    return
  }
  const front = cardFront(current.h)
  const card = el('article', 'flashcard')
  card.dataset.card = current.h.id
  card.append(el('p', 'card-source', [bookTitleOf(current.path), current.h.label].filter(Boolean).join(' · ')))
  card.append(el('p', `card-front ${front.kind}`, front.text))
  if (front.kind === 'recall') card.querySelector('.card-front').prepend(el('span', 'card-ask', 'Do you remember what this means? '))
  if (review.revealed) {
    const back = el('div', 'card-back')
    back.append(el('blockquote', 'card-quote', current.h.text))
    if (front.kind !== 'question' && current.h.note?.trim()) back.append(el('p', 'card-note', current.h.note.trim()))
    card.append(back)
    const grades = el('div', 'card-grades')
    GRADES.forEach((label, grade) => {
      const next = schedule(current.h.card, grade, now)
      const b = el('button', `btn grade g${grade}`)
      b.type = 'button'
      b.dataset.grade = String(grade)
      b.append(el('span', 'grade-name', label), el('span', 'grade-gap', describeGap(next.due - now)))
      grades.append(b)
    })
    card.append(grades)
  } else {
    const show = el('button', 'btn primary card-show', 'Show answer')
    show.type = 'button'
    show.dataset.reveal = ''
    card.append(show)
  }
  wrap.append(card)
  body.append(wrap)
  wrap.querySelector('.card-show, .grade.g2')?.focus({ preventScroll: true })
}

const revealCard = () => {
  if (!review) return
  review.revealed = true
  render()
}

const gradeCard = grade => {
  const q = review?.queue[0]
  if (!q) return
  const h = allHighlights()[q.path]?.find(x => x.id === q.id)
  if (h?.card) updateHighlight(q.path, q.id, { card: schedule(h.card, grade) })
  review.queue.shift()
  // Again: see it once more at the end of this session.
  if (grade === 0) review.queue.push(q)
  review.revealed = false
  render()
}
