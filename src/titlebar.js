import { getCurrentWindow } from '@tauri-apps/api/window'

// Lectio draws its own title bar so it can take the app's colours; these are the window buttons.
export const initTitlebar = () => {
  const win = getCurrentWindow()
  const max = document.getElementById('win-max')
  const syncMax = async () => {
    const maximised = await win.isMaximized()
    document.documentElement.dataset.maximised = String(maximised)
    const label = maximised ? 'Restore' : 'Maximise'
    max.setAttribute('aria-label', label)
    max.title = label
  }
  document.getElementById('win-min').addEventListener('click', () => win.minimize())
  max.addEventListener('click', () => win.toggleMaximize())
  document.getElementById('win-close').addEventListener('click', () => win.close())
  win.onResized(syncMax)
  syncMax()
}
