import { check } from '@tauri-apps/plugin-updater'
import { relaunch } from '@tauri-apps/plugin-process'
import { flush, settings } from './store.js'

// Updates come from the newest GitHub release. Nothing pops up: a slim bar under the title bar
// says when one is out, and Lectio only restarts when you press the button.
// "Install updates automatically" (on by default) downloads the update quietly first, so the
// bar only asks to restart; with it off, nothing downloads until you choose to update.

const $ = id => document.getElementById(id)
const EVERY = 6 * 60 * 60 * 1000

let pending = null // the Update found, if any
let downloaded = false
let busy = null
let dismissed = false
const listeners = new Set()

export const updateState = () => ({ version: pending?.version ?? null, downloaded })
export const onUpdateChange = fn => (listeners.add(fn), () => listeners.delete(fn))
const changed = () => { for (const fn of listeners) fn(updateState()) }

const autoInstall = () => settings.autoUpdate !== false

const bar = () => $('update-bar')

const showBar = () => {
  if (!pending || dismissed) return
  const text = bar().querySelector('.update-text')
  const go = $('update-go')
  text.textContent = downloaded
    ? `Lectio ${pending.version} is ready to install.`
    : `A new version of Lectio (${pending.version}) is available.`
  go.textContent = downloaded ? 'Restart to update' : 'Update now'
  go.disabled = false
  $('update-later').disabled = false
  bar().hidden = false
}

const download = async onProgress => {
  if (downloaded) return
  let total = 0
  let loaded = 0
  await pending.download(event => {
    if (event.event === 'Started') total = event.data.contentLength ?? 0
    if (event.event === 'Progress') {
      loaded += event.data.chunkLength
      if (total) onProgress?.(loaded / total)
    }
  })
  downloaded = true
  changed()
}

/** Looks for a new version. Returns its version number, or null when Lectio is up to date. */
export const checkForUpdate = async () => {
  busy ??= (async () => {
    const found = await check()
    if (!found) return null
    if (found.version !== pending?.version) {
      pending = found
      downloaded = false
      dismissed = false
    }
    changed()
    if (autoInstall()) {
      // A failed quiet download is no reason to bother anyone: the bar just offers the update.
      await download().catch(() => {})
    }
    showBar()
    return found.version
  })().finally(() => { busy = null })
  return busy
}

const installNow = async () => {
  const go = $('update-go')
  go.disabled = true
  $('update-later').disabled = true
  const text = bar().querySelector('.update-text')
  try {
    await download(f => { text.textContent = `Downloading update… ${Math.round(f * 100)}%` })
    text.textContent = 'Installing update…'
    flush()
    await pending.install()
    await relaunch()
  } catch (error) {
    console.error('Update failed', error)
    text.textContent = 'The update couldn’t be installed. Check your connection and try again.'
    go.textContent = 'Retry'
    go.disabled = false
    $('update-later').disabled = false
  }
}

export const initUpdates = () => {
  $('update-go').addEventListener('click', installNow)
  $('update-later').addEventListener('click', () => {
    dismissed = true
    bar().hidden = true
  })
  // Development builds aren't installed, so they don't check by themselves.
  if (import.meta.env.DEV) return
  const quietly = () => checkForUpdate().catch(() => {})
  setTimeout(quietly, 4000)
  setInterval(quietly, EVERY)
}
