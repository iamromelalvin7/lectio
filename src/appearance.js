import { getCurrentWindow } from '@tauri-apps/api/window'
import { saveSettings, settings } from './store.js'
import { THEMES, themeById } from './themes.js'

// One app theme colours everything. The sun/moon button flips between the light theme and the
// dark theme you last chose; Settings and the reader's swatches pick a specific one.

const VARS_KEY = 'lectio:theme-vars'
const listeners = new Set()

export const currentTheme = () => themeById(settings.theme)
export const isDark = () => currentTheme().dark
export const onThemeChange = fn => listeners.add(fn)

export const applyAppearance = () => {
  const t = currentTheme()
  const root = document.documentElement
  root.dataset.appearance = t.dark ? 'dark' : 'light'
  root.dataset.theme = t.id
  for (const [name, value] of Object.entries(t.vars)) root.style.setProperty(name, value)
  // The pre-paint script reads this so the next launch opens in the right colours.
  try { localStorage.setItem(VARS_KEY, JSON.stringify({ dark: t.dark, id: t.id, vars: t.vars })) } catch {}
  getCurrentWindow().setTheme(t.dark ? 'dark' : 'light').catch(() => {})
  const toggle = document.getElementById('appearance-toggle')
  if (toggle) {
    const label = t.dark ? 'Switch to light mode' : 'Switch to dark mode'
    toggle.setAttribute('aria-label', label)
    toggle.title = label
    toggle.setAttribute('aria-pressed', String(t.dark))
  }
  for (const fn of listeners) fn(t)
}

export const setTheme = id => {
  const t = themeById(id)
  saveSettings({ theme: t.id, [t.dark ? 'darkTheme' : 'lightTheme']: t.id })
  applyAppearance()
}

export const toggleAppearance = () =>
  setTheme(isDark() ? settings.lightTheme ?? 'paper' : settings.darkTheme ?? 'night')

export { THEMES }
