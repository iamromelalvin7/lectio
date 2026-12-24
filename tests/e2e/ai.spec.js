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
})
