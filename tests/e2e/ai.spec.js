import { expect, invoke, openBook, pickBooks, test } from './app.js'

// These call Groq with your key, so they only run with LECTIO_E2E_AI=1.
test.describe('Ask this chapter (Groq)', () => {
  let books
  test.beforeAll(async ({ app }) => {
    test.skip(process.env.LECTIO_E2E_AI !== '1', 'Set LECTIO_E2E_AI=1 to run the Groq tests')
    test.skip(!(await invoke(app, 'ai_key_status')), 'No Groq key saved in Settings')
    books = await pickBooks(app)
  })

  test('summarises the chapter you are reading', async ({ page }) => {
    await openBook(page, books.epub ?? books.pdf)
    await page.locator('#r-ask').click()
    await expect(page.locator('#lookup-panel')).toBeVisible()
    await expect(page.locator('#lookup-title')).toHaveText('Ask this chapter')
    await page.locator('[data-ask-summary]').click()
    await expect(page.locator('.ask-q')).toHaveText(/^Summary of /, { timeout: 60_000 })
    await expect.poll(() => page.locator('.ask-answer .lk-answer').evaluate(n => n.textContent.length), { timeout: 60_000 }).toBeGreaterThan(200)
    await expect(page.locator('.lk-credit')).toHaveText(/AI answer from Groq/, { timeout: 60_000 })
  })

  test('answers a question about the chapter', async ({ page }) => {
    await openBook(page, books.pdf ?? books.epub)
    await page.locator('#r-ask').click()
    await page.locator('.ask-input').fill('What is the main idea of this chapter, in one sentence?')
    await page.locator('.ask-input').press('Enter')
    await expect(page.locator('.ask-q')).toHaveText('What is the main idea of this chapter, in one sentence?', { timeout: 60_000 })
    await expect.poll(() => page.locator('.ask-answer .lk-answer').evaluate(n => n.textContent.length), { timeout: 60_000 }).toBeGreaterThan(30)
    // Clicking the button again closes the panel.
    await page.locator('#r-ask').click()
    await expect(page.locator('#lookup-panel')).toBeHidden()
  })

  test('reads a summary aloud with Listen, marking each sentence, and the book resumes after', async ({ page }) => {
    test.setTimeout(180_000)
    await openBook(page, books.epub ?? books.pdf)
    const bookAudio = () => page.evaluate(() => {
      const a = document.getElementById('tts-audio')
      return Boolean(a && !a.paused && a.currentTime > 0)
    })
    // The book is being read aloud first.
    await page.locator('#r-listen').click()
    await expect.poll(bookAudio, { timeout: 120_000 }).toBe(true)
    await page.locator('#r-ask').click()
    await page.locator('[data-ask-summary]').click()
    const listen = page.locator('#lookup-foot .lk-listen')
    await expect(listen).toBeVisible({ timeout: 90_000 })
    await expect(listen).toHaveText('Listen')
    await listen.click()
    await expect(listen).toHaveText('Stop')
    const panelAudio = () => page.evaluate(() => {
      const a = document.getElementById('tts-audio-panel')
      return Boolean(a && !a.paused && a.currentTime > 0)
    })
    await expect.poll(panelAudio, { timeout: 120_000 }).toBe(true)
    // The sentence being read is marked inside the answer.
    expect(await page.evaluate(() => {
      const range = [...(CSS.highlights.get('lectio-tts') ?? [])][0]
      return Boolean(range && document.querySelector('.ask-answer .lk-answer').contains(range.startContainer))
    })).toBe(true)
    await listen.click()
    await expect(listen).toHaveText('Listen')
    expect(await panelAudio()).toBe(false)
    // Closing the panel stops it too.
    await page.locator('#r-ask').click()
    await expect(page.locator('#lookup-panel')).toBeHidden()
    // The book paused while the answer was read, and carries on when resumed.
    await expect(page.locator('#tts-play')).toHaveAttribute('aria-label', 'Resume')
    await page.locator('#tts-play').click()
    await expect.poll(bookAudio, { timeout: 60_000 }).toBe(true)
    await page.locator('#tts-stop').click()
  })
})
