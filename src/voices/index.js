import { Channel, invoke } from '@tauri-apps/api/core'

// The voices Read aloud can use. Both turn one sentence into an audio Blob.
// Kokoro: a worker turns the text into phoneme ids, and Rust makes the speech offline.
// ElevenLabs: Rust sends the text with the key from Windows Credential Manager.

// Kokoro's better-rated English voices (the rest sound rough).
export const KOKORO_VOICES = [
  ['af_heart', 'Heart', 'American'],
  ['af_bella', 'Bella', 'American'],
  ['af_nicole', 'Nicole', 'American, soft'],
  ['af_aoede', 'Aoede', 'American'],
  ['af_kore', 'Kore', 'American'],
  ['af_sarah', 'Sarah', 'American'],
  ['am_michael', 'Michael', 'American'],
  ['am_fenrir', 'Fenrir', 'American'],
  ['am_puck', 'Puck', 'American'],
  ['bf_emma', 'Emma', 'British'],
  ['bf_isabella', 'Isabella', 'British'],
  ['bm_george', 'George', 'British'],
  ['bm_fable', 'Fable', 'British'],
].map(([id, name, note]) => ({ id, name, note }))

export const DEFAULT_KOKORO = 'af_heart'

// ---- Kokoro ----

let worker = null
let nextId = 0
const waiting = new Map()
let loaded = null
let status = null
const progressListeners = new Set()

const send = message => new Promise((resolve, reject) => {
  worker ??= createWorker()
  const id = ++nextId
  waiting.set(id, { resolve, reject })
  worker.postMessage({ ...message, id })
})

const createWorker = () => {
  const w = new Worker(new URL('./kokoro-worker.js', import.meta.url), { type: 'module' })
  w.onmessage = ({ data }) => {
    const job = waiting.get(data.id)
    if (!job) return
    waiting.delete(data.id)
    if (data.type === 'error') job.reject(new Error(data.message))
    else job.resolve(data)
  }
  w.onerror = e => {
    for (const job of waiting.values()) job.reject(new Error(e.message || 'The Kokoro voice stopped working.'))
    waiting.clear()
    worker = null
    loaded = null
  }
  return w
}

// 'built-in' (came with the installer), 'downloaded', or 'missing'.
export const kokoroStatus = async () => {
  if (status && status !== 'missing') return status
  return (status = await invoke('kokoro_status').catch(() => 'missing'))
}

// Downloads the model the first time (onProgress gets 0–1), then loads it.
export const loadKokoro = (onProgress, voice = DEFAULT_KOKORO) => {
  if (onProgress) progressListeners.add(onProgress)
  loaded ??= (async () => {
    const progress = new Channel()
    progress.onmessage = ({ loaded, total }) => {
      if (total) for (const listen of progressListeners) listen(loaded / total)
    }
    await Promise.all([invoke('kokoro_prepare', { voice, onProgress: progress }), send({ type: 'load' })])
    status = null
  })().catch(error => {
    loaded = null
    const message = String(error?.message ?? error)
    throw new Error(/fetch|network|Failed to|internet/i.test(message)
      ? 'Couldn’t download the Kokoro voice. Check your internet connection for this one-time download (about 90 MB).'
      : message)
  })
  return loaded.finally(() => onProgress && progressListeners.delete(onProgress))
}

export const kokoroReady = () => loaded

// Requests run one at a time, in order, so the next sentence is ready when this one ends.
let queue = Promise.resolve()
const serial = task => {
  const run = queue.then(task, task)
  queue = run.catch(() => {})
  return run
}

const kokoro = {
  id: 'kokoro',
  synth: (text, voice) => serial(async () => {
    voice ||= DEFAULT_KOKORO
    await loadKokoro(null, voice)
    const { pieces } = await send({ type: 'ids', text, voice })
    const wav = await invoke('kokoro_speak', { pieces, voice })
    return new Blob([wav], { type: 'audio/wav' })
  }),
}

// ---- ElevenLabs ----

let elevenList = null
export const elevenVoices = ({ fresh = false } = {}) => {
  if (fresh) elevenList = null
  elevenList ??= invoke('eleven_voices').catch(error => {
    elevenList = null
    throw error
  })
  return elevenList
}

const eleven = {
  id: 'eleven',
  // Two requests at a time keep the next sentence ready without hitting the rate limit.
  synth: (text, voice) => elevenSlot(async () => {
    const bytes = await invoke('eleven_speak', { text, voice })
    return new Blob([bytes], { type: 'audio/mpeg' })
  }),
}

let busy = 0
const line = []
const elevenSlot = task => new Promise((resolve, reject) => {
  const go = () => {
    busy++
    task().then(resolve, error => reject(new Error(String(error?.message ?? error)))).finally(() => {
      busy--
      line.shift()?.()
    })
  }
  if (busy < 2) go()
  else line.push(go)
})

export const engines = { kokoro, eleven }
