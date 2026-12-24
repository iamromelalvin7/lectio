import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, openBook, pageNumber, pickBooks, selectEbookText, settledPage, test, watchErrors } from './app.js'

// These tests check what's on screen without printing any of the book's text.

test.describe('Reading an EPUB', () => {
  let books
  test.beforeAll(async ({ app }) => {
    books = await pickBooks(app)
    test.skip(!books.epub, 'The library has no EPUB')
  })

  test('Back to where I was: a page jump offers the way back, and back again', async ({ page }) => {
    const stop = watchErrors(page)
    await openBook(page, books.epub)
    const start = await settledPage(page)
    await expect(page.locator('#r-backspot')).toBeHidden()

    await page.locator('#page-input').fill(String(start + 40))
    await page.locator('#page-input').press('Enter')
    await expect.poll(async () => Number(await pageNumber(page))).toBeGreaterThan(start + 30)
    await settledPage(page)
    await expect(page.locator('#r-backspot')).toHaveText(`Back to p. ${start}`)

    // Images can still reflow the chapter, so take the page number at the moment of the click.
    const jumped = Number(await pageNumber(page))
    await page.locator('#r-backspot').click()
    await expect.poll(async () => Number(await pageNumber(page))).toBe(start)
    await expect(page.locator('#r-backspot')).toHaveText(`Return to p. ${jumped}`)

    await page.locator('#r-backspot').click()
    await expect.poll(async () => Math.abs(Number(await pageNumber(page)) - jumped)).toBeLessThanOrEqual(1)
    await expect(page.locator('#r-backspot')).toHaveText(`Back to p. ${start}`)

    // A jump from the contents also counts.
    await page.locator('#r-backspot').click()
    await page.locator('#r-toc').click()
    await page.locator('.toc-item').nth(2).click()
    await expect(page.locator('#r-backspot')).toHaveText(`Back to p. ${start}`)
    await page.locator('#r-backspot').click()
    await expect.poll(async () => Number(await pageNumber(page))).toBe(start)
    expect(stop()).toEqual([])
  })

  test('Pages tab is only for PDFs', async ({ page }) => {
    await openBook(page, books.epub)
    await page.locator('#r-toc').click()
    await expect(page.locator('#tab-toc')).toBeVisible()
    await expect(page.locator('#tab-pages')).toBeHidden()
    await page.keyboard.press('Escape')
  })

  test('Time left shows for the chapter and the book', async ({ page }) => {
    await openBook(page, books.epub)
    await expect(page.locator('#r-time')).toHaveText(/^(under a minute|\d+ (min|h)( \d+ min)?) left in (chapter · .+ in book|book)$/)
    // Turning a page updates it.
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('#r-time')).toHaveText(/left in/)
  })

  test('Reading settings change the typeface, spacing and margins', async ({ page }) => {
    const stop = watchErrors(page)
    await openBook(page, books.epub)
    const book = fn => page.evaluate(fn)
    await page.locator('#r-type').click()
    await expect(page.locator('#type-menu')).toBeVisible()

    await page.locator('#type-menu [data-type=fontFamily] [data-value=sans]').click()
    await expect.poll(() => book(() => getComputedStyle(document.querySelector('foliate-view').renderer.getContents()[0].doc.querySelector('p') ?? document.body).fontFamily)).toContain('Lectio Sans')
    // The bundled font actually loads inside the book's frame.
    await expect.poll(() => book(async () => {
      const { doc } = document.querySelector('foliate-view').renderer.getContents()[0]
      await doc.fonts.ready
      return [...doc.fonts].some(f => f.family.includes('Lectio Sans') && f.status === 'loaded')
    })).toBe(true)

    await page.locator('#type-menu [data-type=lineHeight] [data-value="2"]').click()
    await expect.poll(() => book(() => {
      const p = document.querySelector('foliate-view').renderer.getContents()[0].doc.querySelector('p')
      const s = getComputedStyle(p)
      return Math.round(parseFloat(s.lineHeight) / parseFloat(s.fontSize) * 10) / 10
    })).toBe(2)

    await page.locator('#type-menu [data-type=margins] [data-value=wide]').click()
    await expect.poll(() => book(() => document.querySelector('foliate-view').renderer.getAttribute('max-inline-size'))).toBe('540px')

    // Outside click closes the menu; settings are remembered.
    await page.locator('#r-title').click()
    await expect(page.locator('#type-menu')).toBeHidden()
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide'))) // save now, not after the delay
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('lectio:v1')).settings)
    expect([saved.fontFamily, saved.lineHeight, saved.margins]).toEqual(['sans', 2, 'wide'])

    // Back to the book's own look.
    await page.locator('#r-type').click()
    for (const [type, value] of [['fontFamily', 'book'], ['lineHeight', '1.6'], ['margins', 'normal']]) {
      await page.locator(`#type-menu [data-type=${type}] [data-value="${value}"]`).click()
    }
    await page.keyboard.press('Escape')
    await expect(page.locator('#type-menu')).toBeHidden()
    expect(stop()).toEqual([])
  })

  test('Footnotes open in a pop-up instead of jumping', async ({ page }) => {
    await openBook(page, books.epub)
    // Find a footnote reference somewhere in the book's first sections.
    const found = await page.evaluate(async () => {
      const view = document.querySelector('foliate-view')
      const isRef = a => a.matches('a[epub\\:type~="noteref"], a[role~="doc-noteref"], sup a, a:has(> sup)')
      for (let i = 0; i < Math.min(view.book.sections.length, 60); i++) {
        await view.goTo(i)
        const { doc } = view.renderer.getContents()[0]
        const link = [...doc.querySelectorAll('a[href]')].find(a => {
          try { return a.matches('[*|type~="noteref"], [role~="doc-noteref"]') || a.closest('sup') || a.querySelector('sup') } catch { return isRef(a) }
        })
        if (link) {
          await view.goTo(view.getCFI(i, (() => { const r = doc.createRange(); r.selectNode(link); return r })()))
          return true
        }
      }
      return false
    })
    test.skip(!found, 'No footnote references in this EPUB')
    const before = await page.evaluate(() => document.querySelector('foliate-view').lastLocation?.cfi)
    await page.evaluate(() => {
      const view = document.querySelector('foliate-view')
      const { doc } = view.renderer.getContents()[0]
      const link = [...doc.querySelectorAll('a[href]')].find(a => a.matches('[*|type~="noteref"], [role~="doc-noteref"]') || a.closest('sup') || a.querySelector('sup'))
      link.click()
    })
    await expect(page.locator('.footnote-pop')).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.querySelector('.footnote-view')?.renderer?.getContents?.()[0]?.doc?.body?.textContent?.trim().length ?? 0)).toBeGreaterThan(0)
    // The page didn't move.
    expect(await page.evaluate(() => document.querySelector('foliate-view').lastLocation?.cfi)).toBe(before)
    await page.keyboard.press('Escape')
    await expect(page.locator('.footnote-pop')).toBeHidden()
    await expect(page.locator('#reader')).toBeVisible()
  })

  test('Notes on highlights, flashcards, and Markdown export', async ({ page }) => {
    const stop = watchErrors(page)
    await openBook(page, books.epub)
    const count = () => page.locator('#hl-count').textContent()
    const startCount = Number((await count()) || 0)

    // Note on plain text: highlights it in yellow and opens the note editor.
    expect(await selectEbookText(page, 0, 40)).toBe(true)
    await page.locator('#sel-menu:not([hidden])').waitFor()
    await page.locator('[data-note-highlight]').click()
    await expect(page.locator('.hl-input')).toBeFocused()
    await page.locator('.hl-input').fill('Why does this matter? Test note.')
    await page.keyboard.press('Control+Enter')
    await expect(page.locator('.hl-note', { hasText: 'Test note.' })).toBeVisible()
    expect(Number(await count())).toBe(startCount + 1)

    // Edit it from the list.
    const row = page.locator('.hl-row', { has: page.locator('.hl-note', { hasText: 'Test note.' }) })
    await row.hover()
    await row.locator('[data-hl-note]').click()
    await page.locator('.hl-input').fill('Edited test note.')
    await page.locator('[data-note-save]').click()
    const edited = page.locator('.hl-row', { has: page.locator('.hl-note', { hasText: 'Edited test note.' }) })
    await expect(edited).toBeVisible()

    // Make it a flashcard.
    await edited.hover()
    await edited.locator('[data-hl-card]').click()
    await expect(edited.locator('[data-hl-card]')).toHaveAttribute('aria-pressed', 'true')

    // Export: the Save dialog is answered by the test; the file is real.
    const dir = mkdtempSync(join(tmpdir(), 'lectio-e2e-'))
    const file = join(dir, 'export.md')
    await page.evaluate(file => { window.__lectioExportPath = file }, file)
    await page.locator('[data-hl-export]').click()
    await expect(page.locator('.hl-saved')).toHaveText('Saved export.md')
    await page.evaluate(() => { delete window.__lectioExportPath })
    expect(existsSync(file)).toBe(true)
    const md = readFileSync(file, 'utf8')
    expect(md.startsWith(`# ${books.epub.title}\n`)).toBe(true)
    expect(md).toMatch(/\d+ highlights?, \d+ with notes?\. Exported from Lectio on /)
    expect(md).toContain('\n> ')
    expect(md).toContain('\nEdited test note.\n')
    rmSync(dir, { recursive: true, force: true })

    // The card shows on the Flashcards page with its note as the question.
    await page.locator('#tab-toc').click()
    await page.locator('#r-back').click()
    await expect(page.locator('#cards-due')).toBeVisible()
    await page.locator('#open-cards').click()
    await expect(page.locator('#shelf-title')).toHaveText('Flashcards')
    const card = page.locator('.flashcard').filter({ has: page.locator('.card-front', { hasText: 'Edited test note.' }) })
    // Other due cards may come first; go through them with Good until ours is up.
    for (let i = 0; i < 50 && !(await card.count()); i++) {
      await page.locator('[data-reveal]').click()
      await page.locator('[data-grade="2"]').click()
    }
    await expect(card).toBeVisible()
    await card.locator('[data-reveal]').click()
    await expect(card.locator('.card-quote')).toBeVisible()
    await expect(card.locator('[data-grade]')).toHaveCount(4)
    await expect(card.locator('[data-grade="2"] .grade-gap')).toHaveText('1 day')
    await card.locator('[data-grade="2"]').click()
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    const scheduled = await page.evaluate(() => {
      const all = Object.values(JSON.parse(localStorage.getItem('lectio:v1')).highlights).flat()
      return all.find(h => h.note === 'Edited test note.')?.card
    })
    expect(scheduled.reps).toBe(1)
    expect(scheduled.due - Date.now()).toBeGreaterThan(23 * 3600e3)

    // Clean up: remove the test highlight.
    await openBook(page, books.epub)
    await page.locator('#r-toc').click()
    await page.locator('#tab-hl').click()
    const mine = page.locator('.hl-row', { has: page.locator('.hl-note', { hasText: 'Edited test note.' }) })
    await mine.hover()
    await mine.locator('[data-hl-remove]').click()
    await expect(mine).toHaveCount(0)
    expect(stop()).toEqual([])
  })
})
