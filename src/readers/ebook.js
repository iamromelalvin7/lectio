import 'foliate-js/view.js'
import { Overlayer } from 'foliate-js/overlayer.js'
import { HIGHLIGHT_COLORS, newId } from '../highlights.js'
import { themeById } from '../themes.js'

const bookCSS = ({ theme, fontSize }) => {
  const { book: t, dark } = themeById(theme)
  return `
    html { color-scheme: ${dark ? 'dark' : 'light'}; }
    html, body { color: ${t.fg} !important; background: ${t.bg} !important; }
    html { font-size: ${fontSize}px !important; }
    p, li, blockquote, dd, div:not(:has(*)) { font-size: 1rem !important; line-height: 1.6; }
    a:link, a:visited { color: ${t.link}; }
    img, svg { max-width: 100%; }
    pre { white-space: pre-wrap !important; }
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

export const createEbookEngine = async (stage, { url, book, saved, settings, onProgress, onSearchStatus, onKey, onSelect, onPointerDown, openExternal, highlights: savedHighlights = [], onHighlightsChange }) => {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Could not read the file (${res.status})`)
  const blob = await res.blob()

  const view = document.createElement('foliate-view')
  view.className = 'ebook-view'
  stage.replaceChildren(view)

  const isText = book.format === 'txt'
  await view.open(isText
    ? makeTextBook(await blob.text(), book.title)
    : new File([blob], `${book.title}.${book.format}`))

  const renderer = view.renderer
  renderer.setAttribute('margin', '44px')
  renderer.setAttribute('gap', '7%')
  renderer.setAttribute('max-inline-size', '680px')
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

  const style = { theme: settings.theme, fontSize: settings.fontSize }
  const applyStyle = () => renderer.setStyles?.(bookCSS(style))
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
    here = { fraction, chapter: tocItem?.label?.trim() ?? '' }
    // Page numbers: the printed ones if the book lists them, else foliate's locations.
    const pageNumbers = pageList
      ? { page: pageItem?.label ?? '–', pages: pageList.length, lastPage: pageList.at(-1).label }
      : location?.total ? { page: location.current + 1, pages: location.total } : {}
    syncGutter()
    onProgress({
      fraction,
      chapter: tocItem?.label?.trim() ?? '',
      location,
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
    doc.addEventListener('pointerdown', () => onPointerDown?.())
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
    highlights: () => highlights,
    addHighlight: color => {
      if (!picked) return
      const h = {
        id: newId(),
        cfi: view.getCFI(picked.index, picked.range),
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
      searchRun++
      view.close?.()
      view.remove()
    },
  }
}
