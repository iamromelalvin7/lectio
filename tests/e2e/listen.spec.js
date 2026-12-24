import { expect, invoke, openBook, pickBooks, test, watchErrors } from './app.js'

// Read aloud with Kokoro, made offline in Rust. Runs at volume 0 during tests (global-setup.js).
test.describe('Read aloud (Kokoro)', () => {
  let books
  test.beforeAll(async ({ app }) => {
    books = await pickBooks(app)
  })

  const audio = page => page.evaluate(() => {
    const a = document.getElementById('tts-audio')
    return a ? { playing: !a.paused && a.currentTime > 0, paused: a.paused, time: a.currentTime, src: a.src, rate: a.playbackRate } : null
  })

  // The marked sentence: how long it is, and whether it's really on screen (its text still in
  // the page, painted with a visible colour, and inside the visible part of the book).
  const mark = (page, kind) => page.evaluate(kind => {
    const view = document.querySelector('foliate-view')
    const docs = kind === 'pdf' ? [document] : view.renderer.getContents().map(c => c.doc)
    for (const doc of docs) {
      const range = [...(doc.defaultView.CSS.highlights.get('lectio-tts') ?? [])][0]
      if (!range) continue
      const node = range.startContainer
      const frame = doc.defaultView.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 }
      const box = (kind === 'pdf' ? document.querySelector('.pdf-scroll') : view)?.getBoundingClientRect()
      const r = [...range.getClientRects()].find(r => r.width > 0)
      const x = r && frame.left + r.left + r.width / 2
      const y = r && frame.top + r.top + r.height / 2
      const onScreen = Boolean(r && box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)
      return { length: range.toString().trim().length, live: node.isConnected, onScreen }
    }
    return { length: 0, live: false, onScreen: false }
  }, kind)
  const marked = async (page, kind) => (await mark(page, kind)).length
  const showsMark = async (page, kind) => {
    const m = await mark(page, kind)
    return m.length > 0 && m.live && m.onScreen
  }

  for (const kind of ['epub', 'pdf']) {
    test(`reads a ${kind.toUpperCase()} aloud, sentence after sentence, with pause, speed and stop`, async ({ page }) => {
      test.setTimeout(300_000)
      const book = books[kind]
      test.skip(!book, `No ${kind} in the library`)
      const stop = watchErrors(page)
      await openBook(page, book)
      await page.locator('#r-listen').click()
      await expect(page.locator('#tts-bar')).toBeVisible()
      await expect(page.locator('#r-listen')).toHaveAttribute('aria-pressed', 'true')
      // The first time, this includes the one-time model download.
      await expect.poll(async () => (await audio(page))?.playing, { timeout: 240_000 }).toBe(true)
      expect(['built-in', 'downloaded']).toContain(await invoke(page, 'kokoro_status'))
      // The menu lists the voices that are installed.
      const installed = await invoke(page, 'kokoro_voices')
      await expect(page.locator('#tts-voice optgroup[label="Kokoro (offline)"] option')).toHaveCount(Math.max(1, installed.length))
      await expect.poll(() => showsMark(page, kind)).toBe(true)
      // The mark is painted: the page's style has a colour for it.
      expect(await page.evaluate(kind => {
        const docs = kind === 'pdf' ? [document] : document.querySelector('foliate-view').renderer.getContents().map(c => c.doc)
        return docs.every(doc => [...doc.styleSheets].some(sheet => {
          try { return [...sheet.cssRules].some(rule => rule.cssText.includes('::highlight(lectio-tts)')) } catch { return false }
        }))
      }, kind)).toBe(true)

      // A bigger size (zoom in PDFs) redraws the page; the sentence stays marked and in view.
      await page.locator('#font-up').click()
      await expect.poll(() => showsMark(page, kind), { timeout: 20_000 }).toBe(true)
      await page.locator('#font-down').click()
      await expect.poll(() => showsMark(page, kind), { timeout: 20_000 }).toBe(true)

      // A real pause: the sentence stops where it is and carries on from there.
      await page.locator('#tts-play').click()
      await expect(page.locator('#tts-play')).toHaveAttribute('aria-label', 'Resume')
      const held = await audio(page)
      expect(held.paused).toBe(true)
      expect(await marked(page, kind)).toBeGreaterThan(0)
      await page.locator('#tts-play').click()
      await expect(page.locator('#tts-play')).toHaveAttribute('aria-label', 'Pause')
      await expect.poll(async () => (await audio(page)).time).toBeGreaterThan(held.time)

      await page.locator('#tts-rate').selectOption('1.5')
      expect((await audio(page)).rate).toBe(1.5)

      // It moves on to the next sentence by itself.
      const first = (await audio(page)).src
      await expect.poll(async () => (await audio(page)).src, { timeout: 60_000 }).not.toBe(first)
      await expect.poll(async () => (await audio(page)).playing, { timeout: 30_000 }).toBe(true)
      await expect.poll(() => showsMark(page, kind), { timeout: 20_000 }).toBe(true)

      // Another voice takes over at once.
      const other = installed.map(v => v.id).find(id => id !== 'af_heart' && id !== (installed[0] && installed[0].id)) ?? 'af_heart'
      await page.locator('#tts-voice').selectOption(`kokoro:${other}`)
      await expect.poll(async () => (await audio(page)).playing, { timeout: 60_000 }).toBe(true)

      await page.locator('#tts-stop').click()
      await expect(page.locator('#tts-bar')).toBeHidden()
      expect((await audio(page)).paused).toBe(true)
      expect(await marked(page, kind)).toBe(0)
      expect(stop()).toEqual([])
    })
  }

  // Selects a few words partway down the visible page (the nth visible line of text from the
  // end, so it's never the first sentence), keeps the range in window.__picked, and returns
  // whether it found one.
  const selectLater = (page, kind, back = 2) => page.evaluate(([kind, back]) => {
    const view = document.querySelector('foliate-view')
    const docs = kind === 'pdf' ? [document] : view.renderer.getContents().map(c => c.doc)
    for (const doc of docs) {
      const root = kind === 'pdf' ? document.querySelector('.pdfViewer') : doc.body
      const frame = doc.defaultView.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 }
      const box = (kind === 'pdf' ? document.querySelector('.pdf-scroll') : view).getBoundingClientRect()
      const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      const seen = []
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.data.trim().length < 24 || node.parentElement.closest('[aria-hidden="true"]')) continue
        const probe = doc.createRange()
        probe.setStart(node, 0)
        probe.setEnd(node, 12)
        const r = probe.getBoundingClientRect()
        const x = frame.left + r.left
        const y = frame.top + r.top
        if (r.width && x >= box.left && x <= box.right - 20 && y >= box.top && y <= box.bottom - 20) seen.push(node)
      }
      const node = seen[Math.max(1, seen.length - 1 - back)]
      if (!node || seen.length < 3) continue
      const offset = node.data.search(/\S/)
      const range = doc.createRange()
      range.setStart(node, offset)
      range.setEnd(node, offset + 8)
      doc.getSelection().removeAllRanges()
      doc.getSelection().addRange(range)
      window.__picked = range.cloneRange()
      node.parentElement.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
      return true
    }
    return false
  }, [kind, back])

  // Whether the marked sentence holds the start of the picked words.
  const markHoldsPick = page => page.evaluate(kind => {
    const view = document.querySelector('foliate-view')
    const docs = kind === 'pdf' ? [document] : view.renderer.getContents().map(c => c.doc)
    for (const doc of docs) {
      const range = [...(doc.defaultView.CSS.highlights.get('lectio-tts') ?? [])][0]
      if (!range) continue
      try {
        return range.comparePoint(window.__picked.startContainer, window.__picked.startOffset) === 0
      } catch {
        return false
      }
    }
    return false
  }, page.__kind)

  for (const kind of ['epub', 'pdf']) {
    test(`Read from here starts at the selected words in a ${kind.toUpperCase()}, and jumps while reading`, async ({ page }) => {
      test.setTimeout(240_000)
      const book = books[kind]
      test.skip(!book, `No ${kind} in the library`)
      page.__kind = kind
      const stop = watchErrors(page)
      await openBook(page, book)

      // Not reading yet: Read from here starts there.
      expect(await selectLater(page, kind, 1)).toBe(true)
      await expect(page.locator('#sel-menu [data-read-from]')).toBeVisible()
      await page.locator('#sel-menu [data-read-from]').click()
      await expect(page.locator('#sel-menu')).toBeHidden()
      await expect(page.locator('#tts-bar')).toBeVisible()
      await expect.poll(async () => (await audio(page))?.playing, { timeout: 180_000 }).toBe(true)
      await expect.poll(() => markHoldsPick(page), { timeout: 20_000 }).toBe(true)

      // While reading: pick somewhere else, and it carries on from there at once.
      expect(await selectLater(page, kind, 4)).toBe(true)
      await page.locator('#sel-menu [data-read-from]').click()
      await expect.poll(() => markHoldsPick(page), { timeout: 30_000 }).toBe(true)
      await expect.poll(async () => (await audio(page))?.playing, { timeout: 60_000 }).toBe(true)
      await expect(page.locator('#tts-play')).toHaveAttribute('aria-label', 'Pause')

      // Stop, then Listen again: the sentences that were queued up are dropped, so it starts
      // again promptly (it used to wait for all of them to be made first).
      await page.locator('#tts-stop').click()
      await expect(page.locator('#tts-bar')).toBeHidden()
      const again = Date.now()
      await page.locator('#r-listen').click()
      await expect.poll(async () => (await audio(page))?.playing, { timeout: 30_000 }).toBe(true)
      expect(Date.now() - again).toBeLessThan(10_000)

      await page.locator('#tts-stop').click()
      await expect(page.locator('#tts-bar')).toBeHidden()
      expect(stop()).toEqual([])
    })
  }
})
