import { invoke, convertFileSrc } from '@tauri-apps/api/core'
import { isCoverless, markCoverless } from './store.js'

const COVER_WIDTH = 360
const CONCURRENCY = 2

const queue = []
const pending = new Set()
let active = 0

const observer = new IntersectionObserver(
  entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      observer.unobserve(entry.target)
      enqueue(entry.target.book)
    }
  },
  { rootMargin: '400px 0px' },
)

export const coverSrc = book => (book.cover ? convertFileSrc(book.cover) : null)

// Covers are rendered once, when the card first scrolls near view, then cached on disk by Rust.
export const watchCover = (el, book) => {
  if (book.cover || book.format === 'txt' || isCoverless(book.id)) return
  el.book = book
  observer.observe(el)
}

export const resetCoverQueue = () => {
  observer.disconnect()
  queue.length = 0
}

const enqueue = book => {
  if (pending.has(book.id)) return
  pending.add(book.id)
  queue.push(book)
  pump()
}

const pump = () => {
  while (active < CONCURRENCY && queue.length) {
    const book = queue.shift()
    active++
    makeCover(book)
      .then(path => {
        book.cover = path
        const src = convertFileSrc(path)
        for (const card of document.querySelectorAll(`[data-cover-id="${book.id}"]`)) {
          showCover(card, src)
        }
      })
      .catch(() => markCoverless(book.id))
      .finally(() => {
        active--
        pending.delete(book.id)
        pump()
      })
  }
}

export const showCover = (coverEl, src) => {
  let img = coverEl.querySelector('img')
  if (!img) {
    img = document.createElement('img')
    img.alt = ''
    img.decoding = 'async'
    coverEl.prepend(img)
  }
  img.onload = () => coverEl.classList.add('has-image')
  img.src = src
}

const makeCover = async book => {
  const url = convertFileSrc(book.path)
  const canvas = book.format === 'pdf' ? await renderPdfCover(url) : await renderEbookCover(url, book)
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82))
  if (!blob) throw new Error('cover encode failed')
  return invoke('save_cover', new Uint8Array(await blob.arrayBuffer()), {
    headers: { 'x-book-id': book.id },
  })
}

const renderPdfCover = async url => {
  const { pdfjs, pdfOptions } = await import('./pdfjs.js')
  const task = pdfjs.getDocument({ url, ...pdfOptions, disableAutoFetch: true, disableStream: true })
  try {
    const doc = await task.promise
    const page = await coverPage(doc)
    const scale = COVER_WIDTH / page.getViewport({ scale: 1 }).width
    const viewport = page.getViewport({ scale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(viewport.width)
    canvas.height = Math.round(viewport.height)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvas, canvasContext: ctx, viewport }).promise
    return canvas
  } finally {
    await task.destroy()
  }
}

// Some scans start with the spine or a wraparound spread; use the first book-shaped page.
const coverPage = async doc => {
  const first = await doc.getPage(1)
  for (let n = 1; n <= Math.min(3, doc.numPages); n++) {
    const page = n === 1 ? first : await doc.getPage(n)
    const { width, height } = page.getViewport({ scale: 1 })
    if (width / height >= 0.5 && width / height <= 1) return page
  }
  return first
}

const renderEbookCover = async (url, book) => {
  const { makeBook } = await import('foliate-js/view.js')
  const res = await fetch(url)
  if (!res.ok) throw new Error(res.statusText)
  const file = new File([await res.blob()], `${book.title}.${book.format}`)
  const parsed = await makeBook(file)
  const image = await parsed.getCover?.()
  if (!image) throw new Error('no cover')
  const bitmap = await createImageBitmap(image)
  const canvas = document.createElement('canvas')
  canvas.width = COVER_WIDTH
  canvas.height = Math.round((bitmap.height / bitmap.width) * COVER_WIDTH)
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas
}
