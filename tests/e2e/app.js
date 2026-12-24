import { chromium, test as base, expect } from '@playwright/test'

export const CDP = process.env.LECTIO_CDP ?? 'http://localhost:9223'
export const KEY = 'lectio:v1'

// The Lectio window, reached over WebView2's remote debugging port.
export const connect = async () => {
  const browser = await chromium.connectOverCDP(CDP)
  const page = browser.contexts().flatMap(c => c.pages()).find(p => /localhost:5173|tauri\.localhost/.test(p.url()))
  if (!page) throw new Error(`No Lectio window found at ${CDP}. Start the app with remote debugging (see playwright.config.js).`)
  return { browser, page }
}

// Replace the app's saved state and reload. The app writes its state when the page unloads,
// so writes are blocked until the reload has happened.
export const loadState = (page, json) => page.evaluate(([key, json]) => {
  localStorage.setItem(key, json)
  Storage.prototype.setItem = () => {}
  location.reload()
}, [KEY, json])

export const test = base.extend({
  // eslint-disable-next-line no-empty-pattern
  app: [async ({}, use) => {
    const { page } = await connect()
    await use(page)
  }, { scope: 'worker' }],
  page: async ({ app }, use) => {
    await toLibrary(app)
    await use(app)
  },
})

export { expect }

export const invoke = (page, cmd, args) => page.evaluate(([cmd, args]) => window.__TAURI_INTERNALS__.invoke(cmd, args), [cmd, args])

export const toLibrary = async page => {
  if (await page.locator('#reader:not([hidden])').count()) {
    await page.locator('#r-back').click()
  }
  await page.locator('#library:not([hidden])').waitFor()
  if (!(await page.locator('#genre-nav .genre-link').count())) await page.locator('#genre-nav .genre-link').first().waitFor()
  // Back to All books with an empty search.
  await searchLibrary(page, '')
  await page.locator('#genre-nav [data-all]').click()
}

// Type into the library search, which works whether the sidebar is open or collapsed.
export const searchLibrary = (page, text) => page.evaluate(text => {
  const input = document.getElementById('search')
  input.value = text
  input.dispatchEvent(new Event('input', { bubbles: true }))
}, text)

// Pick real books from the library: the largest EPUB and the largest PDF with text.
export const pickBooks = async page => {
  const { books } = await invoke(page, 'list_books')
  const placed = books.filter(b => b.category)
  const epub = placed.filter(b => b.format === 'epub').sort((a, b) => b.size - a.size)[0]
  const pdf = placed.filter(b => b.format === 'pdf').sort((a, b) => b.size - a.size)[0]
  return { books: placed, epub, pdf }
}

export const openBook = async (page, book) => {
  await toLibrary(page)
  await searchLibrary(page, book.title.slice(0, 40))
  await page.locator(`.book[data-path="${CSS.escape(book.path)}"]`).first().click()
  if (book.format === 'pdf') {
    await page.locator('.pdfViewer .page .textLayer span').first().waitFor({ timeout: 30_000 })
  } else {
    await page.waitForFunction(() => document.querySelector('foliate-view')?.renderer?.getContents?.()[0]?.doc?.body?.innerText?.length > 200, null, { timeout: 30_000 })
  }
  await page.locator('#r-pos').filter({ hasText: /\d/ }).waitFor()
}

export const CSS = { escape: s => s.replace(/["\\]/g, '\\$&') }

// The current page number in the footer.
export const pageNumber = page => page.locator('#page-input').inputValue()

// After a jump foliate can report the position twice; wait until two readings agree.
export const settledPage = async page => {
  let last = null
  await expect.poll(async () => {
    const now = await pageNumber(page)
    const same = now === last
    last = now
    return same
  }, { intervals: [350] }).toBe(true)
  return Number(last)
}

// Select some visible text in the open EPUB, as a reader would with the mouse.
export const selectEbookText = (page, from = 0, to = 40) => page.evaluate(([from, to]) => {
  const { doc } = document.querySelector('foliate-view').renderer.getContents()[0]
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
  const frame = doc.defaultView.frameElement.getBoundingClientRect()
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.textContent.trim().length < 60) continue
    const probe = doc.createRange()
    probe.setStart(node, 0)
    probe.setEnd(node, 40)
    const b = probe.getBoundingClientRect()
    if (b.width && b.left + frame.left > 0 && b.left + frame.left < innerWidth && b.top > 0) {
      const r = doc.createRange()
      r.setStart(node, from)
      r.setEnd(node, to)
      doc.getSelection().removeAllRanges()
      doc.getSelection().addRange(r)
      doc.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
      return true
    }
  }
  return false
}, [from, to])

// Errors the app logged while a test ran, ignoring pdf.js font and stream warnings.
export const watchErrors = page => {
  const errors = []
  const onConsole = msg => {
    if (msg.type() === 'error' && !/favicon|Transport destroyed|Worker was terminated/.test(msg.text())) errors.push(msg.text())
  }
  const onError = e => errors.push(String(e))
  page.on('console', onConsole)
  page.on('pageerror', onError)
  return () => {
    page.off('console', onConsole)
    page.off('pageerror', onError)
    return errors
  }
}
