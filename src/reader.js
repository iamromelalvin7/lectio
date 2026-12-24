import { convertFileSrc } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { openUrl } from '@tauri-apps/plugin-opener'
import { THEMES, onThemeChange, setTheme as setAppTheme } from './appearance.js'
import { closeLookup, hideMenu, initLookup, isLookupOpen, onSelection, outsideClick } from './lookup.js'
import { flush, getHighlights, getProgress, saveHighlights, saveProgress, saveSettings, settings } from './store.js'
import { HIGHLIGHT_COLORS } from './highlights.js'

const $ = id => document.getElementById(id)
const FONT_MIN = 10
const FONT_MAX = 48
const FONT_DEFAULT = 18

let engine = null
let book = null
let openRun = 0
let onClose = () => {}
let sliderHeld = false
let lastQuery = ''
let pages = 0

const el = (tag, className, text) => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

const openExternal = url => openUrl(url).catch(console.error)

let onOpenSettings = () => {}

export const initReader = (close, openSettings) => {
  onClose = close
  onOpenSettings = openSettings

  $('r-back').addEventListener('click', () => onClose())
  $('r-toc').addEventListener('click', () => togglePanel('toc'))
  document.addEventListener('pointerdown', e => closeTocOutside(e.target))
  $('r-search').addEventListener('click', () => togglePanel('search'))
  $('r-full').addEventListener('click', toggleFullscreen)
  initImmersive()
  initLookup({ title: () => book?.title ?? '', onOpen: () => togglePanel('search', false), openSettings: () => onOpenSettings(),
    // On highlighted text the colour dots recolour it; elsewhere they add a new highlight.
    highlight: (color, chosen) => {
      if (!chosen.highlightId) return engine?.addHighlight?.(color)
      for (const id of chosen.highlightIds?.length ? chosen.highlightIds : [chosen.highlightId]) engine?.recolorHighlight?.(id, color)
      engine?.clearSelection?.()
    },
    removeHighlight: ids => {
      for (const id of ids) engine?.removeHighlight?.(id)
      engine?.clearSelection?.()
    },
  })
  $('tab-toc').addEventListener('click', () => showTab('toc'))
  $('tab-hl').addEventListener('click', () => showTab('hl'))
  $('hl-list').addEventListener('click', e => {
    const remove = e.target.closest('[data-hl-remove]')
    if (remove) return engine?.removeHighlight?.(remove.dataset.hlRemove)
    const item = e.target.closest('[data-hl]')
    if (!item || !engine) return
    const h = engine.highlights().find(x => x.id === item.dataset.hl)
    if (h) engine.goToHighlight(h)
    togglePanel('toc', false)
  })

  // The wheel works anywhere over the book, not only over the text: margins, the space around
  // PDF pages and the fullscreen edge strips all pass it on to the open book.
  $('reader').addEventListener('wheel', e => {
    if (!engine || e.target.closest('.r-bar, .r-foot, .panel')) return
    if (engine.ownsWheel?.(e.target)) return
    e.preventDefault()
    engine.wheel?.(e)
  }, { passive: false })

  // One size control for every book: text size in ebooks, zoom in PDFs.
  $('font-up').addEventListener('click', () => changeSize(1))
  $('font-down').addEventListener('click', () => changeSize(-1))
  // The size number is a field: type any size (or zoom % in PDFs), or scroll / use the arrow
  // keys over it to go up and down one at a time.
  const sizeField = $('font-size')
  sizeField.addEventListener('focus', () => sizeField.select())
  sizeField.addEventListener('input', () => { sizeEdited = true })
  sizeField.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); applyTypedSize(); engine?.focus() }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); sizeEdited = false; showSize(); engine?.focus() }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); changeSize(e.key === 'ArrowUp' ? 1 : -1); sizeField.select() }
  })
  sizeField.addEventListener('blur', applyTypedSize)
  sizeField.addEventListener('wheel', e => {
    e.preventDefault()
    e.stopPropagation()
    changeSize(e.deltaY < 0 ? 1 : -1)
  }, { passive: false })

  for (const button of document.querySelectorAll('[data-set-layout]')) {
    button.addEventListener('click', () => setLayout(button.dataset.setLayout))
  }
  markLayout()

  // One swatch per app theme; picking one here changes the whole app, not just the page.
  for (const t of THEMES) {
    const swatch = el('button', 'swatch')
    swatch.type = 'button'
    swatch.setAttribute('role', 'radio')
    swatch.dataset.setTheme = t.id
    swatch.dataset.dark = String(t.dark)
    swatch.title = t.name
    swatch.setAttribute('aria-label', t.name)
    swatch.style.background = t.swatch
    $('theme-swatches').append(swatch)
    swatch.addEventListener('click', () => setTheme(t.id))
  }

  // Toolbar clicks hand focus back to the page so arrow keys and scrolling keep working.
  document.querySelector('.r-bar').addEventListener('click', e => {
    if (e.target.closest('#r-search, #r-toc')) return
    if (e.target.closest('button')) engine?.focus()
  })

  const slider = $('r-slider')
  slider.addEventListener('pointerdown', () => { sliderHeld = true })
  slider.addEventListener('input', () => previewPosition(Number(slider.value)))
  slider.addEventListener('change', () => {
    sliderHeld = false
    engine?.goToFraction(Number(slider.value))
    engine?.focus()
  })

  $('toc-list').addEventListener('click', e => {
    const item = e.target.closest('[data-toc]')
    if (!item || !engine) return
    engine.goToToc(tocTargets[Number(item.dataset.toc)])
    togglePanel('toc', false)
    engine.focus()
  })

  $('search-form').addEventListener('submit', e => {
    e.preventDefault()
    runSearch()
  })
  $('search-input').addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.shiftKey && engine?.kind === 'pdf') {
      e.preventDefault()
      engine.searchPrev()
    }
  })
  $('find-next').addEventListener('click', () => engine?.searchNext?.())
  $('find-prev').addEventListener('click', () => engine?.searchPrev?.())
  $('search-results').addEventListener('click', e => {
    const item = e.target.closest('[data-cfi]')
    if (item) engine?.goToResult(item.dataset.cfi)
  })

  document.addEventListener('keydown', handleKey)
  applyTheme()
}

export const openBook = async next => {
  const run = ++openRun
  book = next
  pages = 0
  lastQuery = ''

  $('r-title').textContent = book.title
  $('r-chapter').textContent = ''
  $('r-pos').replaceChildren()
  $('r-slider').value = 0
  markLayout()
  $('font-size').value = book.format === 'pdf' ? '' : settings.fontSize
  $('font-size').setAttribute('aria-label', book.format === 'pdf' ? 'Zoom percentage' : 'Text size')
  togglePanel('toc', false)
  togglePanel('search', false)
  resetSearchUI()
  syncImmersive()
  renderToc([])
  showMessage('Opening…')

  const options = {
    url: convertFileSrc(book.path),
    book,
    saved: getProgress(book.path),
    settings,
    onProgress: progress => run === openRun && updateProgress(progress),
    onSearchStatus: text => run === openRun && ($('search-status').textContent = text),
    onKey: handleKey,
    onSelect: selection => run === openRun && onSelection(selection),
    // Clicks inside an ebook happen in its own frame, so the engine reports them here.
    highlights: getHighlights(book.path),
    onHighlightsChange: list => {
      if (run !== openRun) return
      saveHighlights(book.path, list)
      renderHighlights(list)
    },
    onPointerDown: () => {
      outsideClick()
      closeTocOutside(null)
    },
    openExternal,
  }

  try {
    const module = book.format === 'pdf' ? await import('./readers/pdf.js') : await import('./readers/ebook.js')
    const create = module.createPdfEngine ?? module.createEbookEngine
    const created = await create($('r-stage'), options)
    if (run !== openRun) return created.destroy()
    engine = created
    renderToc(engine.toc)
    renderHighlights(engine.highlights())
  } catch (error) {
    if (run !== openRun) return
    console.error(error)
    showMessage('This book could not be opened.', error?.message ?? String(error))
  }
}

export const closeBook = async () => {
  openRun++
  flush()
  const closing = engine
  engine = null
  book = null
  hideMenu()
  closeLookup()
  togglePanel('toc', false)
  togglePanel('search', false)
  if (await getCurrentWindow().isFullscreen()) await getCurrentWindow().setFullscreen(false)
  syncImmersive()
  await closing?.destroy()
  $('r-stage').replaceChildren()
}

const showMessage = (title, detail) => {
  const box = el('div', 'r-message')
  box.append(el('p', 'r-message-title', title))
  if (detail) box.append(el('p', 'r-message-detail', detail))
  $('r-stage').replaceChildren(box)
}

const updateProgress = progress => {
  saveProgress(book.path, { ...progress.save, fraction: progress.fraction, read: progress.read ?? progress.fraction })
  if (!sliderHeld) $('r-slider').value = progress.fraction

  if (progress.chapter != null) $('r-chapter').textContent = progress.chapter
  if (progress.zoom && document.activeElement !== $('font-size')) $('font-size').value = progress.zoom
  if (progress.pages) {
    pages = progress.pages
    renderPageInput(progress.page, progress.read ?? progress.fraction, progress.lastPage ?? progress.pages)
  } else {
    pages = 0
    $('r-pos').textContent = `${Math.round(progress.fraction * 100)}%`
  }
}

// Type any page and press Enter. PDFs use their pages; ebooks use printed page numbers when the
// book has them, otherwise even page-sized sections of the text.
const renderPageInput = (page, fraction, lastPage) => {
  let input = $('page-input')
  if (!input) {
    input = el('input', 'page-input')
    input.id = 'page-input'
    input.inputMode = 'numeric'
    input.setAttribute('aria-label', 'Page number')
    input.addEventListener('focus', () => input.select())
    input.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return
      const typed = input.value.trim()
      if (typed) engine?.goToPage(typed)
      engine?.focus()
    })
    input.addEventListener('blur', () => { input.value = input.dataset.page })
    $('r-pos').replaceChildren(el('span', 'page-word', 'Page'), input, el('span', 'page-total'), el('span', 'page-pct'))
  }
  $('r-pos').querySelector('.page-total').textContent = `of ${lastPage}`
  $('r-pos').querySelector('.page-pct').textContent = `${Math.max(1, Math.round(fraction * 100))}%`
  input.dataset.page = page
  if (document.activeElement !== input) input.value = page
}

const previewPosition = fraction => {
  if (pages) {
    const input = $('page-input')
    if (input) input.value = Math.round(fraction * (pages - 1)) + 1
  } else {
    $('r-pos').textContent = `${Math.round(fraction * 100)}%`
  }
}

// The contents panel closes on any click outside it, like the Define/Explain panel.
const closeTocOutside = target => {
  if ($('toc-panel').hidden || target?.closest?.('#toc-panel, #r-toc')) return
  togglePanel('toc', false)
}

// The contents panel has two tabs: the book's contents and your highlights in it.
const showTab = tab => {
  $('tab-toc').setAttribute('aria-selected', String(tab === 'toc'))
  $('tab-hl').setAttribute('aria-selected', String(tab === 'hl'))
  $('toc-list').hidden = tab !== 'toc'
  $('hl-list').hidden = tab !== 'hl'
}

const renderHighlights = list => {
  $('hl-count').textContent = list.length ? String(list.length) : ''
  if (!list.length) {
    $('hl-list').replaceChildren(el('p', 'panel-empty', 'Select text in the book and pick a colour to highlight it.'))
    return
  }
  const ol = el('ol')
  for (const h of list) {
    const li = el('li')
    const button = el('button', 'hl-item')
    button.type = 'button'
    button.dataset.hl = h.id
    button.style.setProperty('--hl', HIGHLIGHT_COLORS[h.color] ?? HIGHLIGHT_COLORS.yellow)
    button.append(el('span', 'hl-text', h.text))
    if (h.label) button.append(el('span', 'hl-where', h.label))
    const remove = el('button', 'hl-remove')
    remove.type = 'button'
    remove.dataset.hlRemove = h.id
    remove.title = 'Remove highlight'
    remove.setAttribute('aria-label', 'Remove highlight')
    remove.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>'
    li.className = 'hl-row'
    li.append(button, remove)
    ol.append(li)
  }
  $('hl-list').replaceChildren(ol)
}

let tocTargets = []
const renderToc = items => {
  tocTargets = []
  const build = list => {
    const ol = el('ol')
    for (const item of list) {
      const li = el('li')
      const button = el('button', 'toc-item', item.label)
      button.type = 'button'
      button.dataset.toc = tocTargets.push(item.target) - 1
      li.append(button)
      if (item.subitems?.length) li.append(build(item.subitems))
      ol.append(li)
    }
    return ol
  }
  const list = $('toc-list')
  list.replaceChildren(items.length ? build(items) : el('p', 'panel-empty', 'This book has no table of contents.'))
}

const togglePanel = (name, force) => {
  const panel = $(name === 'toc' ? 'toc-panel' : 'search-panel')
  const button = $(name === 'toc' ? 'r-toc' : 'r-search')
  const open = force ?? panel.hidden
  panel.hidden = !open
  button.setAttribute('aria-pressed', String(open))
  if (name === 'search' && open) closeLookup()
  if (name === 'search') {
    if (open) {
      $('search-input').focus()
      $('search-input').select()
    } else if (engine) {
      engine.clearSearch()
      resetSearchUI()
    }
  }
}

const resetSearchUI = () => {
  lastQuery = ''
  $('search-input').value = ''
  $('search-status').textContent = ''
  $('search-results').replaceChildren()
  $('find-nav').hidden = true
}

const runSearch = () => {
  const query = $('search-input').value.trim()
  if (!engine || !query) return
  if (engine.kind === 'pdf') {
    $('find-nav').hidden = false
    if (query === lastQuery) engine.searchNext()
    else engine.search(query)
  } else if (query !== lastQuery) {
    $('search-results').replaceChildren()
    engine.search(query, renderResults)
  }
  lastQuery = query
}

const renderResults = results => {
  const list = $('search-results')
  for (const result of results.slice(list.childElementCount)) {
    const li = el('li')
    const button = el('button', 'result')
    button.type = 'button'
    button.dataset.cfi = result.cfi
    if (result.chapter) button.append(el('span', 'result-chapter', result.chapter))
    const excerpt = el('span', 'result-excerpt')
    excerpt.append(result.excerpt.pre, el('mark', null, result.excerpt.match), result.excerpt.post)
    button.append(excerpt)
    li.append(button)
    list.append(li)
  }
}

const applyTheme = () => {
  $('reader').dataset.theme = settings.theme
  for (const swatch of document.querySelectorAll('[data-set-theme]')) {
    swatch.setAttribute('aria-checked', String(swatch.dataset.setTheme === settings.theme))
  }
}

// PDFs and ebooks remember their layouts separately: PDFs default to scrolling, ebooks to two pages.
const layoutKey = () => (book?.format === 'pdf' ? 'pdfLayout' : 'layout')
const currentLayout = () => settings[layoutKey()] ?? (book?.format === 'pdf' ? 'scroll' : 'spread')

const markLayout = () => {
  for (const button of document.querySelectorAll('[data-set-layout]')) {
    button.setAttribute('aria-checked', String(button.dataset.setLayout === currentLayout()))
  }
}

const setLayout = layout => {
  saveSettings({ [layoutKey()]: layout })
  markLayout()
  engine?.setLayout?.(layout)
}

// The theme can also change from the library's sun/moon button or Settings; follow it either way.
onThemeChange(t => {
  applyTheme()
  engine?.setTheme?.(t.id)
})

const setTheme = theme => {
  setAppTheme(theme)
}

// delta 0 resets: default text size in ebooks, fit-to-screen in PDFs.
const changeSize = delta => {
  if (book?.format === 'pdf') {
    if (!engine) return
    if (delta > 0) engine.zoomIn()
    else if (delta < 0) engine.zoomOut()
    else engine.zoomFit()
    return
  }
  setFontSize(delta === 0 ? FONT_DEFAULT : settings.fontSize + delta)
}

const setFontSize = size => {
  const fontSize = Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(size)))
  saveSettings({ fontSize })
  $('font-size').value = fontSize
  engine?.setFontSize?.(fontSize)
}

// Put the field back to the current size or zoom (after Esc, or a value that isn't a number).
const showSize = () => {
  if (book?.format === 'pdf') $('font-size').value = engine?.zoomLabel?.() ?? $('font-size').value
  else $('font-size').value = settings.fontSize
}

// Only what you typed is applied: leaving the field untouched (or closing the book) changes nothing.
let sizeEdited = false
const applyTypedSize = () => {
  if (!sizeEdited) return
  sizeEdited = false
  const typed = parseFloat($('font-size').value.replace(',', '.'))
  if (!Number.isFinite(typed)) return showSize()
  if (book?.format === 'pdf') {
    const label = engine?.setZoom?.(typed)
    if (label) $('font-size').value = label
  } else setFontSize(typed)
}

const toggleFullscreen = async () => {
  const win = getCurrentWindow()
  await win.setFullscreen(!(await win.isFullscreen()))
  syncImmersive()
}

// In fullscreen the toolbar and footer hide 1s after the pointer leaves them, and come back
// when it reaches the top or bottom edge. They stay up while a panel is open or they hold focus.
const HIDE_DELAY = 1000
let hideTimer = 0

const chromeBusy = () => {
  const reader = $('reader')
  return sliderHeld ||
    !$('toc-panel').hidden || !$('search-panel').hidden || isLookupOpen() ||
    reader.querySelector('.r-bar:hover, .r-foot:hover') ||
    // Keyboard focus only: a button keeps focus after a mouse click, which shouldn't pin the bars.
    reader.querySelector('.r-bar :focus-visible, .r-foot :focus-visible')
}

const showChrome = () => {
  clearTimeout(hideTimer)
  $('reader').classList.add('chrome-shown')
  scheduleHide()
}

const scheduleHide = () => {
  clearTimeout(hideTimer)
  if (!$('reader').classList.contains('immersive')) return
  hideTimer = setTimeout(() => {
    if (chromeBusy()) return scheduleHide()
    $('reader').classList.remove('chrome-shown')
  }, HIDE_DELAY)
}

let syncRun = 0
const syncImmersive = async () => {
  const run = ++syncRun
  const full = !$('reader').hidden && await getCurrentWindow().isFullscreen()
  if (run !== syncRun) return // a newer resize already answered
  const reader = $('reader')
  if (full === reader.classList.contains('immersive')) return
  reader.classList.toggle('immersive', full)
  if (full) showChrome()
  else {
    clearTimeout(hideTimer)
    reader.classList.remove('chrome-shown')
  }
}

const initImmersive = () => {
  const reader = $('reader')
  for (const el of reader.querySelectorAll('.r-hot, .r-bar, .r-foot')) {
    el.addEventListener('pointerenter', showChrome)
    el.addEventListener('pointerleave', scheduleHide)
  }
  reader.addEventListener('focusin', e => {
    if (e.target.closest('.r-bar, .r-foot') && e.target.matches(':focus-visible')) showChrome()
  })
  // F11, Esc and the window's own controls all change fullscreen, so follow the window itself.
  getCurrentWindow().onResized(syncImmersive)
}

const handleKey = async e => {
  if ($('reader').hidden) return
  const typing = e.target?.closest?.('input, textarea, [contenteditable]')
  const mod = e.ctrlKey || e.metaKey

  if (e.key === 'Escape') {
    e.preventDefault()
    if (!$('sel-menu').hidden) hideMenu()
    else if (isLookupOpen()) closeLookup()
    else if (!$('search-panel').hidden) togglePanel('search', false)
    else if (!$('toc-panel').hidden) togglePanel('toc', false)
    else if (await getCurrentWindow().isFullscreen()) getCurrentWindow().setFullscreen(false)
    else onClose()
    engine?.focus()
    return
  }
  if (e.key === 'F11') {
    e.preventDefault()
    return toggleFullscreen()
  }
  if (mod && e.key.toLowerCase() === 'f') {
    e.preventDefault()
    return togglePanel('search', true)
  }
  if (mod && ['=', '+', '-', '0'].includes(e.key)) {
    e.preventDefault()
    if (engine) changeSize(e.key === '0' ? 0 : e.key === '-' ? -1 : 1)
    return
  }
  if (typing || mod || e.altKey || !engine) return

  const forward = ['ArrowRight', 'PageDown', ' ', 'ArrowDown']
  const back = ['ArrowLeft', 'PageUp', 'ArrowUp']
  // In PDFs the up/down/page keys scroll the page natively; left/right turn whole pages.
  const native = engine.scrollsNatively && !['ArrowLeft', 'ArrowRight'].includes(e.key)

  if (forward.includes(e.key) && !native) {
    e.preventDefault()
    if (e.key === 'ArrowDown' && engine.lineDown) engine.lineDown()
    else e.shiftKey && e.key === ' ' ? engine.prev() : engine.next()
  } else if (back.includes(e.key) && !native) {
    e.preventDefault()
    if (e.key === 'ArrowUp' && engine.lineUp) engine.lineUp()
    else engine.prev()
  } else if (e.key === 't' || e.key === 'T') {
    togglePanel('toc')
  }
}
