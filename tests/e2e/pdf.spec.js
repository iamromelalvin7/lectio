import { expect, openBook, pageNumber, pickBooks, test, watchErrors } from './app.js'

test.describe('Reading a PDF', () => {
  let books
  test.beforeAll(async ({ app }) => {
    books = await pickBooks(app)
    test.skip(!books.pdf, 'The library has no PDF')
  })

  test('Pages tab shows thumbnails and jumps to a page', async ({ page }) => {
    const stop = watchErrors(page)
    await openBook(page, books.pdf)
    const start = Number(await pageNumber(page))
    await page.locator('#r-toc').click()
    await expect(page.locator('#tab-pages')).toBeVisible()
    await page.locator('#tab-pages').click()
    const total = await page.evaluate(() => Number(document.querySelector('.page-total').textContent.replace(/\D/g, '')))
    await expect(page.locator('.page-thumb')).toHaveCount(total)
    await expect(page.locator(`.page-thumb[data-page="${start}"]`)).toHaveAttribute('aria-current', 'page')
    // Thumbnails near the current page are drawn.
    await expect(page.locator('.page-thumb img:not([hidden])').first()).toBeVisible()
    expect(await page.locator('.page-thumb img:not([hidden])').first().evaluate(img => img.naturalWidth)).toBeGreaterThan(50)

    const target = Math.min(total, start + 5)
    await page.locator(`.page-thumb[data-page="${target}"]`).scrollIntoViewIfNeeded()
    await page.locator(`.page-thumb[data-page="${target}"]`).click()
    await expect.poll(async () => Number(await pageNumber(page))).toBe(target)
    await expect(page.locator('#toc-panel')).toBeHidden()
    await expect(page.locator('#r-backspot')).toHaveText(`Back to p. ${start}`)
    await page.locator('#r-backspot').click()
    await expect.poll(async () => Number(await pageNumber(page))).toBe(start)
    expect(stop()).toEqual([])
  })

  test('Time left and chapter names come from the outline', async ({ page }) => {
    await openBook(page, books.pdf)
    await expect(page.locator('#r-time')).toHaveText(/left in (chapter|book)/)
    const hasOutline = await page.locator('.toc-item').count()
    if (hasOutline) {
      // Go into the second chapter and check the footer names it.
      await page.locator('#r-toc').click()
      await page.locator('.toc-item').nth(1).click()
      await expect(page.locator('#r-chapter')).not.toHaveText('')
      await expect(page.locator('#r-time')).toHaveText(/left in chapter · .+ in book/)
    }
  })

  test('Reading settings button is hidden for PDFs', async ({ page }) => {
    await openBook(page, books.pdf)
    await expect(page.locator('#r-type')).toBeHidden()
  })
})
