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
    if (await invoke(page, 'kokoro_status')) await expect(group).toContainText('The voice is downloaded')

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
