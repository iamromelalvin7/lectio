import { invoke } from '@tauri-apps/api/core'
import { coverSrc, resetCoverQueue, showCover, watchCover } from './covers.js'
import { classify, extractTags } from './classify.js'
import { onThemeChange } from './appearance.js'
import { refreshThemeGroup, renderSettings } from './settings.js'
import { groupSeries, parseSeries } from './series.js'
import { getMeta, getProgress, recentPaths, renamePath, saveMeta, saveUi, ui } from './store.js'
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

  $('search').addEventListener('input', e => {
    query = e.target.value.trim().toLowerCase()
    render()
  })

  $('genre-nav').addEventListener('click', e => {
    const chevron = e.target.closest('[data-toggle]')
    if (chevron) return toggleExpanded(chevron.dataset.toggle)
    const link = e.target.closest('[data-cat], [data-all]')
    if (!link) return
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

export const showSettings = () => select({ settings: true })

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

  const body = $('shelf-body')
  body.replaceChildren()
  const settingsOpen = Boolean(selection.settings) && !query
  $('open-settings').toggleAttribute('aria-current', settingsOpen)
  $('shelf').classList.toggle('is-settings', settingsOpen)
  if (settingsOpen) return renderSettings(body, { root: library.root })

  if (!library.exists) {
    body.append(emptyState('There is no Book Library folder yet.',
      'Create a folder named “Book Library” on your Desktop and drop books into it. Lectio sorts them into categories for you.'))
    return
  }
  if (!library.books.length) {
    body.append(emptyState('Your library is empty.',
      `Drop ${FORMATS} files into ${library.root}. Lectio sorts each one into a category and subcategory.`))
    return
  }

  if (query) return renderSearch(body, tree)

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
    .filter(book => book && readFraction(book.path) < 0.995)
    .slice(0, 6)
  if (recent.length) body.append(section('Continue reading', recent, { flat: true, variant: 'recent' }))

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
  if (query) title = `“${query}”`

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
  const count = query ? searchMatches().length : seriesGroup ? seriesGroup.books.length : scopeBooks().length
  $('shelf-count').textContent = plural(count, 'book')
  $('group-toggle').setAttribute('aria-pressed', String(ui.groupSeries))
  $('group-toggle').hidden = Boolean(seriesGroup) || (selection.settings && !query)
  $('shelf-count').hidden = Boolean(selection.settings) && !query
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

  const items = [link('All books', library.books.length, { all: '' }, { icon: 'books', active: !selection.category && !selection.settings })]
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
  if (!matches.size) {
    body.append(emptyState('Nothing on the shelf matches that.', 'Search by title, author, category, subcategory, series or tag.'))
    return
  }
  for (const node of tree) {
    const books = node.books.filter(b => matches.has(b))
    if (books.length) body.append(section(node.name, books, { flat: true, icon: categoryIcon(node.name) }))
  }
}

const section = (title, books, { goto = null, flat = false, variant = '', icon = null } = {}) => {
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
  wrap.append(head, grid(books, { flat }))
  return wrap
}

// Books sharing a series become one stacked card unless series grouping is switched off.
const grid = (items, { flat = false } = {}) => {
  const list = el('div', 'grid')
  const entries = items.map(item => (item.book ? item : { book: item }))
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
  more.setAttribute('aria-label', `Category and tags for ${book.title}`)
  more.title = 'Category and tags'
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
  const percent = read >= 0.995 ? 100 : Math.max(1, Math.round(read * 100))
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

const emptyState = (title, detail) => {
  const box = el('div', 'empty')
  box.append(el('p', 'empty-title', title), el('p', 'empty-detail', detail))
  return box
}

// Auto-sorting: books dropped straight into Book Library get a category and subcategory.
// Books already inside a category folder are never moved, so manual choices always win.
let sorting = false

const autoSort = async () => {
  if (sorting) return
  const pending = library.books.filter(b => !b.category)
  if (!pending.length) return
  sorting = true
  try {
    for (const book of pending) {
      try {
        const placed = await placeNewBook(book)
        toast(placed.category === UNCATEGORISED
          ? `Couldn't place “${book.title}” with confidence. It's in Uncategorised.`
          : `Sorted “${book.title}” into ${[placed.category, placed.subcategory].filter(Boolean).join(' › ')}`)
      } catch (error) {
        console.error('auto-sort failed', book.path, error)
      }
    }
  } finally {
    sorting = false
  }
  await refresh({ force: true })
}

const placeNewBook = async book => {
  const series = parseSeries(book.title)
  const sibling = series && library.books.find(b =>
    b !== book && b.category && b.category !== UNCATEGORISED &&
    parseSeries(b.title)?.name.toLowerCase() === series.name.toLowerCase())

  let target
  let meta
  if (sibling) {
    target = { category: sibling.category, subcategory: sibling.subcategory }
    meta = { source: 'series', confidence: 1 }
  } else {
    const { extractInfo } = await import('./extract.js')
    const info = await extractInfo(book).catch(() => ({ title: book.title }))
    const result = classify(info)
    target = result
    meta = {
      source: result.confident ? 'auto' : 'review',
      confidence: result.confidence,
      tags: result.tags,
      suggestions: result.suggestions,
      author: info.author,
    }
  }

  const newPath = await invoke('move_book', { path: book.path, category: target.category, subcategory: target.subcategory ?? null })
  renamePath(book.path, newPath)
  saveMeta(newPath, meta)
  return target
}

let toastTimer
const toast = message => {
  const box = $('toast')
  box.textContent = message
  box.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { box.hidden = true }, 4200)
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
}

const openMoveDialog = book => {
  if (!book) return
  editing = book
  const meta = getMeta(book.path)
  $('move-book').textContent = book.title
  $('move-cat').value = book.category ?? ''
  $('move-sub').value = book.subcategory ?? ''
  $('move-tags').value = tagsOf(book).join(', ')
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
