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

  const marked = (page, kind) => page.evaluate(kind => {
    const win = kind === 'pdf' ? window : document.querySelector('foliate-view').renderer.getContents()[0].doc.defaultView
    const h = win.CSS.highlights.get('lectio-tts')
    return h ? [...h][0]?.toString().trim().length ?? 0 : 0
  }, kind)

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
      expect(await invoke(page, 'kokoro_status')).toBe(true)
      await expect(page.locator('#tts-voice optgroup[label="Kokoro (offline)"] option')).toHaveCount(13)
      await expect.poll(() => marked(page, kind)).toBeGreaterThan(0)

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

      // Another voice takes over at once.
      await page.locator('#tts-voice').selectOption('kokoro:bm_george')
      await expect.poll(async () => (await audio(page)).playing, { timeout: 60_000 }).toBe(true)

      await page.locator('#tts-stop').click()
      await expect(page.locator('#tts-bar')).toBeHidden()
      expect((await audio(page)).paused).toBe(true)
      expect(await marked(page, kind)).toBe(0)
      expect(stop()).toEqual([])
    })
  }
})
