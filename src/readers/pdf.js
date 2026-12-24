import 'pdfjs-dist/web/pdf_viewer.css'
import { pdfjs, pdfOptions } from '../pdfjs.js'
import { HIGHLIGHT_COLORS, mergeRects, newId } from '../highlights.js'
import { sentenceTexts, sentencesFrom, sentencesIn } from '../tts.js'

const MIN_SCALE = 0.25
const MAX_SCALE = 5
const PRESETS = { 'page-width': 'Fit', 'page-fit': 'Page', auto: 'Fit' }

export const createPdfEngine = async (stage, { url, saved, settings, onProgress, onSearchStatus, onSelect, onJump, openExternal, highlights: savedHighlights = [], onHighlightsChange }) => {
  const { EventBus, FindState, PDFFindController, PDFLinkService, PDFViewer, ScrollMode, SpreadMode } =
    await import('pdfjs-dist/web/pdf_viewer.mjs')

  stage.innerHTML = '<div class="pdf-scroll" tabindex="0"><div class="pdfViewer"></div></div>'
  const container = stage.firstElementChild

  const eventBus = new EventBus()
  const linkService = new PDFLinkService({ eventBus })
  const findController = new PDFFindController({ eventBus, linkService })
  const viewer = new PDFViewer({ container, eventBus, linkService, findController })
  linkService.setViewer(viewer)

  const loadingTask = pdfjs.getDocument({ url, ...pdfOptions })
  const doc = await loadingTask.promise
  viewer.setDocument(doc)
  linkService.setDocument(doc)

  const total = doc.numPages

  // spread: two facing pages at a time; single: one page at a time; scroll: continuous pages.
  let layout = settings?.pdfLayout ?? 'scroll'
  const applyLayout = (refit = false) => {
    const paged = layout !== 'scroll'
    viewer.scrollMode = paged ? ScrollMode.PAGE : ScrollMode.VERTICAL
    viewer.spreadMode = layout === 'spread' ? SpreadMode.ODD : SpreadMode.NONE
    // Page-at-a-time views fit the whole page; the continuous view fits the width.
    if (refit || viewer.currentScaleValue in PRESETS) viewer.currentScaleValue = paged ? 'page-fit' : 'auto'
  }

  // Chapters from the PDF's outline: where each top-level entry starts, for the chapter name
  // in the footer and the time left in it.
  // Asked for now, awaited after the pages are set up: waiting here could miss pdf.js's
  // pagesinit event on large files, and the book would never finish opening.
  const outlineReady = doc.getOutline().catch(() => null)
  let outline = null
  let chapters = []
  const loadChapters = async () => {
    const found = []
    for (const item of outline ?? []) {
      try {
        const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest
        if (!Array.isArray(dest) || !dest[0]) continue
        const index = typeof dest[0] === 'object' ? await doc.getPageIndex(dest[0]) : dest[0]
        if (Number.isInteger(index)) found.push({ label: item.title?.trim() ?? '', page: index + 1 })
      } catch {}
    }
    chapters = found.sort((a, b) => a.page - b.page)
    report()
  }
  const chapterAt = page => {
    let at = -1
    for (let i = 0; i < chapters.length; i++) if (chapters[i].page <= page) at = i
    if (at === -1) return null
    return { label: chapters[at].label, start: chapters[at].page, end: (chapters[at + 1]?.page ?? total + 1) - 1 }
  }

  // In two-page spreads pdf.js calls the right-hand page current. Report the page you asked
  // for while it's showing, otherwise the left-hand page, as in a printed book.
  let wanted = null
  const shownPage = () => {
    const current = viewer.currentPageNumber
    if (layout !== 'spread') return current
    const left = current % 2 ? current : current - 1
    if (wanted === left || wanted === left + 1) return wanted
    wanted = null
    return left
  }
  const goTo = n => {
    wanted = Math.min(total, Math.max(1, n))
    viewer.currentPageNumber = wanted
    report()
  }

  const report = () => {
    const page = shownPage()
    const chapter = chapterAt(page)
    onProgress({
      fraction: total > 1 ? (page - 1) / (total - 1) : 1,
      read: page / total,
      page,
      pages: total,
      chapter: chapter?.label ?? '',
      chapterEnd: chapter?.end ?? null,
      zoom: zoomLabel(),
      save: { page, scale: viewer.currentScaleValue },
    })
  }

  const zoomLabel = () => `${Math.round(viewer.currentScale * 100)}%`

  await new Promise(resolve => {
    eventBus.on('pagesinit', () => {
      viewer.currentScaleValue = saved?.scale ?? 'auto'
      applyLayout()
      if (saved?.page) viewer.currentPageNumber = Math.min(saved.page, total)
      resolve()
    }, { once: true })
  })

  outline = await outlineReady
  eventBus.on('pagechanging', report)

  // Selections come from pdf.js's text layer; scanned pages have none, so nothing to select.
  const clean = text => text.replace(/\s+/g, ' ').trim()
  const contextOf = (layer, text) => {
    const pageText = clean([...layer.querySelectorAll('span:not(.markedContent)')].map(s => s.textContent).join(' '))
    const at = pageText.indexOf(text.slice(0, 40))
    if (at === -1) return pageText.slice(0, 2000)
    return pageText.slice(Math.max(0, at - 1000), at + text.length + 1000)
  }
  // Highlights: rectangles per page, as fractions of the page, drawn under the text layer.
  let highlights = [...savedHighlights]
  let picked = null // the live selection: { range, text }
  let suppressUntil = 0
  const changed = () => onHighlightsChange?.(highlights)
  const pageDiv = n => viewer.getPageView(n - 1)?.div
  const pageBox = div => {
    const r = div.getBoundingClientRect()
    return { left: r.left + div.clientLeft, top: r.top + div.clientTop, width: div.clientWidth, height: div.clientHeight }
  }
  const drawPage = n => {
    const div = pageDiv(n)
    if (!div) return
    div.querySelector('.hl-layer')?.remove()
    const marks = highlights.flatMap(h => h.parts.filter(p => p.page === n).flatMap(p => p.rects.map(r => [h, r])))
    if (!marks.length) return
    const layer = document.createElement('div')
    layer.className = 'hl-layer'
    for (const [h, [x, y, w, hgt]] of marks) {
      const mark = document.createElement('div')
      mark.className = 'hl-mark'
      mark.dataset.id = h.id
      mark.style.cssText = `left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${hgt * 100}%;background:${HIGHLIGHT_COLORS[h.color] ?? HIGHLIGHT_COLORS.yellow}`
      layer.append(mark)
    }
    const text = div.querySelector('.textLayer')
    text ? div.insertBefore(layer, text) : div.append(layer)
  }
  const redraw = h => new Set(h.parts.map(p => p.page)).forEach(drawPage)
  eventBus.on('pagerendered', ({ pageNumber }) => drawPage(pageNumber))
  eventBus.on('textlayerrendered', ({ pageNumber }) => drawPage(pageNumber))

  // Clicking a highlight opens the selection menu for it (recolour, remove, define, explain).
  container.addEventListener('click', e => {
    if (!document.getSelection()?.isCollapsed) return
    const div = e.target.closest('.page')
    const page = Number(div?.dataset.pageNumber)
    if (!page) return
    const box = pageBox(div)
    const fx = (e.clientX - box.left) / box.width
    const fy = (e.clientY - box.top) / box.height
    const h = highlights.find(x => x.parts.some(p => p.page === page &&
      p.rects.some(([x0, y0, w, hgt]) => fx >= x0 && fx <= x0 + w && fy >= y0 && fy <= y0 + hgt)))
    if (!h) return
    suppressUntil = performance.now() + 400
    const rects = [...container.querySelectorAll(`.hl-mark[data-id="${h.id}"]`)].map(m => m.getBoundingClientRect())
    const rect = {
      left: Math.min(...rects.map(r => r.left)), right: Math.max(...rects.map(r => r.right)),
      top: Math.min(...rects.map(r => r.top)), bottom: Math.max(...rects.map(r => r.bottom)),
    }
    const layer = div.querySelector('.textLayer')
    onSelect?.({ text: h.text, context: layer ? contextOf(layer, h.text) : '', rect, highlightId: h.id, color: h.color })
  })

  // A selection as highlight geometry: per page, merged line boxes as fractions of the page.
  const selectionParts = range => {
    const pages = [...container.querySelectorAll('.page')]
    const byPage = new Map()
    for (const r of range.getClientRects()) {
      const cx = r.left + r.width / 2
      const cy = r.top + r.height / 2
      const div = pages.find(p => {
        const b = p.getBoundingClientRect()
        return cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom
      })
      if (!div) continue
      const n = Number(div.dataset.pageNumber)
      if (!byPage.has(n)) byPage.set(n, { div, rects: [] })
      byPage.get(n).rects.push(r)
    }
    const round = v => Math.round(v * 10000) / 10000
    return [...byPage].sort(([a], [b]) => a - b).map(([page, { div, rects }]) => {
      const box = pageBox(div)
      return {
        page,
        rects: mergeRects(rects).map(b => [
          round((b.left - box.left) / box.width), round((b.top - box.top) / box.height),
          round((b.right - b.left) / box.width), round((b.bottom - b.top) / box.height),
        ]),
      }
    }).filter(p => p.rects.length)
  }
  const intersects = ([ax, ay, aw, ah], [bx, by, bw, bh]) =>
    Math.min(ax + aw, bx + bw) - Math.max(ax, bx) > 0.002 && Math.min(ay + ah, by + bh) - Math.max(ay, by) > 0.002
  const overlapping = parts => highlights.filter(h => h.parts.some(hp => parts.some(sp =>
    sp.page === hp.page && sp.rects.some(a => hp.rects.some(b => intersects(a, b))))))

  const reportSelection = () => {
    const selected = document.getSelection()
    const text = clean(selected?.toString() ?? '')
    if (!selected || selected.isCollapsed || !text || !container.contains(selected.anchorNode)) {
      if (performance.now() < suppressUntil) return
      picked = null
      return onSelect?.(null)
    }
    const range = selected.getRangeAt(0)
    picked = { range: range.cloneRange(), text }
    const over = overlapping(selectionParts(range))
    const anchor = selected.anchorNode.nodeType === 1 ? selected.anchorNode : selected.anchorNode.parentElement
    const layer = anchor?.closest('.textLayer')
    const r = range.getBoundingClientRect()
    onSelect?.({
      text,
      context: layer ? contextOf(layer, text) : '',
      rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
      // Selecting highlighted text acts on that highlight: recolour or remove it.
      highlightId: over[0]?.id,
      highlightIds: over.map(h => h.id),
      color: over[0]?.color,
    })
  }
  const onSelectionChange = () => {
    if (document.getSelection()?.isCollapsed && performance.now() >= suppressUntil) onSelect?.(null)
  }
  container.addEventListener('pointerup', () => requestAnimationFrame(reportSelection))
  container.addEventListener('keyup', e => e.shiftKey && reportSelection())
  container.addEventListener('scroll', () => onSelect?.(null), { passive: true })
  document.addEventListener('selectionchange', onSelectionChange)
  eventBus.on('scalechanging', report)

  eventBus.on('updatefindmatchescount', ({ matchesCount }) => {
    onSearchStatus(matchesCount.total
      ? `${matchesCount.current} of ${matchesCount.total}`
      : 'Searching…')
  })
  eventBus.on('updatefindcontrolstate', ({ state, matchesCount }) => {
    if (state === FindState.NOT_FOUND) onSearchStatus('No matches')
    else if (matchesCount?.total) onSearchStatus(`${matchesCount.current} of ${matchesCount.total}`)
  })

  // Web links open in the system browser; the webview itself never navigates away. Links
  // inside the PDF are jumps, so remember where you were first.
  container.addEventListener('click', e => {
    const link = e.target.closest('a[href]')
    if (link && link.closest('.annotationLayer') && !/^(https?|mailto):/i.test(link.href)) onJump?.()
    if (!link || !/^(https?|mailto):/i.test(link.href)) return
    e.preventDefault()
    e.stopPropagation()
    openExternal(link.href)
  }, true)

  // external: the wheel happened outside the page area (fullscreen edge strips), so the
  // browser won't scroll the pages by itself and we do it here.
  let lastTurn = 0
  const wheel = (e, external = false) => {
    if (e.ctrlKey) {
      e.preventDefault()
      zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1)
      return
    }
    if (Math.abs(e.deltaY) < 1) return
    // In page views, the wheel scrolls a zoomed page first and turns once it reaches the edge.
    const down = e.deltaY > 0
    // pdf.js pads each page, so a fitted page still overflows by a few dozen pixels; treat that slack as the edge.
    const slack = 40
    const atEdge = down
      ? container.scrollTop + container.clientHeight >= container.scrollHeight - slack
      : container.scrollTop <= slack
    if (layout === 'scroll' || !atEdge) {
      if (external) {
        e.preventDefault()
        container.scrollTop += e.deltaY
      }
      return
    }
    e.preventDefault()
    if (Math.abs(e.deltaY) < 4 || performance.now() - lastTurn < 350) return
    lastTurn = performance.now()
    down ? viewer.nextPage() : viewer.previousPage()
  }
  container.addEventListener('wheel', e => wheel(e), { passive: false })

  const zoomBy = factor => {
    viewer.currentScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, viewer.currentScale * factor))
  }

  let lastQuery = ''
  const find = (type, findPrevious = false) =>
    eventBus.dispatch('find', {
      source: null,
      type,
      query: lastQuery,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious,
      matchDiacritics: false,
    })

  const toTocItems = items =>
    (items ?? []).map(item => ({
      label: item.title,
      target: item.dest ?? item.url ?? null,
      subitems: toTocItems(item.items),
    }))

  report()
  loadChapters()
  container.focus({ preventScroll: true })

  const pageText = async n => {
    const content = await (await doc.getPage(n)).getTextContent()
    return clean(content.items.map(i => i.str).join(' '))
  }

  // Read aloud works on the rendered text layer of the page you're on.
  const textLayerOf = n => new Promise(resolve => {
    const ready = () => pageDiv(n)?.querySelector('.textLayer span') && pageDiv(n).querySelector('.textLayer')
    if (ready()) return resolve(ready())
    const on = ({ pageNumber }) => {
      if (pageNumber !== n) return
      eventBus.off('textlayerrendered', on)
      resolve(ready())
    }
    eventBus.on('textlayerrendered', on)
    setTimeout(() => {
      eventBus.off('textlayerrendered', on)
      resolve(ready())
    }, 4000)
  })
  const speechBlock = async n => {
    viewer.currentPageNumber = n
    const layer = await textLayerOf(n)
    return { win: window, index: n, sentences: layer ? sentencesIn(layer, { spaced: true }) : [] }
  }

  const engine = {
    kind: 'pdf',
    // Up/down scroll the continuous view; in page views they turn pages.
    get scrollsNatively() { return layout === 'scroll' },
    setLayout: next => {
      if (next === layout) return
      const page = viewer.currentPageNumber
      layout = next
      applyLayout(true)
      viewer.currentPageNumber = page
    },
    toc: toTocItems(outline),
    pages: total,
    position: () => ({ page: shownPage() }),
    goToPosition: p => goTo(p.page),
    // Text for AI summaries: the chapter you're in (up to 40 pages), or the pages around you.
    chapterText: async () => {
      const page = viewer.currentPageNumber
      const chapter = chapterAt(page)
      const from = chapter ? chapter.start : Math.max(1, page - 3)
      const to = chapter ? Math.min(chapter.end, chapter.start + 39) : Math.min(total, page + 3)
      const parts = []
      for (let n = from; n <= to; n++) parts.push(await pageText(n))
      return { chapter: chapter?.label || `Pages ${from}–${to}`, text: parts.join('\n\n') }
    },
    speech: {
      // Read from the selected text, on its page.
      fromSelection: () => {
        if (!picked) return null
        const range = picked.range.cloneRange()
        const start = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement
        const layer = start?.closest('.textLayer')
        const n = Number(start?.closest('.page')?.dataset.pageNumber)
        if (!layer || !n) return null
        document.getSelection()?.removeAllRanges()
        return () => ({ win: window, index: n, sentences: sentencesFrom(sentencesIn(layer, { spaced: true }), range) })
      },
      start: () => null, // see startAsync below: PDFs wait for the page's text layer
      next: async current => {
        const n = (current?.index ?? shownPage() - 1) + 1
        return n > total ? null : speechBlock(n)
      },
      // The next page's opening sentences, read from its text without turning to it.
      peek: async current => (current.index < total ? sentenceTexts(await pageText(current.index + 1)).slice(0, 2) : []),
      reveal: async range => {
        const r = range.getBoundingClientRect()
        const box = container.getBoundingClientRect()
        if (r.top < box.top || r.bottom > box.bottom) range.startContainer.parentElement?.scrollIntoView({ block: 'center' })
      },
      // The page's text layer is drawn again on zoom (and after scrolling far away): read it again.
      reload: current => speechBlock(current.index),
      watch: onRedraw => {
        const on = ({ pageNumber }) => onRedraw(pageNumber)
        eventBus.on('textlayerrendered', on)
        return () => eventBus.off('textlayerrendered', on)
      },
    },
    // Page previews for the Pages tab.
    renderThumb: async (n, canvas, width = 120) => {
      const page = await doc.getPage(n)
      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: (width * devicePixelRatio) / base.width })
      canvas.width = Math.round(viewport.width)
      canvas.height = Math.round(viewport.height)
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise
    },
    pageRatio: async () => {
      const v = (await doc.getPage(1)).getViewport({ scale: 1 })
      return v.height / v.width
    },
    jumpToMatch: async ({ query, part }) => {
      goTo(part + 1)
      lastQuery = query
      find('')
      return true
    },
    next: () => viewer.nextPage(),
    wheel: e => wheel(e, true),
    ownsWheel: target => container.contains(target),
    prev: () => viewer.previousPage(),
    goToFraction: f => goTo(Math.round(f * (total - 1)) + 1),
    goToPage: value => {
      const n = parseInt(value, 10)
      if (Number.isFinite(n)) goTo(n)
    },
    highlights: () => highlights,
    addHighlight: color => {
      if (!picked) return
      const parts = selectionParts(picked.range)
      if (!parts.length) return
      const h = {
        id: newId(),
        parts,
        color,
        text: picked.text.slice(0, 600),
        note: '',
        label: `Page ${parts[0].page}`,
        pos: parts[0].page + parts[0].rects[0][1],
        created: Date.now(),
      }
      highlights = [...highlights, h].sort((a, b) => a.pos - b.pos || a.created - b.created)
      document.getSelection()?.removeAllRanges()
      picked = null
      redraw(h)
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
      redraw(h)
      changed()
    },
    removeHighlight: id => {
      const h = highlights.find(x => x.id === id)
      if (!h) return
      highlights = highlights.filter(x => x !== h)
      redraw(h)
      changed()
    },
    goToHighlight: h => goTo(h.parts[0].page),
    clearSelection: () => {
      if (picked) document.getSelection()?.removeAllRanges()
      picked = null
    },
    goToToc: target => {
      if (typeof target === 'string' && /^https?:/i.test(target)) openExternal(target)
      else if (target) linkService.goToDestination(target)
    },
    zoomLabel: () => zoomLabel(),
    zoomIn: () => zoomBy(1.15),
    // Any zoom you type, as a percentage.
    setZoom: percent => {
      viewer.currentScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, percent / 100))
      return zoomLabel()
    },
    zoomOut: () => zoomBy(1 / 1.15),
    zoomFit: () => { viewer.currentScaleValue = viewer.currentScaleValue === 'page-fit' ? 'page-width' : 'page-fit' },
    search: query => {
      lastQuery = query
      find('')
    },
    searchNext: () => find('again'),
    searchPrev: () => find('again', true),
    clearSearch: () => {
      lastQuery = ''
      eventBus.dispatch('findbarclose', { source: null })
    },
    focus: () => container.focus({ preventScroll: true }),
    destroy: async () => {
      document.removeEventListener('selectionchange', onSelectionChange)
      viewer.setDocument(null)
      linkService.setDocument(null)
      await loadingTask.destroy()
      stage.replaceChildren()
    },
  }
  // Reading aloud starts on the page you're on, once its text layer is ready.
  engine.speech.startAsync = () => speechBlock(shownPage())
  return engine
}
