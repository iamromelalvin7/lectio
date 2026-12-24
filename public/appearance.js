// Runs before the page paints so the app opens in its theme without a flash, and restores a
// hidden sidebar so the layout doesn't jump.
try {
  const root = document.documentElement
  const state = JSON.parse(localStorage.getItem('lectio:v1'))
  const cached = JSON.parse(localStorage.getItem('lectio:theme-vars'))
  const theme = state?.settings?.theme ?? 'paper'
  if (cached && cached.id === theme) {
    for (const name in cached.vars) root.style.setProperty(name, cached.vars[name])
    root.dataset.appearance = cached.dark ? 'dark' : 'light'
  } else {
    root.dataset.appearance = theme === 'night' ? 'dark' : 'light'
  }
  root.dataset.theme = theme
  root.dataset.side = state?.ui?.sideCollapsed ? 'collapsed' : 'open'
} catch {
  document.documentElement.dataset.appearance = 'light'
  document.documentElement.dataset.side = 'open'
}
