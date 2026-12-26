// Read aloud. The text is split into sentences that keep their place in the page, so the
// sentence being read is always marked and the page turns to follow it, in every format.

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
  for (const { block, nodes, text } of groups) {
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
    // A line break in a book's source is only a space on the page (many ebooks wrap every
    // paragraph at ~70 characters), but the segmenter ends a sentence at each one. Same length,
    // so the offsets still match. Preformatted text keeps its lines.
    const flowing = block?.closest?.('pre') ? text : text.replace(/[\r\n\u2028\u2029]/g, ' ')
    for (const { segment, index } of joinAbbreviations(segmenter.segment(flowing))) {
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

// The segmenter ends a sentence after "Mr." and every other abbreviation, so "My dear Mr. Bennet"
// would be marked and spoken as two. A piece that ends in a title written before a name, or in
// a single initial ("J. R. R."), runs on into the next one.
const TITLE_END = /(?:^|[\s(\[“‘"'])(?:Mr|Mrs|Ms|Messrs|Mme|Mlle|Dr|Prof|Rev|Fr|St|Mt|Capt|Col|Gen|Lt|Sgt|Maj|Adm|Hon|Gov|Sen|[A-Z])\.$/u
export const joinAbbreviations = segments => {
  const out = []
  for (const { segment, index } of segments) {
    const last = out.at(-1)
    if (last && TITLE_END.test(last.segment.trimEnd())) last.segment += segment
    else out.push({ segment, index })
  }
  return out
}

// The sentences of plain text, cut the same way as sentencesIn, so audio made ahead from a
// page's text is found again when that page is read.
export const sentenceTexts = (text, lang = 'en') => {
  const out = []
  const flowing = text.replace(/[\r\n\u2028\u2029]/g, ' ')
  for (const { segment } of joinAbbreviations(new Intl.Segmenter(lang, { granularity: 'sentence' }).segment(flowing))) {
    const words = segment.replace(/\s+/g, ' ').trim()
    if (/[\p{L}\p{N}]/u.test(words)) out.push(words)
  }
  return out
}

const keyOf = text => text.replace(/\s+/g, '').toLowerCase()
const AHEAD = 4

const MARK = 'lectio-tts'

// One <audio> element plays every sentence; it sits in the page so tests can see it.
// The sentences from the one that holds the start of `range` on: "Read from here".
export const sentencesFrom = (sentences, range) => sentences.filter(s => {
  try {
    return range.comparePoint(s.range.endContainer, s.range.endOffset) >= 0
  } catch {
    return true
  }
})

// A sentence cut at its commas, semicolons, colons and dashes, into parts of at least
// MIN_WORDS words, so the first part can be made (and heard) quickly. Short sentences stay whole.
const MIN_WORDS = 4
export const clauses = text => {
  if (text.length < 60) return [text]
  const words = part => part.split(/\s+/).filter(Boolean).length
  const parts = []
  for (const piece of text.split(/(?<=[,;:\u2013\u2014])\s+/)) {
    if (parts.length && words(parts.at(-1)) < MIN_WORDS) parts[parts.length - 1] += ` ${piece}`
    else parts.push(piece)
  }
  // A short last part joins the one before it.
  if (parts.length > 1 && words(parts.at(-1)) < MIN_WORDS) parts.splice(-2, 2, `${parts.at(-2)} ${parts.at(-1)}`)
  // A long first part with no commas: cut before a joining word (and, which, because…, or a
  // preposition) near the eighth word, so the voice still starts quickly. Never mid-phrase.
  const first = parts[0].split(' ')
  if (first.length > FIRST_MAX) {
    const near = set => {
      let best = -1
      for (let k = MIN_WORDS; k <= Math.min(first.length - MIN_WORDS, FIRST_MAX); k++) {
        if (set.has(first[k].toLowerCase()) && (best < 0 || Math.abs(k - 8) < Math.abs(best - 8))) best = k
      }
      return best
    }
    // A conjunction first; failing that, a preposition, which also starts a phrase.
    let best = near(JOINERS) > 0 ? near(JOINERS) : near(PREPOSITIONS)
    // Text with no break at all (title pages, lists of names) is cut after the tenth word.
    if (best < 0 && first.length > LIST_MAX) best = 10
    if (best > 0) parts.splice(0, 1, first.slice(0, best).join(' '), first.slice(best).join(' '))
  }
  return parts
}
const FIRST_MAX = 12
const LIST_MAX = 16
const JOINERS = new Set(['and', 'but', 'or', 'nor', 'so', 'yet', 'because', 'although', 'though', 'while', 'when', 'whenever',
  'where', 'which', 'who', 'whom', 'whose', 'that', 'if', 'unless', 'as', 'since', 'until', 'before', 'after', 'with',
  'without', 'for', 'from', 'into', 'through', 'during', 'between', 'about', 'against', 'than'])
const PREPOSITIONS = new Set(['of', 'in', 'on', 'at', 'by', 'to', 'over', 'under', 'across', 'within', 'along', 'around',
  'behind', 'beyond', 'toward', 'towards', 'upon', 'onto', 'among', 'beside', 'near'])

const player = (id = 'tts-audio') => {
  let audio = document.getElementById(id)
  if (!audio) {
    audio = document.createElement('audio')
    audio.id = id
    audio.hidden = true
    audio.preservesPitch = true
    document.body.append(audio)
  }
  return audio
}

// The marked text can be replaced under us: a PDF redraws its text layer on zoom, an ebook
// reloads a chapter. A range into replaced text shrinks to nothing (or to other text), so a
// sentence is only marked while its range still holds its own words; otherwise it's found again.
const live = sentence => {
  const node = sentence?.range?.startContainer
  const win = node?.ownerDocument?.defaultView
  if (!node?.isConnected || !win || (win.frameElement && !win.frameElement.isConnected)) return false
  return keyOf(sentence.range.toString()) === keyOf(sentence.text)
}

// Where sentence `at` of `old` is in `fresh` (the same text, read again): the same sentence,
// with the one after it matching too when the text repeats.
const refind = (old, at, fresh) => {
  const key = keyOf(old[at].text)
  const after = old[at + 1] && keyOf(old[at + 1].text)
  let first = -1
  for (let j = 0; j < fresh.length; j++) {
    if (keyOf(fresh[j].text) !== key) continue
    if (first < 0) first = j
    if (!after || (fresh[j + 1] && keyOf(fresh[j + 1].text) === after)) return j
  }
  return first
}

// source: { start(), next(current), reveal(range, index), peek?(current) -> texts,
//           reload?(current) -> block (the same page or chapter, read again),
//           watch?(onRedraw(index)) -> unwatch, follow?(range, index, share) } from the book.
// options: { engine: { synth(text, voice) -> Promise<Blob> }, voice, rate, volume, audioId,
//            onState(state), onWaiting(bool), onError(message) }
// state is 'playing' | 'paused' | 'stopped'.
export const createSpeaker = (source, options) => {
  let block = null
  let i = 0
  let state = 'stopped'
  let run = 0
  let cache = new Map() // sentence text -> Promise<object URL>
  let peeked = null // the block whose following block was looked at already
  let ended = null // resolves the sentence that is playing
  let stale = false // the voice changed while paused: make the sentence again on resume
  let unwatch = null
  let followed = null // the sentence whose page was already turned mid-way
  let quick = false // the next sentence is the first one you wait for: speak it in parts
  let spoken = { before: 0, length: 1, total: 1 } // where the playing part is in its sentence
  const audio = player(options.audioId)

  const set = next => {
    state = next
    options.onState?.(state)
  }

  const unmark = () => block?.win?.CSS?.highlights?.delete(MARK)

  const mark = range => {
    const registry = block.win?.CSS?.highlights
    if (registry && block.win.Highlight) registry.set(MARK, new block.win.Highlight(range))
  }

  // Makes sure the sentence being read is marked, reading the page again if it was redrawn.
  let reloading = null
  const ensureMarked = async () => {
    if (!block || state === 'stopped') return
    const current = block
    if (!live(current.sentences[i]) && source.reload) {
      reloading ??= (async () => {
        const fresh = await source.reload(current).catch(() => null)
        if (block !== current || !fresh?.sentences?.length) return
        const j = current.sentences[i] ? refind(current.sentences, i, fresh.sentences) : -1
        if (j < 0) return
        unmark()
        Object.assign(current, { win: fresh.win, sentences: fresh.sentences })
        i = j
      })().finally(() => { reloading = null })
      await reloading
    }
    if (block === current && current.sentences[i]) mark(current.sentences[i].range)
  }

  // A long sentence that runs onto the next page: turn the page as the voice gets there.
  const onProgress = () => {
    const sentence = block?.sentences[i]
    if (!sentence || !source.follow || followed === sentence || !audio.duration) return
    const share = (spoken.before + spoken.length * (audio.currentTime / audio.duration)) / spoken.total
    const turned = source.follow(sentence.range, block.index, share)
    if (turned) followed = sentence
  }
  audio.ontimeupdate = () => state === 'playing' && onProgress()

  const drop = key => {
    cache.get(key)?.then(url => URL.revokeObjectURL(url), () => {})
    cache.delete(key)
  }

  const forget = () => {
    if (cache.size) options.engine.cancel?.()
    for (const key of [...cache.keys()]) drop(key)
    peeked = null
  }

  // Audio for a sentence, made once (in order, ahead of time) and dropped after it's played.
  const audioOf = text => {
    const key = keyOf(text)
    if (!cache.has(key)) {
      const made = options.engine.synth(text, options.voice).then(blob => URL.createObjectURL(blob))
      made.catch(() => {})
      cache.set(key, made)
    }
    return cache.get(key)
  }

  const audioFor = j => (block && j < block.sentences.length ? audioOf(block.sentences[j].text) : null)

  // Near the end of a page, start on the next page's first sentences so there's no pause.
  const lookAhead = async () => {
    const current = block
    if (!current || peeked === current || !source.peek || block.sentences.length - i > AHEAD) return
    peeked = current
    const texts = await source.peek(current).catch(() => [])
    if (block === current) for (const text of texts.slice(0, 2)) audioOf(text)
  }

  const finish = result => {
    const done = ended
    ended = null
    done?.(result)
  }

  const playUrl = url => new Promise(resolve => {
    ended = resolve
    audio.onended = () => finish(true)
    audio.onerror = () => finish(true)
    audio.src = url
    audio.playbackRate = options.rate ?? 1
    audio.volume = options.volume ?? 1
    // Paused while the audio was being made: it waits until Resume.
    if (state === 'playing') audio.play().catch(() => {})
  })

  const speakNext = async mine => {
    reading: while (mine === run) {
      if (!block || i >= block.sentences.length) {
        unmark()
        block = await source.next(block)
        i = 0
        if (mine !== run) return
        if (!block) return stop()
        continue
      }
      await ensureMarked()
      if (mine !== run) return
      if (!block?.sentences[i]) continue
      const sentence = block.sentences[i]
      mark(sentence.range)
      await source.reveal?.(sentence.range, block.index)
      if (mine !== run) return
      // Turning the page can redraw it: keep the mark on the sentence.
      if (!live(sentence)) await ensureMarked()
      if (mine !== run) return
      // The first sentence you wait for is made in parts, so the voice starts after the first
      // part; the rest are made while it plays. Later sentences are made whole, ahead of time.
      const parts = quick && !cache.has(keyOf(sentence.text)) ? clauses(sentence.text) : [sentence.text]
      quick = false
      const made = parts.map(part => audioOf(part))
      for (let k = 1; k <= AHEAD; k++) audioFor(i + k)
      lookAhead()
      let finished = true
      let before = 0
      for (const [p, part] of parts.entries()) {
        // Say "getting the voice ready" only if it takes a moment.
        const slow = setTimeout(() => mine === run && options.onWaiting?.(true), 250)
        let url
        try {
          url = await made[p]
        } catch (error) {
          clearTimeout(slow)
          if (mine !== run) return
          // Ended by someone else (the AI panel's voice, say) while we still need it: make it again.
          if (error?.cancelled) {
            for (const part of parts) drop(keyOf(part))
            continue reading
          }
          options.onWaiting?.(false)
          options.onError?.(String(error?.message ?? error))
          return stop()
        }
        clearTimeout(slow)
        if (mine !== run) return
        options.onWaiting?.(false)
        spoken = { before, length: part.length, total: sentence.text.length }
        finished = await playUrl(url)
        if (mine !== run || !finished) return
        drop(keyOf(part))
        before += part.length + 1
      }
      // The list may have been read again while this played: move on from where it is now.
      const at = block?.sentences[i] === sentence ? i : block?.sentences.indexOf(sentence) ?? -1
      if (at >= 0) i = at
      i++
    }
  }

  const play = () => {
    if (state === 'paused') {
      set('playing')
      if (stale || !ended) {
        quick = stale
        stale = false
        speakNext(++run)
      } else {
        audio.play().catch(() => {})
      }
      return
    }
    if (state === 'playing') return
    set('playing')
    begin(() => (source.startAsync ? source.startAsync() : source.start()))
  }

  const begin = getBlock => {
    unwatch ??= source.watch?.(index => {
      if (block && index === block.index) ensureMarked()
    }) ?? null
    const mine = ++run
    quick = true
    Promise.resolve(getBlock()).then(first => {
      if (mine !== run) return
      block = first
      i = 0
      if (!block) return stop()
      speakNext(mine)
    }, () => mine === run && stop())
  }

  // Read from somewhere else (getBlock() -> block), at once, even mid-sentence.
  const jump = getBlock => {
    if (state !== 'stopped') {
      run++
      audio.pause()
      finish(false)
      unmark()
      forget()
      stale = false
      followed = null
      options.onWaiting?.(false)
    }
    set('playing')
    begin(getBlock)
  }

  // Real pause: the sentence carries on from the same word on Resume.
  const pause = () => {
    if (state !== 'playing') return
    audio.pause()
    set('paused')
  }

  const stop = () => {
    run++
    audio.pause()
    finish(false)
    audio.removeAttribute('src')
    unwatch?.()
    unwatch = null
    followed = null
    unmark()
    forget()
    block = null
    options.onWaiting?.(false)
    if (state !== 'stopped') set('stopped')
  }

  // Speed and volume change at once; a new voice (or engine) starts the sentence again.
  const update = patch => {
    const revoice = ('voice' in patch && patch.voice !== options.voice) || ('engine' in patch && patch.engine !== options.engine)
    Object.assign(options, patch)
    audio.playbackRate = options.rate ?? 1
    audio.volume = options.volume ?? 1
    if (!revoice) return
    forget()
    if (state === 'playing') {
      run++
      audio.pause()
      finish(false)
      quick = true
      speakNext(run)
    } else if (state === 'paused') {
      stale = true
    }
  }

  return { play, pause, stop, update, jump, get state() { return state }, get sentence() { return block?.sentences[i] ?? null } }
}
