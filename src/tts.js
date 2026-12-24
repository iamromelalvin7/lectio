// Read aloud with the voices installed in Windows (free, offline). The text is split into
// sentences that keep their place in the page, so the sentence being read can be marked and
// the page turned to follow it.

const SKIP = 'script, style, noscript, rt, sup a, [aria-hidden="true"]'

// Sentences under `root` as { text, range }. `from`: start at this range (the top of the page).
// `spaced`: put a space between text nodes (PDF text layers split words into separate spans).
export const sentencesIn = (root, { from = null, spaced = false } = {}) => {
  if (!root) return []
  const doc = root.ownerDocument
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: node =>
      node.parentElement?.closest(SKIP) || !node.data.trim() ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  })
  // Text is grouped by its paragraph, heading or list item, so a heading is read (and marked)
  // on its own and never runs into the first sentence after it.
  const BLOCK = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, dd, dt, td, th, figcaption, pre, div, section, body'
  const groups = []
  let group = null
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (from && !groups.length && !group) {
      let before = false
      try { before = from.comparePoint(node, node.data.length) < 0 } catch {}
      if (before) continue
    }
    const block = spaced ? root : node.parentElement.closest(BLOCK)
    if (!group || group.block !== block) {
      group = { block, nodes: [], text: '' }
      groups.push(group)
    }
    if (spaced && group.text && !/\s$/.test(group.text)) group.text += ' '
    group.nodes.push({ node, start: group.text.length })
    group.text += node.data
  }

  const out = []
  const segmenter = new Intl.Segmenter(doc.documentElement.lang || 'en', { granularity: 'sentence' })
  for (const { nodes, text } of groups) {
    const locate = offset => {
      let lo = 0
      let hi = nodes.length - 1
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (nodes[mid].start <= offset) lo = mid
        else hi = mid - 1
      }
      const { node, start } = nodes[lo]
      return [node, Math.max(0, Math.min(node.data.length, offset - start))]
    }
    for (const { segment, index } of segmenter.segment(text)) {
      const words = segment.replace(/\s+/g, ' ').trim()
      if (!/[\p{L}\p{N}]/u.test(words)) continue
      const lead = segment.length - segment.trimStart().length
      const range = doc.createRange()
      range.setStart(...locate(index + lead))
      range.setEnd(...locate(index + segment.trimEnd().length))
      out.push({ text: words, range })
    }
  }
  return out
}

// When Windows hasn't listed its voices yet, wait for them (briefly).
export const loadVoices = () => new Promise(resolve => {
  const now = speechSynthesis.getVoices()
  if (now.length) return resolve(now)
  const done = () => resolve(speechSynthesis.getVoices())
  speechSynthesis.addEventListener('voiceschanged', done, { once: true })
  setTimeout(done, 1500)
})

const MARK = 'lectio-tts'

// source: { start(), next(current), reveal(range, index) } from the open book.
// options: { voice, rate, volume, onState(state) } where state is 'playing' | 'paused' | 'stopped'.
export const createSpeaker = (source, options) => {
  let block = null
  let i = 0
  let state = 'stopped'
  let run = 0

  const set = next => {
    state = next
    options.onState?.(state)
  }

  const unmark = () => block?.win?.CSS?.highlights?.delete(MARK)

  const mark = range => {
    const registry = block.win?.CSS?.highlights
    if (registry && block.win.Highlight) registry.set(MARK, new block.win.Highlight(range))
  }

  const speakNext = async mine => {
    while (mine === run) {
      if (!block || i >= block.sentences.length) {
        unmark()
        block = await source.next(block)
        i = 0
        if (mine !== run) return
        if (!block) return stop()
        continue
      }
      const sentence = block.sentences[i]
      mark(sentence.range)
      await source.reveal?.(sentence.range, block.index)
      if (mine !== run) return
      const said = await say(sentence.text)
      if (mine !== run) return
      if (said) i++
      else return stop()
    }
  }

  const say = text => new Promise(resolve => {
    const u = new SpeechSynthesisUtterance(text)
    const voice = speechSynthesis.getVoices().find(v => v.voiceURI === options.voice)
    if (voice) u.voice = voice
    u.rate = options.rate ?? 1
    u.volume = options.volume ?? 1
    u.onend = () => resolve(true)
    u.onerror = e => resolve(e.error === 'interrupted' || e.error === 'canceled' ? false : true)
    speechSynthesis.speak(u)
  })

  // Windows voices in WebView2 don't support speechSynthesis.pause(), so pausing stops the
  // sentence and Resume reads it again from its start.
  const play = () => {
    if (state === 'paused') {
      set('playing')
      speakNext(++run)
      return
    }
    if (state === 'playing') return
    set('playing')
    const mine = ++run
    Promise.resolve(source.startAsync ? source.startAsync() : source.start()).then(first => {
      if (mine !== run) return
      block = first
      i = 0
      if (!block) return stop()
      speakNext(mine)
    })
  }

  const pause = () => {
    if (state !== 'playing') return
    run++
    speechSynthesis.cancel()
    set('paused')
  }

  const stop = () => {
    run++
    speechSynthesis.cancel()
    unmark()
    block = null
    if (state !== 'stopped') set('stopped')
  }

  // A new voice or speed applies from the next sentence on.
  const update = patch => {
    Object.assign(options, patch)
    if (state === 'playing') {
      const mine = ++run
      speechSynthesis.cancel()
      // cancel() resolves the current sentence as interrupted; carry on from it.
      setTimeout(() => speakNext(mine), 0)
    }
  }

  return { play, pause, stop, update, get state() { return state }, get sentence() { return block?.sentences[i] ?? null } }
}
