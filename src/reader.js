import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { openUrl } from '@tauri-apps/plugin-opener'
import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { THEMES, onThemeChange, setTheme as setAppTheme } from './appearance.js'
import { closeLookup, hideMenu, initLookup, isLookupOpen, onSelection, openAsk, outsideClick } from './lookup.js'
import { flush, getHighlights, getProgress, getSpeed, logReading, saveHighlights, saveProgress, saveSettings, saveSpeed, settings } from './store.js'
import { HIGHLIGHT_COLORS } from './highlights.js'
import { highlightsMarkdown, safeFileName } from './export.js'
import { FONTS, MARGINS, SPACINGS } from './typography.js'
import { createSpeaker, sentencesIn } from './tts.js'
import { DEFAULT_KOKORO, KOKORO_VOICES, elevenVoices, engines, installedVoices, kokoroReady, loadKokoro } from './voices/index.js'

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
let progressNow = null // the latest position report from the book
let backSpot = null // { pos, label, back }: where you were before a jump
let timing = null // { cur, at }: the last page you were on and when you got there
let lastActive = 0
let readTimer = 0
let speaker = null
let editingNote = null // highlight id whose note is open for editing
let thumbUrls = []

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
    // Note on a highlight; on plain text it highlights in yellow first.
    note: chosen => {
      const id = chosen.highlightId ?? engine?.addHighlight?.('yellow')?.id
      engine?.clearSelection?.()
      if (id) openNote(id)
    },
    chapterText: async () => engine?.chapterText?.() ?? { chapter: '', text: '' },
    canRead: () => Boolean(engine?.speech?.fromSelection),
    readFrom: () => readFrom(),
    listen: (node, onState) => listenTo(node, onState),
  })
  $('r-ask').addEventListener('click', () => {
    if (isLookupOpen() && $('r-ask').getAttribute('aria-pressed') === 'true') return closeLookup()
    togglePanel('search', false)
    openAsk()
  })
  $('tab-pages').addEventListener('click', () => showTab('pages'))
  $('pages-list').addEventListener('click', e => {
    const thumb = e.target.closest('[data-page]')
    if (!thumb || !engine) return
    rememberSpot()
    engine.goToPage(thumb.dataset.page)
    togglePanel('toc', false)
    engine.focus()
  })
  $('r-backspot').addEventListener('click', goBack)
  $('r-type').addEventListener('click', () => toggleTypeMenu())
  initTypeMenu()
  initListen()
  for (const type of ['keydown', 'pointerdown', 'wheel']) document.addEventListener(type, markActive, { passive: true })
  $('tab-toc').addEventListener('click', () => showTab('toc'))
  $('tab-hl').addEventListener('click', () => showTab('hl'))
  $('hl-list').addEventListener('click', e => {
    if (e.target.closest('[data-hl-export]')) return exportHighlights()
    const remove = e.target.closest('[data-hl-remove]')
    if (remove) return engine?.removeHighlight?.(remove.dataset.hlRemove)
    const noteBtn = e.target.closest('[data-hl-note]')
    if (noteBtn) return openNote(noteBtn.dataset.hlNote)
    const card = e.target.closest('[data-hl-card]')
    if (card) return toggleCard(card.dataset.hlCard)
    if (e.target.closest('[data-note-cancel]')) {
      editingNote = null
      return renderHighlights(engine?.highlights() ?? [])
    }
    if (e.target.closest('[data-note-save]')) return saveNote()
    const item = e.target.closest('[data-hl]')
    if (!item || !engine) return
    const h = engine.highlights().find(x => x.id === item.dataset.hl)
    if (h) {
      rememberSpot()
      engine.goToHighlight(h)
    }
    togglePanel('toc', false)
  })
  $('hl-list').addEventListener('keydown', e => {
    if (!e.target.closest('.hl-editor')) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      editingNote = null
      renderHighlights(engine?.highlights() ?? [])
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      saveNote()
    }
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
  slider.addEventListener('pointerdown', () => {
    sliderHeld = true
    rememberSpot()
  })
  slider.addEventListener('input', () => previewPosition(Number(slider.value)))
  slider.addEventListener('change', () => {
    sliderHeld = false
    engine?.goToFraction(Number(slider.value))
    engine?.focus()
  })

  $('toc-list').addEventListener('click', e => {
    const item = e.target.closest('[data-toc]')
    if (!item || !engine) return
    rememberSpot()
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
    if (!item) return
    rememberSpot()
    engine?.goToResult(item.dataset.cfi)
  })

  document.addEventListener('keydown', handleKey)
  applyTheme()
}

// jump: { query, part } when the book is opened from a match in the library-wide search.
export const openBook = async (next, jump = null) => {
  const run = ++openRun
  book = next
  pages = 0
  lastQuery = ''
  progressNow = null
  backSpot = null
  timing = null
  editingNote = null
  showBackSpot()
  $('r-time').textContent = ''
  $('r-type').hidden = book.format === 'pdf' || book.format === 'cbz'
  $('tab-pages').hidden = book.format !== 'pdf'
  showTab('toc')
  closeTypeMenu()
  markActive()
  clearInterval(readTimer)
  // Reading time counts while the book is open, the window is in front and you've done
  // something in the last few minutes.
  readTimer = setInterval(() => {
    if (book && engine && isActive()) logReading(book.path, READ_TICK)
  }, READ_TICK)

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
      markActive()
      outsideClick()
      closeTocOutside(null)
      closeTypeMenu()
    },
    onJump: () => rememberSpot(),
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
    warmVoice()
    if (jump && engine.jumpToMatch) {
      rememberSpot()
      await engine.jumpToMatch(jump)
    }
  } catch (error) {
    if (run !== openRun) return
    console.error(error)
    showMessage('This book could not be opened.', error?.message ?? String(error))
  }
}

export const closeBook = async () => {
  openRun++
  clearInterval(readTimer)
  speaker?.stop()
  speaker = null
  closeTypeMenu()
  for (const url of thumbUrls) URL.revokeObjectURL(url)
  thumbUrls = []
  $('pages-list').replaceChildren()
  delete $('pages-list').dataset.built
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
  progressNow = progress
  saveProgress(book.path, { ...progress.save, fraction: progress.fraction, read: progress.read ?? progress.fraction })
  if (!sliderHeld) $('r-slider').value = progress.fraction
  trackTime(progress)
  markThumb()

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
      if (typed && typed !== input.dataset.page) {
        rememberSpot()
        engine?.goToPage(typed)
      }
      // Let go of the box so it follows the page again, even if the book can't take focus.
      input.blur()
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
  for (const [name, list] of [['toc', 'toc-list'], ['hl', 'hl-list'], ['pages', 'pages-list']]) {
    $(`tab-${name}`).setAttribute('aria-selected', String(tab === name))
    $(list).hidden = tab !== name
  }
  if (tab === 'pages') buildPages()
}

const ICON_NOTE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19h4L19 9l-4-4L5 15v4ZM13.5 6.5l4 4"/></svg>'
const ICON_CARD = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="6.5" width="13" height="11" rx="1.5"/><path d="M7.5 3.5h11a2 2 0 0 1 2 2v9"/></svg>'
const ICON_X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>'

const iconButton = (className, icon, label, data) => {
  const b = el('button', className)
  b.type = 'button'
  b.title = label
  b.setAttribute('aria-label', label)
  b.innerHTML = icon
  Object.assign(b.dataset, data)
  return b
}

const renderHighlights = list => {
  $('hl-count').textContent = list.length ? String(list.length) : ''
  if (!list.length) {
    $('hl-list').replaceChildren(el('p', 'panel-empty', 'Select text in the book and pick a colour to highlight it.'))
    return
  }
  const tools = el('div', 'hl-tools')
  const exportBtn = el('button', 'text-link', 'Export as Markdown')
  exportBtn.type = 'button'
  exportBtn.dataset.hlExport = ''
  tools.append(el('span', 'hl-sum', `${list.length} ${list.length === 1 ? 'highlight' : 'highlights'}`), exportBtn)
  const ol = el('ol')
  for (const h of list) {
    const li = el('li', 'hl-row')
    const button = el('button', 'hl-item')
    button.type = 'button'
    button.dataset.hl = h.id
    button.style.setProperty('--hl', HIGHLIGHT_COLORS[h.color] ?? HIGHLIGHT_COLORS.yellow)
    button.append(el('span', 'hl-text', h.text))
    if (h.note?.trim() && editingNote !== h.id) button.append(el('span', 'hl-note', h.note.trim()))
    if (h.label) button.append(el('span', 'hl-where', h.label))
    const actions = el('span', 'hl-actions')
    actions.append(
      iconButton('hl-act', ICON_NOTE, h.note?.trim() ? 'Edit note' : 'Add a note', { hlNote: h.id }),
      iconButton('hl-act', ICON_CARD, h.card ? 'Remove from flashcards' : 'Make a flashcard', { hlCard: h.id }),
      iconButton('hl-act hl-remove', ICON_X, 'Remove highlight', { hlRemove: h.id }),
    )
    actions.querySelector('[data-hl-card]').setAttribute('aria-pressed', String(Boolean(h.card)))
    li.append(button, actions)
    if (editingNote === h.id) {
      const editor = el('div', 'hl-editor')
      const area = el('textarea', 'hl-input')
      area.value = h.note ?? ''
      area.rows = 3
      area.placeholder = h.card ? 'A question for the front of the flashcard' : 'Your note'
      area.setAttribute('aria-label', 'Note')
      const row = el('div', 'hl-editor-row')
      const cancel = el('button', 'btn', 'Cancel')
      cancel.type = 'button'
      cancel.dataset.noteCancel = ''
      const ok = el('button', 'btn primary', 'Save note')
      ok.type = 'button'
      ok.dataset.noteSave = ''
      row.append(el('span', 'hl-hint', 'Ctrl Enter to save'), cancel, ok)
      editor.append(area, row)
      li.append(editor)
    }
    ol.append(li)
  }
  $('hl-list').replaceChildren(tools, ol)
  const area = $('hl-list').querySelector('.hl-input')
  if (area) {
    area.focus()
    area.setSelectionRange(area.value.length, area.value.length)
    area.closest('.hl-row').scrollIntoView({ block: 'nearest' })
  }
}

const openNote = id => {
  editingNote = id
  togglePanel('toc', true)
  showTab('hl')
  renderHighlights(engine?.highlights() ?? [])
}

const saveNote = () => {
  const area = $('hl-list').querySelector('.hl-input')
  const id = editingNote
  editingNote = null
  if (id && area) engine?.updateHighlight?.(id, { note: area.value.trim() })
  else renderHighlights(engine?.highlights() ?? [])
}

// A highlight can be a flashcard: the note (or the passage with key words hidden) on the
// front, the passage on the back. Reviewed on the Flashcards page in the library.
const toggleCard = id => {
  const h = engine?.highlights().find(x => x.id === id)
  if (!h) return
  engine.updateHighlight(id, { card: h.card ? null : { due: Date.now(), interval: 0, ease: 2.5, reps: 0 } })
}

const exportHighlights = async () => {
  const list = engine?.highlights() ?? []
  if (!list.length || !book) return
  const tools = $('hl-list').querySelector('.hl-tools')
  const say = text => {
    tools?.querySelector('.hl-saved')?.remove()
    tools?.append(el('span', 'hl-saved', text))
  }
  try {
    // In development the end-to-end tests answer the Save dialog themselves.
    const testPath = import.meta.env.DEV ? window.__lectioExportPath : null
    const path = testPath ?? await saveDialog({
      title: 'Export highlights',
      defaultPath: `${safeFileName(book.title)} highlights.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    })
    if (!path) return
    await invoke('save_text', { path, text: highlightsMarkdown(book.title, list) })
    say(`Saved ${path.split(/[\\/]/).pop()}`)
  } catch (error) {
    say(String(error))
  }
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

// ---- Time left and reading time ----

const READ_TICK = 10000
// Before Lectio has learned your pace: about a minute per ebook page (≈250 words), a minute
// and a half per PDF page.
const DEFAULT_PACE = { pdf: 90000, ebook: 60000 }

const markActive = () => { lastActive = performance.now() }
const isActive = () => document.visibilityState === 'visible' && document.hasFocus() && performance.now() - lastActive < 180000

// Pages here are PDF pages, or foliate's locations in ebooks (about 1,500 characters each).
const unitsOf = p => {
  if (book?.format === 'pdf') {
    return { cur: p.page, total: p.pages, chapterLeft: p.chapterEnd ? p.chapterEnd - p.page + 1 : null }
  }
  if (!p.location?.total) return null
  // foliate reports the rest of the section in minutes of 1,600 characters.
  return { cur: p.location.current, total: p.location.total, chapterLeft: p.time?.section != null ? (p.time.section * 1600) / 1500 : null }
}

const formatDuration = ms => {
  const min = Math.round(ms / 60000)
  if (min < 1) return 'under a minute'
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return h >= 10 || !m ? `${h} h` : `${h} h ${m} min`
}

const trackTime = progress => {
  const u = unitsOf(progress)
  if (!u) return
  const now = performance.now()
  if (timing && u.cur > timing.cur && u.cur - timing.cur <= 3) {
    const step = u.cur - timing.cur
    logReading(book.path, 0, step)
    // Learn your pace from ordinary page turns: not skims (under 3 s) or breaks (over 10 min).
    const each = (now - timing.at) / step
    if (each > 3000 && each < 600000) {
      const old = getSpeed(book.path)
      saveSpeed(book.path, old ? old * 0.8 + each * 0.2 : each)
    }
  }
  timing = { cur: u.cur, at: now }
  markActive()
  const pace = getSpeed(book.path) ?? DEFAULT_PACE[book.format === 'pdf' ? 'pdf' : 'ebook']
  const inBook = Math.max(0, u.total - u.cur) * pace
  const inChapter = u.chapterLeft != null ? Math.max(0, u.chapterLeft) * pace : null
  $('r-time').textContent = inChapter != null
    ? `${formatDuration(inChapter)} left in chapter · ${formatDuration(inBook)} in book`
    : `${formatDuration(inBook)} left in book`
}

// ---- Back to where I was ----

const spotLabel = () => {
  if (!progressNow) return ''
  if (progressNow.page != null && progressNow.page !== '–') return `p. ${progressNow.page}`
  return `${Math.round((progressNow.fraction ?? 0) * 100)}%`
}

const rememberSpot = () => {
  const pos = engine?.position?.()
  if (!pos) return
  backSpot = { pos, label: spotLabel(), back: true }
  showBackSpot()
}

const showBackSpot = () => {
  const chip = $('r-backspot')
  chip.hidden = !backSpot
  if (!backSpot) return
  chip.textContent = `${backSpot.back ? 'Back to' : 'Return to'} ${backSpot.label}`
  chip.title = backSpot.back ? 'Go back to where you were before the jump' : 'Go back to the page you jumped to'
}

// Going back keeps the page you left, so you can return to it with the same button.
const goBack = () => {
  if (!backSpot || !engine) return
  const target = backSpot
  const here = engine.position?.()
  backSpot = here ? { pos: here, label: spotLabel(), back: !target.back } : null
  engine.goToPosition(target.pos)
  showBackSpot()
  engine.focus()
}

// ---- Reading settings (typeface, spacing, margins) ----

const TYPE_CHOICES = {
  fontFamily: { values: Object.entries(FONTS), current: () => settings.fontFamily ?? 'book' },
  lineHeight: { values: SPACINGS.map(([v, label]) => [String(v), label]), current: () => String(settings.lineHeight ?? 1.6) },
  margins: { values: Object.entries(MARGINS), current: () => settings.margins ?? 'normal' },
}

const initTypeMenu = () => {
  for (const seg of $('type-menu').querySelectorAll('[data-type]')) {
    const key = seg.dataset.type
    for (const [value, label] of TYPE_CHOICES[key].values) {
      const b = el('button', 'type-opt', label)
      b.type = 'button'
      b.setAttribute('role', 'radio')
      b.dataset.value = value
      if (key === 'fontFamily' && value !== 'book') b.style.fontFamily = value === 'serif' ? 'var(--serif)' : 'var(--sans)'
      b.addEventListener('click', () => {
        const chosen = key === 'lineHeight' ? Number(value) : value
        saveSettings({ [key]: chosen })
        engine?.setTypography?.({ [key]: chosen })
        markType()
      })
      seg.append(b)
    }
  }
  markType()
  document.addEventListener('pointerdown', e => {
    if (!e.target.closest('#type-menu, #r-type')) closeTypeMenu()
  })
}

const markType = () => {
  for (const seg of $('type-menu').querySelectorAll('[data-type]')) {
    const current = TYPE_CHOICES[seg.dataset.type].current()
    for (const b of seg.children) b.setAttribute('aria-checked', String(b.dataset.value === current))
  }
}

const toggleTypeMenu = (force) => {
  const menu = $('type-menu')
  const open = force ?? menu.hidden
  menu.hidden = !open
  $('r-type').setAttribute('aria-expanded', String(open))
  if (!open) return
  markType()
  // Under its button, kept inside the window.
  const b = $('r-type').getBoundingClientRect()
  const body = $('reader').querySelector('.r-body').getBoundingClientRect()
  const width = menu.offsetWidth
  menu.style.left = `${Math.max(8, Math.min(body.width - width - 8, b.left + b.width / 2 - width / 2 - body.left))}px`
}

const closeTypeMenu = () => {
  if (!$('type-menu').hidden) toggleTypeMenu(false)
}

// ---- Read aloud ----
// Kokoro (offline, the default) or ElevenLabs (with a key in Settings). The voice menu lists
// both, so switching is one click; Settings has the same switch.

let ttsError = ''

const initListen = () => {
  $('r-listen').addEventListener('click', toggleListen)
  $('tts-play').addEventListener('click', () => {
    if (!speaker || speaker.state === 'stopped') return toggleListen()
    if (speaker.state === 'playing') speaker.pause()
    else speaker.play()
  })
  $('tts-stop').addEventListener('click', () => {
    ttsError = ''
    if (speaker && speaker.state !== 'stopped') speaker.stop()
    else syncListen('stopped')
  })
  $('tts-voice').addEventListener('change', e => {
    const [engine, voice] = e.target.value.split(':')
    saveSettings(engine === 'eleven' ? { ttsEngine: 'eleven', ttsElevenVoice: voice } : { ttsEngine: 'kokoro', ttsKokoroVoice: voice })
    if (engine === 'kokoro') prepareKokoro()
    speaker?.update({ engine: engines[engine], voice })
  })
  $('tts-rate').addEventListener('change', e => {
    const rate = Number(e.target.value)
    saveSettings({ ttsRate: rate })
    speaker?.update({ rate })
  })
}

const option = (value, text) => {
  const o = document.createElement('option')
  o.value = value
  o.textContent = text
  return o
}

// The voice in use, as [engine, voice id].
const chosenVoice = (elevenList, hasEleven, kokoroList) => {
  if (settings.ttsEngine === 'eleven' && hasEleven && elevenList?.length) {
    const v = elevenList.find(v => v.id === settings.ttsElevenVoice) ?? elevenList[0]
    return ['eleven', v.id]
  }
  const k = kokoroList.find(v => v.id === settings.ttsKokoroVoice)?.id ?? kokoroList[0]?.id ?? DEFAULT_KOKORO
  return ['kokoro', k]
}

// The installed Kokoro voices, in the catalogue's order. With none installed, Heart (which
// downloads the first time it's used).
const kokoroChoices = async () => {
  const have = await installedVoices()
  const list = KOKORO_VOICES.filter(v => have.has(v.id))
  return list.length ? list : KOKORO_VOICES.filter(v => v.id === DEFAULT_KOKORO)
}

const fillVoices = async () => {
  const select = $('tts-voice')
  const local = document.createElement('optgroup')
  local.label = 'Kokoro (offline)'
  const kokoroList = await kokoroChoices()
  local.append(...kokoroList.map(v => option(`kokoro:${v.id}`, `${v.name} · ${v.accent}, ${v.gender.toLowerCase()}`)))
  const groups = [local]
  let elevenList = null
  const hasEleven = await invoke('eleven_key_status').catch(() => false)
  if (hasEleven) {
    elevenList = await elevenVoices().catch(error => {
      ttsError = String(error)
      return null
    })
    if (elevenList?.length) {
      const cloud = document.createElement('optgroup')
      cloud.label = 'ElevenLabs'
      cloud.append(...elevenList.map(v => option(`eleven:${v.id}`, v.note ? `${v.name} · ${v.note}` : v.name)))
      groups.push(cloud)
    }
  }
  select.replaceChildren(...groups)
  const [engine, voice] = chosenVoice(elevenList, hasEleven, kokoroList)
  select.value = `${engine}:${voice}`
  $('tts-rate').value = String(settings.ttsRate ?? 1)
  return [engine, voice]
}

const showTtsStatus = text => {
  const status = $('tts-status')
  status.hidden = !text
  status.textContent = text
}

// Loads the Kokoro voice. An install without the built-in model downloads it first (about
// 90 MB, once) and shows how far along it is.
const prepareKokoro = () => {
  if (kokoroReady()) return kokoroReady()
  return loadKokoro(f => showTtsStatus(`Downloading voice… ${Math.round(f * 100)}%`))
    .then(result => {
      if ($('tts-status').textContent.startsWith('Downloading')) showTtsStatus('')
      return result
    })
}

// Loads the Kokoro voice in the background once a book is open, so pressing Listen doesn't
// wait for it. Only when it's already on this computer: it never starts the download.
const warmVoice = () => {
  if (settings.ttsEngine === 'eleven' || kokoroReady()) return
  const idle = window.requestIdleCallback ?? (fn => setTimeout(fn, 1500))
  idle(async () => {
    const status = await invoke('kokoro_status').catch(() => 'missing')
    if (status !== 'missing') loadKokoro().catch(() => {})
  }, { timeout: 3000 })
}

const toggleListen = async () => {
  if (speaker && speaker.state !== 'stopped') return speaker.stop()
  if (!engine?.speech) return
  startListening()
}

// "Read from here" on selected text: starts reading there, or jumps there if already reading.
const readFrom = () => {
  const getBlock = engine?.speech?.fromSelection?.()
  if (!getBlock) return
  stopAnswer()
  if (speaker && speaker.state !== 'stopped') return speaker.jump(getBlock)
  startListening(getBlock)
}

// The voice settings shared by the book and the AI panel.
const voiceOptions = async () => {
  const [engineId, voice] = await fillVoices()
  if (engineId === 'kokoro') prepareKokoro().catch(() => {})
  return { engine: engines[engineId], voice, rate: settings.ttsRate ?? 1, volume: settings.ttsVolume ?? 1 }
}

// Reads an AI answer in the side panel aloud, marking each sentence. The book's reading
// pauses meanwhile, and carries on from the same place on Resume.
let answerSpeaker = null
const stopAnswer = () => {
  answerSpeaker?.stop()
  answerSpeaker = null
}
const listenTo = async (node, onState) => {
  stopAnswer()
  if (speaker?.state === 'playing') speaker.pause()
  const options = await voiceOptions()
  const mine = createSpeaker({
    start: () => ({ win: window, index: 0, sentences: sentencesIn(node) }),
    next: () => null,
    reveal: range => {
      const box = node.closest('.lookup-body')
      const r = range.getBoundingClientRect()
      const b = box?.getBoundingClientRect()
      if (b && (r.top < b.top || r.bottom > b.bottom)) box.scrollBy({ top: r.top - b.top - b.height / 3, behavior: 'smooth' })
    },
  }, {
    ...options,
    audioId: 'tts-audio-panel',
    onState: state => {
      if (state === 'stopped' && answerSpeaker === mine) answerSpeaker = null
      onState(state)
    },
    onError: message => onState('error', message),
  })
  answerSpeaker = mine
  mine.play()
  return { stop: () => mine.stop() }
}

const startListening = async getBlock => {
  stopAnswer()
  ttsError = ''
  $('tts-bar').hidden = false
  $('r-listen').setAttribute('aria-pressed', 'true')
  speaker = createSpeaker(engine.speech, {
    ...await voiceOptions(),
    onState: syncListen,
    onWaiting: waiting => {
      if (waiting && !$('tts-status').textContent.startsWith('Downloading')) showTtsStatus('Loading voice…')
      if (!waiting && $('tts-status').textContent === 'Loading voice…') showTtsStatus('')
    },
    onError: message => { ttsError = message },
  })
  if (getBlock) speaker.jump(getBlock)
  else speaker.play()
}

// An error keeps the bar open with the message, until you close it with the stop button.
const syncListen = state => {
  const stopped = state === 'stopped'
  $('tts-bar').hidden = stopped && !ttsError
  $('tts-bar').classList.toggle('has-error', stopped && !!ttsError)
  if (stopped) showTtsStatus(ttsError)
  $('r-listen').setAttribute('aria-pressed', String(!stopped))
  const play = $('tts-play')
  play.classList.toggle('is-paused', state !== 'playing')
  const label = stopped ? 'Read aloud' : state === 'paused' ? 'Resume' : 'Pause'
  play.setAttribute('aria-label', label)
  play.title = label
  $('tts-stop').setAttribute('aria-label', stopped ? 'Close' : 'Stop reading')
  $('tts-stop').title = stopped ? 'Close' : 'Stop reading'
}

// ---- Page thumbnails (PDFs) ----

let thumbObserver = null

const buildPages = async () => {
  const list = $('pages-list')
  if (!engine?.renderThumb) return
  if (list.dataset.built === String(openRun)) return markThumb(true)
  const run = openRun
  list.dataset.built = String(run)
  const ratio = await engine.pageRatio().catch(() => 1.3)
  if (run !== openRun) return
  thumbObserver?.disconnect()
  thumbObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const thumb = entry.target
      if (!entry.isIntersecting || thumb.dataset.drawn) continue
      thumb.dataset.drawn = 'true'
      const canvas = document.createElement('canvas')
      engine?.renderThumb(Number(thumb.dataset.page), canvas)
        .then(() => new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.72)))
        .then(blob => {
          if (!blob || run !== openRun) return
          const url = URL.createObjectURL(blob)
          thumbUrls.push(url)
          const img = thumb.querySelector('img')
          img.src = url
          img.hidden = false
        })
        .catch(() => { delete thumb.dataset.drawn })
    }
  }, { root: list, rootMargin: '400px 0px' })
  const grid = el('ol', 'page-grid')
  for (let n = 1; n <= engine.pages; n++) {
    const li = el('li')
    const b = el('button', 'page-thumb')
    b.type = 'button'
    b.dataset.page = String(n)
    b.setAttribute('aria-label', `Page ${n}`)
    const frame = el('span', 'thumb-frame')
    frame.style.aspectRatio = `1 / ${ratio}`
    const img = el('img')
    img.alt = ''
    img.hidden = true
    frame.append(img)
    b.append(frame, el('span', 'thumb-num', String(n)))
    li.append(b)
    grid.append(li)
    thumbObserver.observe(b)
  }
  list.replaceChildren(grid)
  markThumb(true)
}

const markThumb = (scroll = false) => {
  const list = $('pages-list')
  if (list.hidden || !progressNow?.page) return
  for (const b of list.querySelectorAll('[aria-current]')) b.removeAttribute('aria-current')
  const current = list.querySelector(`[data-page="${progressNow.page}"]`)
  current?.setAttribute('aria-current', 'page')
  if (scroll) current?.scrollIntoView({ block: 'center' })
}

const handleKey = async e => {
  if ($('reader').hidden) return
  markActive()
  const typing = e.target?.closest?.('input, textarea, [contenteditable]')
  const mod = e.ctrlKey || e.metaKey

  if (e.key === 'Escape') {
    e.preventDefault()
    if (!$('sel-menu').hidden) hideMenu()
    else if (engine?.closePopup?.()) {} // a footnote pop-up
    else if (!$('type-menu').hidden) closeTypeMenu()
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
