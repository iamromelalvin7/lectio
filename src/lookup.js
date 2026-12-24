import { Channel, invoke } from '@tauri-apps/api/core'

// Select text in a book → a small menu offers Define (offline WordNet) and Explain (Groq AI).
// Results open in a side panel next to the page so the passage stays readable.

const $ = id => document.getElementById(id)
const DEFINE_MAX_WORDS = 3

let selection = null // { text, context, rect }
let current = null // what the panel shows: { mode, text, context }
let run = 0
let lastAnswer = null // { text, context, answer }: reshown when the same passage is explained again
let hooks = { title: () => '', onOpen: () => {}, openSettings: () => {}, highlight: () => {}, removeHighlight: () => {} }

const el = (tag, className, text) => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

const button = (label, onClick, className = 'lk-btn') => {
  const b = el('button', className, label)
  b.type = 'button'
  b.addEventListener('click', onClick)
  return b
}

const canDefine = text => text.length <= 40 && text.split(/\s+/).length <= DEFINE_MAX_WORDS

export const initLookup = options => {
  hooks = { ...hooks, ...options }
  $('sel-menu').addEventListener('pointerdown', e => e.preventDefault()) // keep the book's selection
  $('sel-menu').addEventListener('click', e => {
    const color = e.target.closest('[data-highlight]')?.dataset.highlight
    if (color && selection) {
      const chosen = selection
      hideMenu()
      return hooks.highlight(color, chosen)
    }
    if (e.target.closest('[data-remove-highlight]') && selection?.highlightId) {
      const ids = selection.highlightIds?.length ? selection.highlightIds : [selection.highlightId]
      hideMenu()
      return hooks.removeHighlight(ids)
    }
    const choice = e.target.closest('[data-lookup]')?.dataset.lookup
    if (!choice || !selection) return
    const { text, context } = selection
    hideMenu()
    open(choice, text, context)
  })
  $('lookup-close').addEventListener('click', () => closeLookup())
  window.addEventListener('resize', hideMenu)
  // A click anywhere outside the panel closes it. Clicks inside the book's own frame arrive
  // through outsideClick(), since they never reach this document.
  document.addEventListener('pointerdown', e => {
    if (!e.target.closest('#lookup-panel, #sel-menu')) outsideClick()
  })
}

// Engines report the selection as { text, context, rect } in window coordinates, or null.
export const onSelection = next => {
  selection = next?.text ? next : null
  if (!selection) return hideMenu()
  const menu = $('sel-menu')
  menu.querySelector('[data-lookup="define"]').hidden = !canDefine(selection.text)
  // On an existing highlight the dots recolour it and Remove deletes it.
  menu.querySelector('[data-remove-highlight]').hidden = !selection.highlightId
  for (const dot of menu.querySelectorAll('[data-highlight]')) {
    dot.setAttribute('aria-pressed', String(dot.dataset.highlight === selection.color))
  }
  menu.hidden = false

  // Centre above the selection; drop below it when there's no room at the top.
  const { rect } = selection
  const box = menu.getBoundingClientRect()
  const gap = 10
  const above = rect.top - box.height - gap
  const top = above > 8 ? above : rect.bottom + gap
  const left = Math.min(window.innerWidth - box.width - 8, Math.max(8, (rect.left + rect.right) / 2 - box.width / 2))
  menu.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`
}

export const hideMenu = () => {
  $('sel-menu').hidden = true
}

export const isLookupOpen = () => !$('lookup-panel').hidden

export const outsideClick = () => {
  if (isLookupOpen()) closeLookup()
}

export const closeLookup = () => {
  run++
  current = null
  $('lookup-panel').hidden = true
}

const open = (mode, text, context) => {
  current = { mode, text, context }
  hooks.onOpen()
  $('lookup-panel').hidden = false
  $('lookup-title').textContent = mode === 'define' ? 'Define' : 'Explain'
  $('lookup-quote').textContent = text
  if (mode === 'define') define(text)
  else explain(text, context)
}

const body = (...children) => {
  $('lookup-body').replaceChildren(...children)
  $('lookup-foot').replaceChildren()
  $('lookup-foot').hidden = true
}

const foot = (...children) => {
  $('lookup-foot').replaceChildren(...children)
  $('lookup-foot').hidden = false
}

const status = text => el('p', 'lk-status', text)

const define = async text => {
  const mine = ++run
  body(status('Looking it up…'))
  let result
  try {
    result = await invoke('define', { word: text })
  } catch (error) {
    if (mine === run) body(el('p', 'lk-error', String(error)))
    return
  }
  if (mine !== run) return

  const explainButton = button('Explain in context', () => open('explain', current.text, current.context), 'lk-btn')
  if (!result) {
    body(el('p', 'lk-empty', `“${text}” isn't in the dictionary. Explain can still say what it means here.`), explainButton)
    return
  }

  const nodes = [el('h4', 'lk-word', result.word)]
  for (const meaning of result.meanings) {
    const section = el('section', 'lk-meaning')
    section.append(el('p', 'lk-pos', meaning.pos))
    const list = el('ol', 'lk-senses')
    for (const sense of meaning.senses) {
      const item = el('li')
      item.append(el('p', 'lk-def', sense.definition))
      for (const example of sense.examples) item.append(el('p', 'lk-ex', `“${example}”`))
      if (sense.synonyms.length) item.append(el('p', 'lk-syn', `Also: ${sense.synonyms.join(', ')}`))
      list.append(item)
    }
    section.append(list)
    nodes.push(section)
  }
  body(...nodes)
  foot(el('span', 'lk-credit', 'WordNet dictionary, offline'), explainButton)
}

const explainFooter = () => foot(el('span', 'lk-credit', 'AI answer from Groq. It can be wrong.'))

// The Groq key is managed on the Settings page.
const needsKey = message =>
  body(el('p', 'lk-empty', message), button('Open Settings', () => hooks.openSettings(), 'lk-btn primary'))

const showAnswer = answer => {
  const node = el('div', 'lk-answer')
  node.textContent = answer
  body(node)
  explainFooter()
}

// fresh: ask again even when this passage already has an answer (Try again).
const explain = async (text, context, { fresh = false } = {}) => {
  const mine = ++run
  $('lookup-title').textContent = 'Explain'
  if (!fresh && lastAnswer?.text === text && lastAnswer.context === context) return showAnswer(lastAnswer.answer)
  let hasKey = false
  try {
    hasKey = await invoke('ai_key_status')
  } catch (error) {
    if (mine === run) body(el('p', 'lk-error', String(error)))
    return
  }
  if (mine !== run) return
  if (!hasKey) return needsKey('Explain uses Groq’s AI, which needs a free API key. Add one in Settings; it takes about a minute.')

  const answer = el('div', 'lk-answer')
  const waiting = status('Thinking…')
  waiting.classList.add('pulse')
  body(waiting)

  let full = ''
  const channel = new Channel()
  channel.onmessage = event => {
    if (mine !== run) return
    if (event.type === 'delta') {
      if (!full) body(answer)
      full += event.text
      answer.textContent = full.replace(/\*\*(.+?)\*\*/g, '$1').trimStart()
    } else if (event.type === 'done') {
      lastAnswer = { text, context, answer: answer.textContent }
      explainFooter()
    }
  }

  try {
    await invoke('explain', { text, context, title: hooks.title(), onEvent: channel })
  } catch (error) {
    if (mine !== run) return
    const message = String(error)
    const nodes = [el('p', 'lk-error', message), button('Try again', () => explain(text, context, { fresh: true }))]
    if (/api key/i.test(message)) nodes.push(button('Open Settings', () => hooks.openSettings(), 'lk-link'))
    body(...nodes)
  }
}

