import { readFileSync, rmSync } from 'node:fs'
import { connect, loadState } from './app.js'
import { SNAPSHOT } from './global-setup.js'

// Put your library state back exactly as it was before the tests.
export default async () => {
  const { page } = await connect()
  if (await page.locator('#reader:not([hidden])').count()) {
    await page.locator('#r-back').click()
    await page.locator('#library:not([hidden])').waitFor()
  }
  await loadState(page, readFileSync(SNAPSHOT, 'utf8'))
  await page.waitForLoadState('load')
  await page.locator('#library:not([hidden])').waitFor()
  rmSync(SNAPSHOT, { force: true })
}
