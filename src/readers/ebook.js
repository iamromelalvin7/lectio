import 'foliate-js/view.js'
import { Overlayer } from 'foliate-js/overlayer.js'
import { FootnoteHandler } from 'foliate-js/footnotes.js'
import serifFont from '@fontsource-variable/newsreader/files/newsreader-latin-opsz-normal.woff2?url'
import serifItalic from '@fontsource-variable/newsreader/files/newsreader-latin-opsz-italic.woff2?url'
import sansFont from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2?url'
import sansBold from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2?url'
import { HIGHLIGHT_COLORS, newId } from '../highlights.js'
import { themeById } from '../themes.js'
import { sentencesFrom, sentencesIn } from '../tts.js'
import { COLUMN } from '../typography.js'
import { normalizeTextSizes } from './normalize.js'


const absolute = url => new URL(url, location.href).href
const fontFaces = `
  @font-face { font-family: 'Lectio Serif'; src: url('${absolute(serifFont)}') format('woff2'); font-weight: 200 800; font-style: normal; }
  @font-face { font-family: 'Lectio Serif'; src: url('${absolute(serifItalic)}') format('woff2'); font-weight: 200 800; font-style: italic; }
  @font-face { font-family: 'Lectio Sans'; src: url('${absolute(sansFont)}') format('woff2'); font-weight: 400; }
  @font-face { font-family: 'Lectio Sans'; src: url('${absolute(sansBold)}') format('woff2'); font-weight: 600 800; }
`
const FAMILY = { serif: "'Lectio Serif', Georgia, serif", sans: "'Lectio Sans', 'Segoe UI', sans-serif" }

export const bookCSS = ({ theme, fontSize, fontFamily = 'book', lineHeight = 1.6 }) => {
  const { book: t, dark } = themeById(theme)
  const family = FAMILY[fontFamily]
  return `
    ${fontFaces}
    html { color-scheme: ${dark ? 'dark' : 'light'}; }
    html, body { color: ${t.fg} !important; background: ${t.bg} !important; }
    html { font-size: ${fontSize}px !important; --lectio-line-height: ${lineHeight}; }
    p, li, blockquote, dd, div:not(:has(*)) { font-size: 1rem !important; line-height: ${lineHeight} !important; }
    ${family ? `body, p, li, blockquote, dd, div, span, td, h1, h2, h3, h4, h5, h6 { font-family: ${family} !important; }` : ''}
    a:link, a:visited { color: ${t.link}; }
    img, svg { max-width: 100%; }
    pre { white-space: pre-wrap !important; }
    ::highlight(lectio-tts) { background-color: rgba(201, 166, 107, 0.42); color: inherit; }
    ${dark ? 'img { filter: brightness(.85); }' : ''}
  `
}

// TXT has no parser in foliate-js, so wrap it in the minimal "book" interface it renders.
const makeTextBook = (text, title) => {
  const escape = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
  const paragraphs = text.replace(/\r\n?/g, '\n').split(/\n\s*\n/)
  const chunks = []
  for (let i = 0; i < paragraphs.length; i += 150) chunks.push(paragraphs.slice(i, i + 150))

  const sections = chunks.map((chunk, index) => {
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escape(title)}</title></head><body>${
      chunk.map(p => `<p>${escape(p).replace(/\n/g, '<br>')}</p>`).join('')
    }</body></html>`
    let url = null
    return {
      id: index,
      size: html.length,
      linear: 'yes',
      load: () => (url ??= URL.createObjectURL(new Blob([html], { type: 'text/html' }))),
      unload: () => {
        if (url) URL.revokeObjectURL(url)
        url = null
      },
      createDocument: () => new DOMParser().parseFromString(html, 'text/html'),
    }
  })

  return {
    sections,
    toc: [],
    dir: 'ltr',
    metadata: { title },
    rendition: { layout: 'reflowable' },
    resolveHref: () => null,
  }
}

const clean = text => text.replace(/\s+/g, ' ').trim()

// The selected text's own paragraph, widened with its neighbours when it's short.
const contextOf = range => {
  const start = range.commonAncestorContainer
  const node = start.nodeType === 1 ? start : start.parentElement
  const block = node?.closest('p, li, blockquote, dd, td, h1, h2, h3, h4, h5, h6, div, section, body')
  if (!block) return ''
  let text = clean(block.textContent ?? '')
  if (text.length < 500) {
    const before = clean(block.previousElementSibling?.textContent ?? '')
    const after = clean(block.nextElementSibling?.textContent ?? '')
    text = [before, text, after].filter(Boolean).join('\n\n')
  }
  return text
}

export const createEbookEngine = async (stage, { url, book, saved, settings, onProgress, onSearchStatus, onKey, onSelect, onPointerDown, onJump, openExternal, highlights: savedHighlights = [], onHighlightsChange }) => {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Could not read the file (${res.status})`)
  const blob = await res.blob()

  const view = document.createElement('foliate-view')
  view.className = 'ebook-view'
  stage.replaceChildren(view)

  // Whether a box inside the book's frame (in the frame's coordinates) is on the visible page.
  const shown = (r, range) => {
    const frame = range.startContainer.ownerDocument.defaultView?.frameElement?.getBoundingClientRect()
    if (!frame) return false
    const box = stage.getBoundingClientRect()
    const x = frame.left + r.left + r.width / 2
    const y = frame.top + r.top + r.height / 2
    return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
  }

  const isText = book.format === 'txt'
  await view.open(isText
    ? makeTextBook(await blob.text(), book.title)
    : new File([blob], `${book.title}.${book.format}`))

  const renderer = view.renderer
  renderer.setAttribute('margin', '44px')
  renderer.setAttribute('gap', '7%')
  renderer.setAttribute('max-inline-size', COLUMN[settings.margins] ?? COLUMN.normal)
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches

  // Turn a page. Closing the book mid-turn leaves foliate finishing a turn on a removed page;
  // ignore that.
  // The gutter line hides while the pages slide, so text never passes over it.
  const turn = forward => {
    gutter.classList.add('turning')
    return (forward ? view.next() : view.prev())
      .catch(error => {
        if (!closed) console.error(error)
      })
      .finally(() => gutter.classList.remove('turning'))
  }
  let closed = false

  // spread: two facing pages on wide windows; single: one column; scroll: one long page.
  let layout = settings.layout ?? 'spread'
  const applyLayout = () => {
    const scrolled = layout === 'scroll'
    renderer.setAttribute('flow', scrolled ? 'scrolled' : 'paginated')
    renderer.setAttribute('max-column-count', layout === 'spread' ? '2' : '1')
    renderer.toggleAttribute('animated', !scrolled && !reducedMotion)
  }
  applyLayout()

  // Two-page spreads get a thin rule down the middle, like the gutter of a printed book.
  // foliate falls back to one column on narrow windows, so check what it actually shows.
  const gutter = document.createElement('div')
  gutter.className = 'spread-gutter'
  gutter.setAttribute('aria-hidden', 'true')
  stage.append(gutter)
  const syncGutter = () => {
    gutter.hidden = !(layout === 'spread' && renderer.heads?.length === 2)
  }

  const style = { theme: settings.theme, fontSize: settings.fontSize, fontFamily: settings.fontFamily ?? 'book', lineHeight: settings.lineHeight ?? 1.6 }
  const applyStyle = () => {
    renderer.setStyles?.(bookCSS(style))
    footnoteView?.renderer?.setStyles?.(bookCSS(style))
  }

  // Footnotes open in a small pop-up over the page instead of jumping to the end of the book.
  let footnoteView = null
  const popup = document.createElement('div')
  popup.className = 'footnote-pop'
  popup.setAttribute('role', 'dialog')
  popup.setAttribute('aria-label', 'Footnote')
  popup.hidden = true
  popup.innerHTML = '<div class="fn-head"><span class="fn-type">Note</span><button type="button" class="icon-btn fn-close" title="Close (Esc)" aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div><div class="fn-body"></div>'
  stage.append(popup)
  const closeFootnote = () => {
    if (popup.hidden) return false
    popup.hidden = true
    footnoteView?.close?.()
    footnoteView?.remove()
    footnoteView = null
    return true
  }
  popup.querySelector('.fn-close').addEventListener('click', closeFootnote)
  const footnotes = new FootnoteHandler()
  footnotes.addEventListener('before-render', ({ detail: { view: v } }) => {
    closeFootnote()
    footnoteView = v
    v.className = 'footnote-view'
    v.addEventListener('link', e => {
      e.preventDefault()
      const href = e.detail.a?.href
      if (/^(https?|mailto):/i.test(href ?? '')) openExternal(href)
    })
    popup.querySelector('.fn-body').replaceChildren(v)
    popup.hidden = false
    v.renderer.setAttribute('flow', 'scrolled')
    v.renderer.setAttribute('margin', '0px')
    v.renderer.setAttribute('gap', '6%')
    v.renderer.setStyles?.(bookCSS(style))
  })
  footnotes.addEventListener('render', ({ detail: { view: v, type } }) => {
    popup.querySelector('.fn-type').textContent =
      { footnote: 'Footnote', endnote: 'Endnote', note: 'Note', definition: 'Definition', biblioentry: 'Reference' }[type] ?? 'Note'
    // Size the pop-up to the note, up to half the page.
    const doc = v.renderer.getContents?.()[0]?.doc
    const fit = () => {
      const height = Math.min(doc?.documentElement?.scrollHeight ?? 160, stage.clientHeight * 0.5)
      v.style.height = `${Math.max(48, height)}px`
    }
    requestAnimationFrame(fit)
  })
  view.addEventListener('link', e => {
    const shown = footnotes.handle(view.book, e)
    if (shown) return shown.catch(error => console.error('footnote', error))
    // An ordinary link inside the book is a jump: remember where you were.
    if (!/^(https?|mailto):/i.test(e.detail.href ?? '')) onJump?.()
  })
  applyStyle()

  view.book.transformTarget?.addEventListener('data', ({ detail }) => {
    detail.data = Promise.resolve(detail.data).catch(() => '')
  })

  const pageList = view.book.pageList?.length ? view.book.pageList : null

  // Highlights are foliate annotations keyed by CFI, drawn on each section's overlay.
  let highlights = [...savedHighlights]
  let picked = null // the live selection: { index, range, text, doc }
  let suppressUntil = 0 // a click on a highlight also collapses the selection; ignore that
  let here = { fraction: 0, chapter: '' }
  const annotation = h => ({ value: h.cfi, color: HIGHLIGHT_COLORS[h.color] ?? HIGHLIGHT_COLORS.yellow })
  const changed = () => onHighlightsChange?.(highlights)
  // Highlights that share any text with a range in the given section.
  const overlapping = (index, range) => highlights.filter(h => {
    try {
      const nav = view.resolveNavigation(h.cfi)
      if (nav?.index !== index) return false
      const r = nav.anchor(range.startContainer.ownerDocument)
      return r && range.compareBoundaryPoints(Range.START_TO_END, r) > 0 && range.compareBoundaryPoints(Range.END_TO_START, r) < 0
    } catch {
      return false
    }
  })
  view.addEventListener('create-overlay', () => {
    for (const h of highlights) view.addAnnotation(annotation(h))
  })
  view.addEventListener('draw-annotation', ({ detail: { draw, annotation: a } }) => {
    draw(Overlayer.highlight, { color: a.color })
  })
  view.addEventListener('show-annotation', ({ detail: { value, range } }) => {
    const h = highlights.find(x => x.cfi === value)
    if (!h) return
    suppressUntil = performance.now() + 400
    const frame = range.startContainer.ownerDocument.defaultView.frameElement.getBoundingClientRect()
    const r = range.getBoundingClientRect()
    onSelect?.({
      text: h.text,
      context: contextOf(range),
      rect: { left: frame.left + r.left, right: frame.left + r.right, top: frame.top + r.top, bottom: frame.top + r.bottom },
      highlightId: h.id,
      color: h.color,
    })
  })

  view.addEventListener('relocate', ({ detail }) => {
    onSelect?.(null)
    const { fraction = 0, tocItem, cfi, location, pageItem } = detail
    here = { fraction, chapter: tocItem?.label?.trim() ?? '', range: detail.range, index: detail.section?.current }
    // Page numbers: the printed ones if the book lists them, else foliate's locations.
    const pageNumbers = pageList
      ? { page: pageItem?.label ?? '–', pages: pageList.length, lastPage: pageList.at(-1).label }
      : location?.total ? { page: location.current + 1, pages: location.total } : {}
    syncGutter()
    onProgress({
      fraction,
      chapter: tocItem?.label?.trim() ?? '',
      location,
      time: detail.time,
      ...pageNumbers,
      save: isText ? { fraction } : { cfi },
    })
  })

  // One wheel behaviour wherever the pointer is: over the text (inside the book's iframe)
  // or over the margins around it (the reader forwards those here).
  let lastTurn = 0
  // Wheels and touchpads report scrolling in different units and step sizes. Convert to
  // pixels, add up a gesture's small steps, and turn once when it is clearly one direction.
  // After a turn, the rest of that gesture (touchpad momentum) is ignored, so a single scroll
  // never turns twice or bounces back a page.
  let wheelSum = 0
  let lastWheel = 0
  const TURN_AT = 60
  const pixels = e => e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? stage.clientHeight : 1)
  const wheel = e => {
    if (e.ctrlKey) return
    e.preventDefault?.()
    const dy = pixels(e)
    if (layout === 'scroll') return renderer.scrollBy(0, dy)
    const now = performance.now()
    const quiet = now - lastWheel
    lastWheel = now
    if (now - lastTurn < 450) return // still the gesture that just turned the page
    if (quiet > 180 || Math.sign(dy) !== Math.sign(wheelSum)) wheelSum = 0 // a new gesture
    wheelSum += dy
    if (Math.abs(wheelSum) < TURN_AT) return
    const forward = wheelSum > 0
    wheelSum = 0
    lastTurn = now
    turn(forward)
  }

  // Key presses and wheel turns inside the book's iframe never reach the main document.
  view.addEventListener('load', ({ detail: { doc, index } }) => {
    if (view.book?.rendition?.layout !== 'pre-paginated') normalizeTextSizes(doc)
    doc.addEventListener('keydown', onKey)
    // Not passive: the wheel must not also scroll foliate's page strip behind the turn.
    doc.addEventListener('wheel', wheel, { passive: false })

    // Report selections in window coordinates so the menu can sit next to them.
    const reportSelection = () => {
      const selected = doc.getSelection()
      const text = clean(selected?.toString() ?? '')
      if (!selected || selected.isCollapsed || !text) {
        if (performance.now() < suppressUntil) return
        picked = null
        return onSelect?.(null)
      }
      const range = selected.getRangeAt(0)
      picked = { index, range: range.cloneRange(), text, doc }
      const frame = doc.defaultView.frameElement.getBoundingClientRect()
      const r = range.getBoundingClientRect()
      const over = overlapping(index, range)
      onSelect?.({
        text,
        context: contextOf(range),
        // Selecting highlighted text acts on that highlight: recolour or remove it.
        highlightId: over[0]?.id,
        highlightIds: over.map(h => h.id),
        color: over[0]?.color,
        rect: { left: frame.left + r.left, right: frame.left + r.right, top: frame.top + r.top, bottom: frame.top + r.bottom },
      })
    }
    doc.addEventListener('pointerdown', e => {
      if (!e.target.closest?.('a[href]')) closeFootnote()
      onPointerDown?.()
    })
    doc.addEventListener('pointerup', () => requestAnimationFrame(reportSelection))
    doc.addEventListener('keyup', e => e.shiftKey && reportSelection())
    doc.addEventListener('selectionchange', () => {
      if (doc.getSelection()?.isCollapsed && performance.now() >= suppressUntil) onSelect?.(null)
    })
  })

  view.addEventListener('external-link', e => {
    e.preventDefault()
    openExternal(e.detail.a.href)
  })

  const lastLocation = isText ? (saved?.fraction ? { fraction: saved.fraction } : null) : saved?.cfi
  await view.init({ lastLocation, showTextStart: !lastLocation })

  const toTocItems = items =>
    (items ?? []).map(item => ({
      label: item.label?.trim() || 'Untitled',
      target: item.href,
      subitems: toTocItems(item.subitems),
    }))

  let searchRun = 0

  return {
    kind: 'ebook',
    scrollsNatively: false,
    toc: toTocItems(view.book.toc),
    next: () => turn(true),
    prev: () => turn(false),
    wheel,
    // In scroll layout the arrow keys move a few lines; page keys still move a screen.
    lineDown: () => (layout === 'scroll' ? renderer.next(64) : turn(true)),
    lineUp: () => (layout === 'scroll' ? renderer.prev(64) : turn(false)),
    setLayout: next => {
      if (next === layout) return
      layout = next
      applyLayout()
      requestAnimationFrame(syncGutter)
    },
    goToFraction: f => view.goToFraction(f),
    goToPage: value => {
      const typed = String(value).trim()
      if (pageList) {
        const item = pageList.find(p => p.label?.trim().toLowerCase() === typed.toLowerCase()) ??
          pageList[Math.min(pageList.length, Math.max(1, parseInt(typed, 10))) - 1]
        if (item) view.goTo(item.href)
        return
      }
      const n = parseInt(typed, 10)
      const total = view.lastLocation?.location?.total
      if (Number.isFinite(n) && total) view.goToFraction(Math.min(total - 1, Math.max(0, n - 1)) / total)
    },
    goToToc: target => view.goTo(target),
    // Where you are now, to come back to after a jump.
    position: () => (isText ? { fraction: here.fraction } : view.lastLocation?.cfi ? { cfi: view.lastLocation.cfi } : null),
    goToPosition: p => (p.cfi ? view.goTo(p.cfi) : view.goToFraction(p.fraction ?? 0)),
    closePopup: closeFootnote,
    setTypography: ({ fontFamily, lineHeight, margins }) => {
      if (fontFamily) style.fontFamily = fontFamily
      if (lineHeight) style.lineHeight = lineHeight
      if (margins) renderer.setAttribute('max-inline-size', COLUMN[margins] ?? COLUMN.normal)
      applyStyle()
    },
    // The text of the chapter you're in (the book's current section), for AI summaries.
    chapterText: async () => {
      const doc = renderer.getContents?.()[0]?.doc
      return { chapter: here.chapter, text: clean(doc?.body?.innerText ?? doc?.body?.textContent ?? '') }
    },
    // Read aloud: sentences from the top of the visible page, then section by section.
    speech: {
      // Read from the selected text. Captures the selection now; reading starts when called.
      fromSelection: () => {
        if (!picked) return null
        const { doc, index } = picked
        const range = picked.range.cloneRange()
        doc.getSelection()?.removeAllRanges()
        return () => ({ win: doc.defaultView, index, sentences: sentencesFrom(sentencesIn(doc.body, { from: range }), range) })
      },
      start: () => {
        const { doc, index } = renderer.getContents?.()[0] ?? {}
        if (!doc) return null
        return { win: doc.defaultView, index, sentences: sentencesIn(doc.body, { from: here.range }) }
      },
      next: async current => {
        const index = (current?.index ?? -1) + 1
        if (index >= view.book.sections.length) return null
        await view.goTo(index)
        const contents = renderer.getContents?.().find(c => c.index === index) ?? renderer.getContents?.()[0]
        if (!contents?.doc) return null
        return { win: contents.doc.defaultView, index: contents.index, sentences: sentencesIn(contents.doc.body) }
      },
      // Turn to the page with this sentence when it's off screen.
      reveal: async (range, index) => {
        if (shown(range.getBoundingClientRect(), range)) return
        await view.goTo(view.getCFI(index, range)).catch(() => {})
      },
      // The same chapter, read again after it was reloaded (the old text is gone).
      reload: async current => {
        let contents = renderer.getContents?.().find(c => c.index === current.index)
        if (!contents?.doc) {
          await view.goTo(current.index)
          contents = renderer.getContents?.().find(c => c.index === current.index)
        }
        if (!contents?.doc) return null
        return { win: contents.doc.defaultView, index: contents.index, sentences: sentencesIn(contents.doc.body) }
      },
      watch: onRedraw => {
        const on = ({ detail }) => onRedraw(detail.index)
        view.addEventListener('load', on)
        return () => view.removeEventListener('load', on)
      },
      // A sentence that carries on over the page: once the voice has read the part on this
      // page (`progress` is how far into the sentence it is), turn to where it ends.
      follow: (range, index, progress) => {
        const rects = [...range.getClientRects()].filter(r => r.width > 0)
        const total = rects.reduce((sum, r) => sum + r.width, 0)
        if (!total) return true
        const here = rects.filter(r => shown(r, range)).reduce((sum, r) => sum + r.width, 0)
        if (here >= total - 1) return true // all on this page: nothing to follow
        if (progress < here / total) return false
        const end = range.cloneRange()
        end.collapse(false)
        view.goTo(view.getCFI(index, end)).catch(() => {})
        return true
      },
    },
    // Opened from a library-wide search: go to the first match in that part of the book.
    jumpToMatch: async ({ query, part }) => {
      for await (const result of view.search({ query, index: part })) {
        if (result === 'done') break
        const first = result.subitems?.[0] ?? (result.cfi ? result : null)
        if (first?.cfi) {
          await view.goTo(first.cfi)
          return true
        }
      }
      await view.goTo(part).catch(() => {})
      return false
    },
    highlights: () => highlights,
    addHighlight: color => {
      if (!picked) return
      const h = {
        id: newId(),
        cfi: view.getCFI(picked.index, picked.range),
        note: '',
        color,
        text: picked.text.slice(0, 600),
        label: here.chapter,
        pos: here.fraction,
        created: Date.now(),
      }
      highlights = [...highlights, h].sort((a, b) => a.pos - b.pos || a.created - b.created)
      view.addAnnotation(annotation(h))
      picked.doc.getSelection()?.removeAllRanges()
      picked = null
      changed()
      return h
    },
    updateHighlight: (id, patch) => {
      const h = highlights.find(x => x.id === id)
      if (!h) return
      Object.assign(h, patch)
      changed()
    },
    recolorHighlight: (id, color) => {
      const h = highlights.find(x => x.id === id)
      if (!h) return
      h.color = color
      view.addAnnotation(annotation(h))
      changed()
    },
    removeHighlight: id => {
      const h = highlights.find(x => x.id === id)
      if (!h) return
      view.deleteAnnotation(annotation(h))
      highlights = highlights.filter(x => x !== h)
      changed()
    },
    goToHighlight: h => view.goTo(h.cfi),
    clearSelection: () => {
      picked?.doc.getSelection()?.removeAllRanges()
      picked = null
    },
    setTheme: theme => {
      style.theme = theme
      applyStyle()
    },
    setFontSize: size => {
      style.fontSize = size
      applyStyle()
    },
    search: async (query, onResults) => {
      const run = ++searchRun
      const results = []
      view.clearSearch()
      onSearchStatus('Searching…')
      for await (const result of view.search({ query })) {
        if (run !== searchRun) return
        if (result === 'done') break
        if (result.progress != null) {
          onSearchStatus(`Searching… ${Math.round(result.progress * 100)}%`)
        } else if (result.subitems) {
          for (const item of result.subitems) results.push({ chapter: result.label, ...item })
          onResults(results)
        }
      }
      onSearchStatus(results.length ? `${results.length} ${results.length === 1 ? 'match' : 'matches'}` : 'No matches')
    },
    goToResult: cfi => view.goTo(cfi),
    clearSearch: () => {
      searchRun++
      view.clearSearch()
    },
    focus: () => view.focus(),
    destroy: async () => {
      closed = true
      closeFootnote()
      searchRun++
      view.close?.()
      view.remove()
    },
  }
}
