import { invoke } from '@tauri-apps/api/core'
import { openUrl } from '@tauri-apps/plugin-opener'
import { message, open as openDialog } from '@tauri-apps/plugin-dialog'
import { THEMES, currentTheme, setTheme } from './appearance.js'
import { renameRoot, saveSettings, settings } from './store.js'
import { getVersion } from '@tauri-apps/api/app'
import { KOKORO_VOICES, downloadVoice, elevenVoices, installedVoices, kokoroStatus, loadKokoro, removeVoice, voiceSample } from './voices/index.js'
import { checkForUpdate, updateState } from './updates.js'

// The Settings page in the library: theme, the library folder, read-aloud voices and API keys.

const el = (tag, className, text) => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

const btn = (label, onClick, className = 'btn') => {
  const b = el('button', className, label)
  b.type = 'button'
  b.addEventListener('click', onClick)
  return b
}

const group = (title, note) => {
  const section = el('section', 'set-group')
  section.append(el('h2', 'set-title', title))
  if (note) section.append(el('p', 'set-note', note))
  return section
}

// A small picture of the theme: a sidebar strip, a page with lines of text, an accent mark.
const preview = t => {
  const box = el('span', 'theme-preview')
  const { side, page, ink, accent } = t.preview
  box.style.setProperty('--pv-side', side)
  box.style.setProperty('--pv-page', page)
  box.style.setProperty('--pv-ink', ink)
  box.style.setProperty('--pv-accent', accent)
  box.append(el('span', 'pv-side'), el('span', 'pv-page'))
  box.querySelector('.pv-page').append(el('span', 'pv-line'), el('span', 'pv-line'), el('span', 'pv-line short'))
  box.querySelector('.pv-side').append(el('span', 'pv-dot'))
  return box
}

const themeGroup = () => {
  const section = group('Theme', 'Colours the library, the title bar and the pages of every book. The sun and moon button in the sidebar switches between your light theme and your dark theme.')
  for (const [label, dark] of [['Light', false], ['Dark', true]]) {
    section.append(el('h3', 'set-sub', label))
    const grid = el('div', 'theme-grid')
    grid.setAttribute('role', 'radiogroup')
    grid.setAttribute('aria-label', `${label} themes`)
    const paired = dark ? settings.darkTheme ?? 'night' : settings.lightTheme ?? 'paper'
    for (const t of THEMES.filter(t => t.dark === dark)) {
      const card = el('button', 'theme-card')
      card.type = 'button'
      card.setAttribute('role', 'radio')
      card.setAttribute('aria-checked', String(t.id === currentTheme().id))
      // The theme the sun/moon button will switch to, when it isn't the one showing.
      if (t.id === paired && t.id !== currentTheme().id) card.dataset.paired = 'true'
      const name = el('span', 'theme-name', t.name)
      if (card.dataset.paired) name.append(el('span', 'theme-paired', ` (${dark ? 'dark' : 'light'} mode)`))
      card.append(preview(t), name)
      card.addEventListener('click', () => setTheme(t.id))
      grid.append(card)
    }
    section.append(grid)
  }
  return section
}

// Pick where the library lives. Lectio keeps it in a "Book Library" folder at that place (or
// uses the folder you picked, if it is one), and can move your books there.
export const chooseLibraryLocation = async ({ root, books = [] }) => {
  const picked = await openDialog({ directory: true, title: 'Choose where to keep your library' }).catch(() => null)
  if (!picked) return false
  const target = await invoke('library_target', { folder: picked })
  if (target.toLowerCase() === root.toLowerCase()) return false
  let moveBooks = false
  if (books.length) {
    const answer = await message(
      `Move your ${books.length === 1 ? 'book' : `${books.length} books`} to the new location?\n\n${target}\n\nIf you don't move them, they stay in ${root} and Lectio shows the new location's books instead.`,
      { title: 'Change library location', kind: 'info', buttons: { yes: 'Move books', no: 'Don’t move', cancel: 'Cancel' } },
    )
    if (answer === 'Cancel' || answer === 'cancel') return false
    moveBooks = answer === 'Yes' || answer === 'yes' || answer === 'Move books'
  }
  const result = await invoke('set_library_location', { folder: picked, moveBooks })
  if (moveBooks) renameRoot(root, result.root)
  return true
}

const libraryGroup = ({ root, library, onChange }) => {
  const section = group('Library', 'Books you add are copied into this folder and sorted into subfolders by subject. You can also drop books into it in File Explorer.')
  const slot = el('div', 'set-ai')
  const where = el('p', 'set-state set-path')
  where.append(el('span', 'set-path-label', 'Location: '), el('span', 'set-path-value', root))
  const state = el('p', 'set-error')
  state.hidden = true
  const actions = el('div', 'set-actions')
  const change = btn('Change location…', async () => {
    change.disabled = true
    state.hidden = true
    try {
      if (await chooseLibraryLocation(library)) onChange?.()
    } catch (error) {
      state.hidden = false
      state.textContent = String(error?.message ?? error)
    }
    change.disabled = false
  }, 'btn primary')
  actions.append(change, btn('Show in File Explorer', () => invoke('open_library_folder').catch(error => {
    state.hidden = false
    state.textContent = String(error?.message ?? error)
  })))
  slot.append(where, actions, state)
  section.append(slot)
  return section
}

// Add / replace / remove an API key kept in Windows Credential Manager.
const keyPanel = ({ commands, service, url, urlText, placeholder, saved, onChange }) => {
  const slot = el('div', 'set-ai')

  const showStatus = async message => {
    let hasKey = false
    try {
      hasKey = await invoke(commands.status)
    } catch (error) {
      slot.replaceChildren(el('p', 'set-error', String(error)))
      return
    }
    onChange?.(hasKey)
    const nodes = []
    if (message) nodes.push(el('p', 'set-ok', message))
    if (hasKey) {
      nodes.push(el('p', 'set-state', 'A key is saved in Windows Credential Manager on this computer.'))
      const row = el('div', 'set-actions')
      row.append(
        btn('Replace key', () => showForm(true), 'btn primary'),
        btn('Remove key', async () => {
          try {
            await invoke(commands.clear)
            showStatus('Key removed.')
          } catch (error) {
            slot.replaceChildren(el('p', 'set-error', String(error)))
          }
        }),
      )
      nodes.push(row)
    } else {
      nodes.push(el('p', 'set-state', 'No key saved yet.'))
      nodes.push(btn('Add key', () => showForm(false), 'btn primary'))
    }
    slot.replaceChildren(...nodes)
  }

  const showForm = replacing => {
    const form = el('form', 'set-form')
    const steps = el('ol', 'set-steps')
    const step1 = el('li')
    step1.append('Create a key at ', btn(urlText, () => openUrl(url).catch(console.error), 'text-link'))
    steps.append(step1, el('li', null, replacing ? 'Paste the new key and save. It replaces the old one.' : 'Paste it here and save.'))
    const field = el('label', 'field')
    field.append(el('span', null, `${service} API key`))
    const input = el('input')
    Object.assign(input, { type: 'password', placeholder, autocomplete: 'off', spellcheck: false })
    field.append(input)
    const error = el('p', 'set-error')
    error.setAttribute('role', 'alert')
    const save = el('button', 'btn primary', 'Save key')
    save.type = 'submit'
    const row = el('div', 'set-actions')
    row.append(save, btn('Cancel', () => showStatus()))
    form.append(steps, field, row, error)
    form.addEventListener('submit', async e => {
      e.preventDefault()
      error.textContent = ''
      save.disabled = true
      save.textContent = 'Checking…'
      try {
        await invoke(commands.set, { key: input.value })
        showStatus(saved)
      } catch (err) {
        error.textContent = String(err)
        save.disabled = false
        save.textContent = 'Save key'
      }
    })
    slot.replaceChildren(form)
    input.focus()
  }

  slot.append(el('p', 'set-state', 'Checking…'))
  showStatus()
  return slot
}

const aiGroup = () => {
  const section = group('AI explanations', 'Explain, Summarise this chapter and Ask send the text you chose to Groq’s AI. They need a free Groq API key.')
  section.append(keyPanel({
    commands: { status: 'ai_key_status', set: 'ai_set_key', clear: 'ai_clear_key' },
    service: 'Groq',
    url: 'https://console.groq.com/keys',
    urlText: 'console.groq.com',
    placeholder: 'gsk_…',
    saved: 'Key saved. Explain is ready.',
  }))
  return section
}

// Every Kokoro voice: hear a sample, download it, or remove it.
const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>'
const STOP = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1.5"/></svg>'

const voiceList = () => {
  const wrap = el('div', 'voice-list')
  const sample = new Audio()
  let playing = null
  const stopSample = () => {
    sample.pause()
    if (playing) {
      playing.innerHTML = PLAY
      playing.setAttribute('aria-label', playing.dataset.label)
      playing.title = playing.dataset.label
    }
    playing = null
  }
  sample.onended = stopSample

  const render = async () => {
    const have = await installedVoices({ fresh: true })
    const rows = []
    for (const [accent, title] of [['American', 'American English'], ['British', 'British English']]) {
      rows.push(el('h4', 'voice-group', title))
      for (const v of KOKORO_VOICES.filter(v => v.accent === accent)) {
        const row = el('div', 'voice-row')
        row.dataset.voice = v.id
        const play = el('button', 'voice-play')
        play.type = 'button'
        play.dataset.label = `Play a sample of ${v.name}`
        play.setAttribute('aria-label', play.dataset.label)
        play.title = play.dataset.label
        play.innerHTML = PLAY
        play.addEventListener('click', () => {
          const was = playing
          stopSample()
          if (was === play) return
          sample.src = voiceSample(v.id)
          sample.volume = settings.ttsVolume ?? 1
          sample.play().catch(() => {})
          playing = play
          play.innerHTML = STOP
          play.setAttribute('aria-label', 'Stop')
          play.title = 'Stop'
        })
        const name = el('span', 'voice-name', v.name)
        const meta = el('span', 'voice-meta', v.gender)
        const status = el('span', 'voice-status', have.has(v.id) ? 'Installed' : '')
        const action = have.has(v.id)
          ? btn('Remove', async () => {
            action.disabled = true
            try {
              await removeVoice(v.id)
            } catch (error) {
              status.textContent = String(error?.message ?? error)
            }
            render()
          }, 'btn voice-action')
          : btn('Download', async () => {
            action.disabled = true
            action.textContent = 'Downloading…'
            try {
              await downloadVoice(v.id)
              render()
            } catch (error) {
              status.className = 'voice-status set-error'
              status.textContent = 'Download failed'
              status.title = String(error?.message ?? error)
              action.disabled = false
              action.textContent = 'Retry'
            }
          }, 'btn voice-action')
        // One voice always stays, so read aloud works offline.
        if (have.has(v.id) && have.size === 1) {
          action.disabled = true
          action.title = 'At least one voice stays installed'
        }
        row.append(play, name, meta, status, action)
        rows.push(row)
      }
    }
    wrap.replaceChildren(el('h4', 'set-sub voice-title', 'Voices'), el('p', 'set-note', 'Play a sample to hear a voice. Each voice is about 0.5 MB.'), ...rows)
  }
  render()
  return wrap
}

const voiceGroup = () => {
  const section = group('Read aloud', 'Choose the voice that reads your books. You can also switch in the voice menu while listening.')

  const picker = el('div', 'set-segs')
  picker.setAttribute('role', 'radiogroup')
  picker.setAttribute('aria-label', 'Voice engine')
  const choices = [
    ['kokoro', 'Kokoro', 'Offline and free. Natural voices made on this computer.'],
    ['eleven', 'ElevenLabs', 'The most lifelike voices. Needs internet and your ElevenLabs key; uses your credits.'],
  ]
  const cards = new Map()
  for (const [id, name, note] of choices) {
    const card = el('button', 'set-seg')
    card.type = 'button'
    card.setAttribute('role', 'radio')
    card.dataset.engine = id
    card.append(el('span', 'set-seg-name', name), el('span', 'set-seg-note', note))
    card.addEventListener('click', () => {
      if (card.disabled) return
      saveSettings({ ttsEngine: id })
      mark()
    })
    cards.set(id, card)
    picker.append(card)
  }
  let hasEleven = false
  const mark = () => {
    const current = settings.ttsEngine === 'eleven' && hasEleven ? 'eleven' : 'kokoro'
    for (const [id, card] of cards) card.setAttribute('aria-checked', String(id === current))
    cards.get('eleven').disabled = !hasEleven
    cards.get('eleven').title = hasEleven ? '' : 'Add an ElevenLabs key below first'
  }
  mark()
  section.append(picker)

  section.append(el('h3', 'set-sub', 'Kokoro'))
  const kokoroSlot = el('div', 'set-ai')
  const showKokoro = async () => {
    const status = await kokoroStatus()
    if (status !== 'missing') {
      kokoroSlot.replaceChildren(el('p', 'set-state', status === 'built-in'
        ? 'Installed. Works offline.'
        : 'Downloaded. Works offline.'))
      return
    }
    const download = btn('Download now', async () => {
      download.disabled = true
      const state = kokoroSlot.querySelector('.set-state')
      try {
        await loadKokoro(f => { state.textContent = `Downloading… ${Math.round(f * 100)}%` })
        showKokoro()
      } catch (error) {
        kokoroSlot.replaceChildren(el('p', 'set-error', String(error.message ?? error)), download)
        download.disabled = false
      }
    }, 'btn')
    kokoroSlot.replaceChildren(
      el('p', 'set-state', 'Not downloaded. The voice (90 MB) downloads automatically the first time you listen.'),
      download,
    )
  }
  showKokoro()
  section.append(kokoroSlot, voiceList())

  section.append(el('h3', 'set-sub', 'ElevenLabs'))
  section.append(el('p', 'set-note', 'Free accounts get about 10,000 characters a month, roughly a chapter. Lectio uses the Flash model, which costs half as much as the others.'))
  section.append(keyPanel({
    commands: { status: 'eleven_key_status', set: 'eleven_set_key', clear: 'eleven_clear_key' },
    service: 'ElevenLabs',
    url: 'https://elevenlabs.io/app/settings/api-keys',
    urlText: 'elevenlabs.io',
    placeholder: 'sk_…',
    saved: 'Key saved. ElevenLabs voices are in the voice menu.',
    onChange: has => {
      hasEleven = has
      if (has) elevenVoices({ fresh: true }).catch(() => {})
      else if (settings.ttsEngine === 'eleven') saveSettings({ ttsEngine: 'kokoro' })
      mark()
    },
  }))
  return section
}

const updatesGroup = () => {
  const section = group('Updates', 'Keep Lectio up to date with the latest features and fixes.')
  const version = el('p', 'set-state', 'Lectio')
  getVersion().then(v => { version.textContent = `Version: ${v}` }).catch(() => {})

  const auto = el('button', 'toggle set-toggle', 'Download updates automatically')
  auto.type = 'button'
  auto.id = 'set-auto-update'
  const syncAuto = () => auto.setAttribute('aria-pressed', String(settings.autoUpdate !== false))
  auto.addEventListener('click', () => {
    saveSettings({ autoUpdate: settings.autoUpdate === false })
    syncAuto()
  })
  syncAuto()
  const autoNote = el('p', 'set-note', 'Updates download in the background, so installing one takes a single restart.')

  const state = el('p', 'set-state')
  state.hidden = true
  const check = btn('Check for updates', async () => {
    check.disabled = true
    state.hidden = false
    state.className = 'set-state'
    state.textContent = 'Checking for updates…'
    try {
      const found = await checkForUpdate()
      state.textContent = found
        ? `Version ${found} is ${updateState().downloaded ? 'ready to install' : 'available'}.`
        : 'Lectio is up to date.'
    } catch {
      state.className = 'set-error'
      state.textContent = 'Couldn’t check for updates. Check your connection and try again.'
    }
    check.disabled = false
  })
  const slot = el('div', 'set-ai')
  const actions = el('div', 'set-actions')
  actions.append(check)
  slot.append(version, auto, autoNote, actions, state)
  section.append(slot)
  return section
}

export const renderSettings = (body, { root, library, onChange }) => {
  const page = el('div', 'settings')
  page.append(themeGroup(), libraryGroup({ root, library, onChange }), voiceGroup(), aiGroup(), updatesGroup())
  body.append(page)
}

// Re-draw only the theme pickers when the theme changes, so a half-typed key isn't lost.
export const refreshThemeGroup = body => {
  const old = body.querySelector('.settings .set-group')
  if (old) old.replaceWith(themeGroup())
}
