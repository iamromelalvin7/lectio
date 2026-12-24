import { expect, openBook, pickBooks, test, watchErrors } from './app.js'

// Read aloud runs with the volume at 0 during tests (see global-setup.js).
test.describe('Read aloud', () => {
  let books
  test.beforeAll(async ({ app }) => {
    books = await pickBooks(app)
    const voices = await app.evaluate(() => new Promise(resolve => {
      const v = speechSynthesis.getVoices()
      if (v.length) return resolve(v.length)
      speechSynthesis.onvoiceschanged = () => resolve(speechSynthesis.getVoices().length)
      setTimeout(() => resolve(speechSynthesis.getVoices().length), 2000)
    }))
    test.skip(!voices, 'Windows has no speech voices installed')
  })

  for (const kind of ['epub', 'pdf']) {
    test(`reads a ${kind.toUpperCase()} sentence by sentence, with pause and stop`, async ({ page }) => {
      const book = books[kind]
      test.skip(!book, `No ${kind} in the library`)
      const stop = watchErrors(page)
      await openBook(page, book)
      await page.locator('#r-listen').click()
      await expect(page.locator('#tts-bar')).toBeVisible()
      await expect(page.locator('#r-listen')).toHaveAttribute('aria-pressed', 'true')
      await expect.poll(() => page.evaluate(() => speechSynthesis.speaking)).toBe(true)
      expect(await page.locator('#tts-voice option').count()).toBeGreaterThan(0)
      // The sentence being read is marked in the page.
      const marked = () => page.evaluate(kind => {
        const win = kind === 'pdf' ? window : document.querySelector('foliate-view').renderer.getContents()[0].doc.defaultView
        const h = win.CSS.highlights.get('lectio-tts')
        return h ? [...h][0]?.toString().trim().length ?? 0 : 0
      }, kind)
      await expect.poll(marked).toBeGreaterThan(0)

      await page.locator('#tts-play').click()
      await expect(page.locator('#tts-play')).toHaveAttribute('aria-label', 'Resume')
      await expect.poll(() => page.evaluate(() => speechSynthesis.speaking)).toBe(false)
      expect(await marked()).toBeGreaterThan(0) // the sentence stays marked while paused
      await page.locator('#tts-play').click()
      await expect(page.locator('#tts-play')).toHaveAttribute('aria-label', 'Pause')
      await expect.poll(() => page.evaluate(() => speechSynthesis.speaking)).toBe(true)

      // Speed change keeps reading.
      await page.locator('#tts-rate').selectOption('2.2')
      await expect.poll(() => page.evaluate(() => speechSynthesis.speaking)).toBe(true)

      await page.locator('#tts-stop').click()
      await expect(page.locator('#tts-bar')).toBeHidden()
      await expect.poll(() => page.evaluate(() => speechSynthesis.speaking)).toBe(false)
      expect(await marked()).toBe(0)
      expect(stop()).toEqual([])
    })
  }
})
