import { writeFileSync } from 'node:fs'
import { KEY, connect, loadState } from './app.js'

export const SNAPSHOT = '.playwright-artifacts/e2e-state.json'

// Save your library state, then run the tests with read-aloud muted.
export default async () => {
  const { page } = await connect()
  if (await page.locator('#reader:not([hidden])').count()) {
    await page.locator('#r-back').click()
    await page.locator('#library:not([hidden])').waitFor()
  }
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  const saved = await page.evaluate(key => localStorage.getItem(key), KEY)
  writeFileSync(SNAPSHOT, saved ?? '{}')
  const state = JSON.parse(saved ?? '{}')
  state.settings = { ...state.settings, ttsVolume: 0 }
  await loadState(page, JSON.stringify(state))
  await page.waitForLoadState('load')
  await page.locator('#library:not([hidden])').waitFor()
}
