import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, invoke, test } from './app.js'

// Adding books and moving the library. Everything here happens in throwaway folders; your
// library's location is put back afterwards (and its setting file removed if there was none).
const CONFIG = join(process.env.APPDATA ?? '', 'app.lectio.reader', 'library.json')

const files = dir => readdirSync(dir, { recursive: true }).filter(f => statSync(join(dir, f)).isFile())

test.describe('Managing the library', () => {
  let original
  let hadConfig
  let work

  test.beforeAll(async ({ app }) => {
    original = (await invoke(app, 'list_books')).root
    hadConfig = existsSync(CONFIG)
    work = mkdtempSync(join(tmpdir(), 'lectio-e2e-'))
  })

  test.afterAll(async ({ app }) => {
    await invoke(app, 'set_library_location', { folder: original, moveBooks: false })
    if (!hadConfig) rmSync(CONFIG, { force: true })
    expect((await invoke(app, 'list_books')).root.toLowerCase()).toBe(original.toLowerCase())
    await app.evaluate(() => window.__lectioRefresh({ force: true }))
    rmSync(work, { recursive: true, force: true })
  })


  test('a new location starts empty, and added books are copied in and sorted', async ({ app: page }) => {
    test.setTimeout(120_000)
    const place = join(work, 'Shelf A')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(place)
    const result = await invoke(page, 'set_library_location', { folder: place, moveBooks: false })
    expect(result.root).toBe(join(place, 'Book Library'))
    await page.evaluate(() => window.__lectioRefresh({ force: true }))
    await expect(page.locator('.empty-title')).toHaveText('Your library is empty')
    await expect(page.locator('.empty-where')).toContainText(result.root)

    // A book from somewhere else on the computer.
    const source = join(work, 'Python Programming for Beginners.txt')
    writeFileSync(source, 'Python Programming for Beginners\n\nChapter 1. Variables and types in Python.\n\nChapter 2. Functions, loops and lists. Writing your first Python program, installing Python and using pip.\n')
    await page.evaluate(path => window.__lectioAddBooks([path]), source)
    await expect.poll(async () => (await invoke(page, 'list_books')).books.map(b => b.category), { timeout: 90_000 }).toEqual(['Programming'])
    const [book] = (await invoke(page, 'list_books')).books
    expect(book.path.startsWith(result.root)).toBe(true)
    expect(existsSync(source)).toBe(true) // the original stays where it was
    await expect(page.locator('.book').first()).toBeVisible()

    // Adding the same book again is skipped.
    await page.evaluate(path => window.__lectioAddBooks([path]), source)
    await expect(page.locator('#toast')).toContainText('already in your library')
    expect((await invoke(page, 'list_books')).books).toHaveLength(1)
  })

  test('changing the location can move the books, folders and all', async ({ app: page }) => {
    const from = join(work, 'Shelf A', 'Book Library')
    const before = files(from)
    expect(before.length).toBe(1)
    const to = join(work, 'Shelf B')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(to)
    const result = await invoke(page, 'set_library_location', { folder: to, moveBooks: true })
    expect(result.root).toBe(join(to, 'Book Library'))
    expect(files(result.root)).toEqual(before)
    expect(existsSync(from)).toBe(false)
    const { books } = await invoke(page, 'list_books')
    expect(books.map(b => b.category)).toEqual(['Programming'])

    // Settings shows where the library is now.
    await page.evaluate(() => window.__lectioRefresh({ force: true }))
    await page.locator('#open-settings').click()
    await expect(page.locator('.set-path-value')).toHaveText(result.root)
    await expect(page.getByRole('button', { name: 'Change location…' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Show in File Explorer' })).toBeVisible()
  })
})
