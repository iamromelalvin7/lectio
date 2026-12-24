import { expect, invoke, test } from './app.js'

test.describe('Settings: read-aloud voices', () => {
  test('Kokoro is the default; ElevenLabs needs a key, and a bad key is refused', async ({ page }) => {
    await page.locator('#open-settings').click()
    const group = page.locator('.set-group', { has: page.locator('.set-title', { hasText: 'Read aloud' }) })
    await expect(group).toBeVisible()
    const kokoro = group.locator('.set-seg[data-engine="kokoro"]')
    const eleven = group.locator('.set-seg[data-engine="eleven"]')
    const hasKey = await invoke(page, 'eleven_key_status')
    if (!hasKey) {
      await expect(kokoro).toHaveAttribute('aria-checked', 'true')
      await expect(eleven).toBeDisabled()
      await expect(eleven).toHaveAttribute('aria-checked', 'false')
    }
    const installed = await invoke(page, 'kokoro_status')
    if (installed === 'built-in') await expect(group).toContainText('Installed. Works offline.')
    if (installed === 'downloaded') await expect(group).toContainText('Downloaded. Works offline.')

    test.skip(hasKey, 'A real ElevenLabs key is saved; not touching it')
    // A made-up key is checked with ElevenLabs and refused, and nothing is saved.
    await group.getByRole('button', { name: 'Add key' }).click()
    await group.locator('input[type=password]').fill('sk_lectio_e2e_not_a_real_key')
    await group.getByRole('button', { name: 'Save key' }).click()
    await expect(group.locator('.set-error')).toHaveText(/didn't accept|Couldn't reach/, { timeout: 20_000 })
    await group.getByRole('button', { name: 'Cancel' }).click()
    expect(await invoke(page, 'eleven_key_status')).toBe(false)
    await expect(eleven).toBeDisabled()
  })
})

test.describe('Settings: updates', () => {
  test('shows the version, the auto-update switch works, and no bar shows unasked', async ({ page }) => {
    await page.locator('#open-settings').click()
    const group = page.locator('.set-group', { has: page.locator('.set-title', { hasText: 'Updates' }) })
    await expect(group).toContainText('Version: 1.1.0')
    const auto = group.locator('#set-auto-update')
    await expect(auto).toHaveAttribute('aria-pressed', 'true')
    await auto.click()
    await expect(auto).toHaveAttribute('aria-pressed', 'false')
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lectio:v1')).settings.autoUpdate)).toBe(false)
    await auto.click()
    await expect(auto).toHaveAttribute('aria-pressed', 'true')
    // Development builds never check by themselves, so the bar stays away.
    await expect(page.locator('#update-bar')).toBeHidden()
  })
})

test.describe('Settings: Kokoro voices', () => {
  test('lists every voice with a sample, and downloads and removes a voice', async ({ page }) => {
    test.setTimeout(90_000)
    await page.locator('#open-settings').click()
    const rows = page.locator('.voice-row')
    await expect(rows).toHaveCount(28)
    const installed = (await invoke(page, 'kokoro_voices')).map(v => v.id)
    for (const id of installed) await expect(page.locator(`.voice-row[data-voice="${id}"] .voice-status`)).toHaveText('Installed')

    // A sample plays (muted in tests) and the button turns into Stop.
    const heart = page.locator('.voice-row[data-voice="af_heart"] .voice-play')
    await heart.click()
    await expect(heart).toHaveAttribute('aria-label', 'Stop')
    await heart.click()
    await expect(heart).toHaveAttribute('aria-label', 'Play a sample of Heart')
    const sample = await page.evaluate(async () => (await fetch('/voices/samples/am_santa.wav')).headers.get('content-type'))
    expect(sample).toContain('audio')

    // A voice that isn't installed downloads, then can be removed again.
    const id = ['am_santa', 'bm_lewis', 'af_sky'].find(v => !installed.includes(v))
    test.skip(!id, 'All test voices are already installed')
    const row = page.locator(`.voice-row[data-voice="${id}"]`)
    await row.getByRole('button', { name: 'Download' }).click()
    await expect(row.locator('.voice-status')).toHaveText('Installed', { timeout: 60_000 })
    expect((await invoke(page, 'kokoro_voices')).map(v => v.id)).toContain(id)
    await row.getByRole('button', { name: 'Remove' }).click()
    await expect(row.getByRole('button', { name: 'Download' })).toBeVisible()
    expect((await invoke(page, 'kokoro_voices')).map(v => v.id)).not.toContain(id)
  })
})
