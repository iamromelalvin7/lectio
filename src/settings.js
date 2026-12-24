import { invoke } from '@tauri-apps/api/core'
import { openPath, openUrl } from '@tauri-apps/plugin-opener'
import { THEMES, currentTheme, setTheme } from './appearance.js'
import { settings } from './store.js'

// The Settings page in the library: theme, the library folder, and the key for AI explanations.

const KEY_URL = 'https://console.groq.com/keys'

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

const libraryGroup = root => {
  const section = group('Library', 'Lectio reads the Book Library folder on your Desktop. Add books by dropping them into it; they are sorted into categories automatically.')
  section.append(btn('Open library folder', () => openPath(root).catch(console.error)))
  return section
}

const aiGroup = () => {
  const section = group('AI explanations', 'Explain sends the text you select, and the passage around it, to Groq’s AI. It needs a free Groq API key.')
  const slot = el('div', 'set-ai')
  section.append(slot)

  const showStatus = async message => {
    let hasKey = false
    try {
      hasKey = await invoke('ai_key_status')
    } catch (error) {
      slot.replaceChildren(el('p', 'set-error', String(error)))
      return
    }
    const nodes = []
    if (message) nodes.push(el('p', 'set-ok', message))
    if (hasKey) {
      nodes.push(el('p', 'set-state', 'A key is saved in Windows Credential Manager on this computer.'))
      const row = el('div', 'set-actions')
      row.append(
        btn('Replace key', () => showForm(true), 'btn primary'),
        btn('Remove key', async () => {
          try {
            await invoke('ai_clear_key')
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
    step1.append('Create a key at ', btn('console.groq.com', () => openUrl(KEY_URL).catch(console.error), 'text-link'))
    steps.append(step1, el('li', null, replacing ? 'Paste the new key and save. It replaces the old one.' : 'Paste it here and save.'))
    const field = el('label', 'field')
    field.append(el('span', null, 'Groq API key'))
    const input = el('input')
    Object.assign(input, { type: 'password', placeholder: 'gsk_…', autocomplete: 'off', spellcheck: false })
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
        await invoke('ai_set_key', { key: input.value })
        showStatus('Key saved. Explain is ready.')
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
  return section
}

export const renderSettings = (body, { root }) => {
  const page = el('div', 'settings')
  page.append(themeGroup(), libraryGroup(root), aiGroup())
  body.append(page)
}

// Re-draw only the theme pickers when the theme changes, so a half-typed key isn't lost.
export const refreshThemeGroup = body => {
  const old = body.querySelector('.settings .set-group')
  if (old) old.replaceWith(themeGroup())
}
