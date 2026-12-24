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
  test('Manage voices: filter, play a sample, and download or remove on Save only', async ({ page }) => {
    test.setTimeout(90_000)
    await page.locator('#open-settings').click()
    const installed = (await invoke(page, 'kokoro_voices')).map(v => v.id)
    await expect(page.locator('.voice-count')).toContainText(`${installed.length} of 28 voices installed`)
    // The page itself has no long list.
    await expect(page.locator('.set-group .voice-row')).toHaveCount(0)

    await page.locator('#manage-voices').click()
    const sheet = page.locator('dialog.voice-sheet[open]')
    await expect(sheet).toBeVisible()
    const rows = sheet.locator('.voice-row')
    await expect(rows).toHaveCount(28)
    for (const id of installed) await expect(sheet.locator(`.voice-row[data-voice="${id}"] input`)).toBeChecked()
    await expect(sheet.getByRole('button', { name: 'Save' })).toBeDisabled()

    // Filters: British, then British male.
    await sheet.getByRole('radio', { name: 'British' }).click()
    await expect(sheet.locator('.voice-row:visible')).toHaveCount(8)
    await sheet.getByRole('radio', { name: 'Male', exact: true }).click()
    await expect(sheet.locator('.voice-row:visible')).toHaveCount(4)
    await sheet.getByRole('radiogroup', { name: 'Accent' }).getByRole('radio', { name: 'All' }).click()
    await sheet.getByRole('radiogroup', { name: 'Voice' }).getByRole('radio', { name: 'All' }).click()
    await expect(sheet.locator('.voice-row:visible')).toHaveCount(28)

    // A sample plays (muted in tests) and the button turns into Stop.
    const heart = sheet.locator('.voice-row[data-voice="af_heart"] .voice-play')
    await heart.click()
    await expect(heart).toHaveAttribute('aria-label', 'Stop')
    await heart.click()
    await expect(heart).toHaveAttribute('aria-label', 'Play a sample of Heart')

    const id = ['am_santa', 'bm_lewis', 'af_sky'].find(v => !installed.includes(v))
    test.skip(!id, 'All test voices are already installed')
    const row = sheet.locator(`.voice-row[data-voice="${id}"]`)

    // Ticking a voice only stages it; Cancel leaves everything as it was.
    await row.locator('input').check()
    await expect(row.locator('.voice-status')).toHaveText('Will download')
    await sheet.getByRole('button', { name: 'Cancel' }).click()
    await expect(sheet).toHaveCount(0)
    expect((await invoke(page, 'kokoro_voices')).map(v => v.id)).not.toContain(id)

    // Save downloads it.
    await page.locator('#manage-voices').click()
    await sheet.locator(`.voice-row[data-voice="${id}"] input`).check()
    await sheet.getByRole('button', { name: 'Save' }).click()
    await expect(sheet).toHaveCount(0, { timeout: 60_000 })
    expect((await invoke(page, 'kokoro_voices')).map(v => v.id)).toContain(id)
    await expect(page.locator('.voice-count')).toContainText(`${installed.length + 1} of 28`)

    // And removing it again.
    await page.locator('#manage-voices').click()
    await sheet.locator(`.voice-row[data-voice="${id}"] input`).uncheck()
    await expect(sheet.locator(`.voice-row[data-voice="${id}"] .voice-status`)).toHaveText('Will be removed')
    await sheet.getByRole('button', { name: 'Save' }).click()
    await expect(sheet).toHaveCount(0)
    expect((await invoke(page, 'kokoro_voices')).map(v => v.id)).not.toContain(id)
  })
})
