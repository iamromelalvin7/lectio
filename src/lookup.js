import { Channel, invoke } from '@tauri-apps/api/core'

// Select text in a book → a small menu offers Define (offline WordNet) and Explain (Groq AI).
// Results open in a side panel next to the page so the passage stays readable.

const $ = id => document.getElementById(id)
const DEFINE_MAX_WORDS = 3

let selection = null // { text, context, rect }
let current = null // what the panel shows: { mode, text, context }
let run = 0
let lastAnswer = null // { text, context, answer }: reshown when the same passage is explained again
let hooks = { title: () => '', onOpen: () => {}, openSettings: () => {}, highlight: () => {}, removeHighlight: () => {}, note: () => {}, chapterText: async () => ({ chapter: '', text: '' }) }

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
    if (e.target.closest('[data-note-highlight]') && selection) {
      const chosen = selection
      hideMenu()
      return hooks.note(chosen)
    }
    if (e.target.closest('[data-remove-highlight]') && selection?.highlightId) {
      const ids = selection.highlightIds?.length ? selection.highlightIds : [selection.highlightId]
      hideMenu()
      return hooks.removeHighlight(ids)
    }
    if (e.target.closest('[data-read-from]') && selection) {
      hooks.readFrom() // takes the selection before the menu closes
      return hideMenu()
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
    if (!e.target.closest('#lookup-panel, #sel-menu, #r-ask')) outsideClick()
  })
}

// Engines report the selection as { text, context, rect } in window coordinates, or null.
export const onSelection = next => {
  selection = next?.text ? next : null
  if (!selection) return hideMenu()
  const menu = $('sel-menu')
  menu.querySelector('[data-lookup="define"]').hidden = !canDefine(selection.text)
  menu.querySelector('[data-read-from]').hidden = !hooks.canRead()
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
  stopListening()
  run++
  current = null
  $('lookup-panel').hidden = true
  $('r-ask')?.setAttribute('aria-pressed', 'false')
}

const open = (mode, text, context) => {
  current = { mode, text, context }
  hooks.onOpen()
  $('lookup-panel').hidden = false
  $('r-ask')?.setAttribute('aria-pressed', 'false')
  $('lookup-title').textContent = mode === 'define' ? 'Define' : 'Explain'
  $('lookup-quote').hidden = false
  $('lookup-quote').textContent = text
  if (mode === 'define') define(text)
  else explain(text, context)
}

// Listen: reads the answer aloud with your read-aloud voice. Press again to stop.
const SPEAKER_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>'
const STOP_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1.5"/></svg>'
let listening = null // { stop } for the answer being read
const stopListening = () => {
  listening?.stop()
  listening = null
}
const listenButton = node => {
  const b = el('button', 'lk-btn lk-listen')
  b.type = 'button'
  const show = on => {
    b.innerHTML = `${on ? STOP_ICON : SPEAKER_ICON}<span>${on ? 'Stop' : 'Listen'}</span>`
    b.setAttribute('aria-pressed', String(on))
    b.title = on ? 'Stop reading the answer' : 'Read the answer aloud'
  }
  show(false)
  b.addEventListener('click', async () => {
    if (b.getAttribute('aria-pressed') === 'true') return stopListening()
    show(true)
    listening = await hooks.listen(node, (state, message) => {
      if (state === 'stopped' || state === 'error') show(false)
      if (state === 'error') b.title = message ?? 'Couldn’t read the answer aloud'
    })
  })
  return b
}

const body = (...children) => {
  stopListening()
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

const explainFooter = answer => foot(el('span', 'lk-credit', 'AI answer from Groq. It can be wrong.'), listenButton(answer))

// The Groq key is managed on the Settings page.
const needsKey = message =>
  body(el('p', 'lk-empty', message), button('Open Settings', () => hooks.openSettings(), 'lk-btn primary'))

const showAnswer = answer => {
  const node = el('div', 'lk-answer')
  node.textContent = answer
  body(node)
  explainFooter(node)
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
      explainFooter(answer)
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


// ---- Ask this chapter: a summary of it, or answers to your questions about it ----

const CHAPTER_LIMIT = 20000

// Long chapters are sent as evenly spaced excerpts, in order, to stay inside Groq's free limits.
export const excerpt = (text, limit = CHAPTER_LIMIT) => {
  if (text.length <= limit) return { text, excerpted: false }
  const count = 5
  const size = Math.floor(limit / count)
  const parts = []
  for (let i = 0; i < count; i++) {
    const at = Math.floor((i * (text.length - size)) / (count - 1))
    parts.push(text.slice(at, at + size).trim())
  }
  return { text: parts.join('\n[…]\n'), excerpted: true }
}

export const openAsk = () => {
  run++
  current = { mode: 'ask' }
  hooks.onOpen()
  $('lookup-panel').hidden = false
  $('r-ask')?.setAttribute('aria-pressed', 'true')
  $('lookup-title').textContent = 'Ask this chapter'
  $('lookup-quote').hidden = true

  const wrap = el('div', 'ask')
  wrap.append(el('p', 'lk-note', 'Answers come from the text of the chapter you’re reading.'))
  const summarise = button('Summarise this chapter', () => ask('summary'), 'lk-btn primary')
  summarise.dataset.askSummary = ''
  const form = el('form', 'ask-form')
  const input = el('textarea', 'ask-input')
  input.rows = 2
  input.placeholder = 'Ask a question about this chapter'
  input.setAttribute('aria-label', 'Your question')
  const send = el('button', 'lk-btn', 'Ask')
  send.type = 'submit'
  form.append(input, send)
  form.addEventListener('submit', e => {
    e.preventDefault()
    if (input.value.trim()) ask('question', input.value.trim())
  })
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      form.requestSubmit()
    }
  })
  const answer = el('div', 'ask-answer')
  answer.setAttribute('aria-live', 'polite')
  wrap.append(summarise, form, answer)
  body(wrap)
  input.focus()
}

const ask = async (mode, question = null) => {
  const mine = ++run
  const box = $('lookup-body').querySelector('.ask-answer')
  if (!box) return
  const say = (...nodes) => {
    stopListening()
    box.replaceChildren(...nodes)
  }
  let hasKey = false
  try {
    hasKey = await invoke('ai_key_status')
  } catch (error) {
    if (mine === run) say(el('p', 'lk-error', String(error)))
    return
  }
  if (mine !== run) return
  if (!hasKey) {
    return say(el('p', 'lk-empty', 'Summaries and questions use Groq’s AI, which needs a free API key. Add one in Settings.'),
      button('Open Settings', () => hooks.openSettings(), 'lk-btn primary'))
  }

  const waiting = status(mode === 'summary' ? 'Reading the chapter…' : 'Thinking…')
  waiting.classList.add('pulse')
  say(waiting)
  const { chapter, text } = await hooks.chapterText()
  if (mine !== run) return
  const sent = excerpt(text ?? '')
  const heading = el('p', 'ask-q', mode === 'summary' ? `Summary of ${chapter || 'this chapter'}` : question)
  const answer = el('div', 'lk-answer')

  let full = ''
  const channel = new Channel()
  channel.onmessage = event => {
    if (mine !== run) return
    if (event.type === 'delta') {
      if (!full) say(heading, answer)
      full += event.text
      answer.textContent = full.replace(/\*\*(.+?)\*\*/g, '$1').trimStart()
    } else if (event.type === 'done') {
      foot(el('span', 'lk-credit', `AI answer from Groq. It can be wrong.${sent.excerpted ? ' Long chapter: based on excerpts.' : ''}`), listenButton(answer))
    }
  }
  try {
    await invoke('ask_book', {
      mode,
      question,
      text: sent.text,
      title: hooks.title(),
      chapter: chapter ?? '',
      excerpted: sent.excerpted,
      onEvent: channel,
    })
  } catch (error) {
    if (mine !== run) return
    const message = String(error)
    const nodes = [el('p', 'lk-error', message), button('Try again', () => ask(mode, question))]
    if (/api key/i.test(message)) nodes.push(button('Open Settings', () => hooks.openSettings(), 'lk-link'))
    say(...nodes)
  }
}
