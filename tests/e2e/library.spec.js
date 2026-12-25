import { expect, invoke, openBook, pickBooks, searchLibrary, test, toLibrary, watchErrors } from './app.js'

const sortBy = async (page, value) => {
  await page.locator('#sort-btn').click()
  await expect(page.locator('.sort-menu')).toBeVisible()
  await page.locator(`.sort-opt[data-sort="${value}"]`).click()
  await expect(page.locator('.sort-menu')).toHaveCount(0)
  await expect(page.locator('#sort-btn')).toBeFocused()
}

test.describe('Library', () => {
  let books
  test.beforeAll(async ({ app }) => {
    books = await pickBooks(app)
  })

  test('Continue reading lists recent books, and sorting reorders the shelves', async ({ page }) => {
    const stop = watchErrors(page)
    await openBook(page, books.epub ?? books.pdf)
    await toLibrary(page)
    const recent = page.locator('.shelf-section.recent .book').first()
    await expect(recent).toHaveAttribute('data-path', (books.epub ?? books.pdf).path)

    const firstSection = page.locator('.shelf-section:not(.recent)').first()
    const titles = () => firstSection.locator('.book .book-title').allTextContents()
    await sortBy(page, 'title')
    const byTitle = await titles()
    expect(byTitle).toEqual([...byTitle].sort((a, b) => a.localeCompare(b)))
    await sortBy(page, 'progress')
    const pct = await firstSection.locator('.book').evaluateAll(cards => cards.map(c => Number(c.querySelector('.book-progress')?.getAttribute('aria-valuenow') ?? 0)))
    expect(pct).toEqual([...pct].sort((a, b) => b - a))
    await sortBy(page, 'recent')
    await sortBy(page, 'author')
    await expect(page.locator('#sort-value')).toHaveText('Author')

    // The keyboard: arrows open and move, Enter picks, Escape closes without changing.
    await page.locator('#sort-btn').focus()
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('.sort-opt[aria-selected="true"]')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.locator('.sort-menu')).toHaveCount(0)
    await expect(page.locator('#sort-value')).toHaveText('Author')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Home')
    await page.keyboard.press('Enter')
    await expect(page.locator('#sort-value')).toHaveText('Title')
    // Clicking elsewhere closes it.
    await page.locator('#sort-btn').click()
    await page.locator('#shelf-title').click()
    await expect(page.locator('.sort-menu')).toHaveCount(0)
    expect(stop()).toEqual([])
  })

  test('Marking a book finished moves it to Finished and out of Continue reading', async ({ page }) => {
    const book = books.epub ?? books.pdf
    await openBook(page, book)
    await toLibrary(page)
    const card = page.locator(`.shelf-section:not(.recent) .book[data-path="${book.path.replace(/["\\]/g, '\\$&')}"]`).first()
    await card.click({ button: 'right' })
    await expect(page.locator('#move-dialog')).toBeVisible()
    await page.locator('#move-finished').check()
    await page.locator('#move-dialog button[value=save]').click()
    await expect(page.locator('#move-dialog')).toBeHidden()
    await expect(page.locator(`.shelf-section.recent .book[data-path="${book.path.replace(/["\\]/g, '\\$&')}"]`)).toHaveCount(0)
    await page.locator('#genre-nav [data-finished]').click()
    await expect(page.locator('#shelf-title')).toHaveText('Finished')
    await expect(page.locator(`.book[data-path="${book.path.replace(/["\\]/g, '\\$&')}"] .pct`)).toHaveText('Finished')

    // Unmark it again.
    await page.locator(`.book[data-path="${book.path.replace(/["\\]/g, '\\$&')}"]`).click({ button: 'right' })
    await page.locator('#move-finished').uncheck()
    await page.locator('#move-dialog button[value=save]').click()
    await toLibrary(page)
    await expect(page.locator(`.shelf-section.recent .book[data-path="${book.path.replace(/["\\]/g, '\\$&')}"]`)).toHaveCount(1)
  })

  test('Reading stats count time and pages while you read', async ({ page }) => {
    test.setTimeout(90_000)
    const before = await page.evaluate(() => JSON.parse(localStorage.getItem('lectio:v1')).stats?.days ?? {})
    const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` })
    await openBook(page, books.epub ?? books.pdf)
    await page.locator('#r-stage').click({ position: { x: 20, y: 20 } })
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('ArrowRight')
      await page.waitForFunction(() => !document.querySelector('.spread-gutter')?.classList.contains('turning'))
    }
    // The reading clock ticks every 10 seconds while the window is in front.
    await page.bringToFront()
    await page.waitForFunction(([day, ms]) => (JSON.parse(localStorage.getItem('lectio:v1')).stats?.days?.[day]?.ms ?? 0) > ms,
      [today, before[today]?.ms ?? 0], { timeout: 40_000, polling: 1000 }).catch(() => {})
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    const after = await page.evaluate(day => JSON.parse(localStorage.getItem('lectio:v1')).stats.days[day], today)
    expect(after.pages).toBeGreaterThanOrEqual((before[today]?.pages ?? 0) + 2)
    await toLibrary(page)
    await page.locator('#open-stats').click()
    await expect(page.locator('#shelf-title')).toHaveText('Reading stats')
    await expect(page.locator('.stat')).toHaveCount(4)
    await expect(page.locator('.bar')).toHaveCount(14)
    await expect(page.locator('.bar.today')).toHaveCount(1)
    await expect(page.locator('.stat').first().locator('.stat-note')).toHaveText(`${after.pages} pages`)
  })

  test('Search inside books finds text and opens at the match', async ({ page }) => {
    test.setTimeout(600_000)
    const book = books.epub
    test.skip(!book, 'The library has no EPUB')
    // A distinctive word from the book (never printed here).
    await openBook(page, book)
    const word = await page.evaluate(() => {
      const { doc } = document.querySelector('foliate-view').renderer.getContents()[0]
      const words = (doc.body.innerText.match(/\b[A-Za-z]{9,14}\b/g) ?? [])
      return words.sort((a, b) => b.length - a.length)[0]
    })
    expect(word).toBeTruthy()
    await toLibrary(page)
    // Wait for the background indexer to reach this book.
    await expect.poll(async () => (await invoke(page, 'index_sync', { ids: books.books.map(b => b.id) })).includes(book.id),
      { timeout: 540_000, intervals: [2000] }).toBe(true)
    await searchLibrary(page, word)
    const hit = page.locator('.text-hit', { has: page.locator('.text-hit-title', { hasText: book.title }) })
    await expect(hit).toBeVisible({ timeout: 20_000 })
    expect(await hit.locator('.text-snippet mark').first().evaluate((m, w) => m.textContent.toLowerCase() === w.toLowerCase(), word)).toBe(true)
    await hit.locator('.text-snippet').first().click()
    await expect(page.locator('#reader')).toBeVisible()
    await page.waitForFunction(() => document.querySelector('foliate-view')?.renderer?.getContents?.()[0]?.doc?.body?.innerText?.length > 50)
    await expect(page.locator('#r-backspot')).toHaveText(/^Back to /)
    // The match is on screen.
    await expect.poll(() => page.evaluate(w => {
      const { doc } = document.querySelector('foliate-view').renderer.getContents()[0]
      const frame = doc.defaultView.frameElement.getBoundingClientRect()
      const stage = document.getElementById('r-stage').getBoundingClientRect()
      const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const at = n.data.toLowerCase().indexOf(w.toLowerCase())
        if (at === -1) continue
        const r = doc.createRange(); r.setStart(n, at); r.setEnd(n, at + w.length)
        const b = r.getBoundingClientRect()
        const x = frame.left + b.left
        if (b.width && x >= stage.left && x <= stage.right) return true
      }
      return false
    }, word)).toBe(true)
  })
})

test.describe('Add books placement', () => {
  test('Add books is on All books only; other views use drag-and-drop or Ctrl+O', async ({ page }) => {
    const add = page.locator('#add-books')
    await expect(add).toBeVisible()
    await expect(add).toHaveAttribute('aria-keyshortcuts', 'Control+O')
    // A category
    await page.locator('#genre-nav .genre-link:not([data-all])').first().click()
    await expect(add).toBeHidden()
    // Settings and reading stats
    await page.locator('#open-settings').click()
    await expect(add).toBeHidden()
    await page.locator('#open-stats').click()
    await expect(add).toBeHidden()
    // A search
    await page.locator('#genre-nav [data-all]').click()
    await expect(add).toBeVisible()
    await page.evaluate(() => {
      const input = document.getElementById('search')
      input.value = 'the'
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await expect(add).toBeHidden()
  })
})
