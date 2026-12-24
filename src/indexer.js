import { convertFileSrc, invoke } from '@tauri-apps/api/core'

// Library-wide search: each book's text is extracted once, in the background, and stored by
// the app (see search_index in lib.rs). Parts are separated by form feeds: PDF pages, ebook
// sections, or the chunks Lectio splits plain text into, so a match can open in the right place.

let indexed = new Set()
let queue = []
let running = false
let paused = false
let total = 0
const listeners = new Set()

export const onIndexChange = fn => listeners.add(fn)
const notify = () => listeners.forEach(fn => fn(indexProgress()))

export const indexProgress = () => ({ done: indexed.size, total })
export const isIndexed = id => indexed.has(id)

// Reading a book has priority: indexing waits while one is open.
export const pauseIndexing = value => {
  paused = value
  if (!value) run()
}

export const syncIndex = async books => {
  total = books.length
  indexed = new Set(await invoke('index_sync', { ids: books.map(b => b.id) }))
  queue = books.filter(b => !indexed.has(b.id))
  notify()
  run()
}

const breathe = () => new Promise(resolve => setTimeout(resolve, 0))
const waitWhilePaused = async () => {
  while (paused) await new Promise(resolve => setTimeout(resolve, 500))
}

const run = async () => {
  if (running) return
  running = true
  try {
    while (queue.length) {
      await waitWhilePaused()
      const book = queue.shift()
      let text = ''
      try {
        text = await extractText(book)
      } catch (error) {
        console.warn('Could not index', book.title, error)
      }
      try {
        await invoke('save_index', new TextEncoder().encode(text), { headers: { 'x-book-id': book.id } })
        indexed.add(book.id)
      } catch (error) {
        console.warn('Could not save the index for', book.title, error)
      }
      notify()
      await breathe()
    }
  } finally {
    running = false
  }
}

const clean = text => text.replace(/[\f\s]+/g, ' ').trim()

export const extractText = async book => {
  const url = convertFileSrc(book.path)
  if (book.format === 'cbz') return ''
  if (book.format === 'pdf') return pdfText(url)
  if (book.format === 'txt') {
    // The same chunks the reader makes of a text file (150 paragraphs each).
    const paragraphs = (await (await fetch(url)).text()).replace(/\r\n?/g, '\n').split(/\n\s*\n/)
    const parts = []
    for (let i = 0; i < paragraphs.length; i += 150) parts.push(clean(paragraphs.slice(i, i + 150).join(' ')))
    return parts.join('\f')
  }
  const { makeBook } = await import('foliate-js/view.js')
  const blob = await (await fetch(url)).blob()
  const parsed = await makeBook(new File([blob], `${book.title}.${book.format}`))
  const parts = []
  for (const section of parsed.sections ?? []) {
    await waitWhilePaused()
    const doc = section.createDocument ? await section.createDocument().catch(() => null) : null
    parts.push(clean(doc?.body?.textContent ?? ''))
    await breathe()
  }
  return parts.join('\f')
}

const pdfText = async url => {
  const { pdfjs, pdfOptions } = await import('./pdfjs.js')
  const task = pdfjs.getDocument({ url, ...pdfOptions })
  try {
    const doc = await task.promise
    const parts = []
    for (let n = 1; n <= doc.numPages; n++) {
      await waitWhilePaused()
      const page = await doc.getPage(n)
      const content = await page.getTextContent()
      parts.push(clean(content.items.map(i => i.str ?? '').join(' ')))
      page.cleanup()
      if (n % 10 === 0) await breathe()
    }
    return parts.join('\f')
  } finally {
    await task.destroy()
  }
}

export const searchText = (query, books) => invoke('search_index', { query, ids: books.map(b => b.id) })
