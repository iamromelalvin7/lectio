import { Channel, invoke } from '@tauri-apps/api/core'

// The voices Read aloud can use. Both turn one sentence into an audio Blob.
// Kokoro: a worker turns the text into phoneme ids, and Rust makes the speech offline.
// ElevenLabs: Rust sends the text with the key from Windows Credential Manager.

// Every English Kokoro voice. The recommended ones (the better-rated) are ticked by default in
// the installer; the rest can be added from Settings. scripts/kokoro.mjs and the installer's
// voice list (src-tauri/installer/voices.nsh) are made from this list.
const voice = (id, name, recommended = false) => ({
  id,
  name,
  accent: id[0] === 'b' ? 'British' : 'American',
  gender: id[1] === 'f' ? 'Female' : 'Male',
  recommended,
})

export const KOKORO_VOICES = [
  voice('af_heart', 'Heart', true),
  voice('af_bella', 'Bella', true),
  voice('af_nicole', 'Nicole', true),
  voice('af_aoede', 'Aoede', true),
  voice('af_kore', 'Kore', true),
  voice('af_sarah', 'Sarah', true),
  voice('af_alloy', 'Alloy'),
  voice('af_jessica', 'Jessica'),
  voice('af_nova', 'Nova'),
  voice('af_river', 'River'),
  voice('af_sky', 'Sky'),
  voice('am_michael', 'Michael', true),
  voice('am_fenrir', 'Fenrir', true),
  voice('am_puck', 'Puck', true),
  voice('am_adam', 'Adam'),
  voice('am_echo', 'Echo'),
  voice('am_eric', 'Eric'),
  voice('am_liam', 'Liam'),
  voice('am_onyx', 'Onyx'),
  voice('am_santa', 'Santa'),
  voice('bf_emma', 'Emma', true),
  voice('bf_isabella', 'Isabella', true),
  voice('bf_alice', 'Alice'),
  voice('bf_lily', 'Lily'),
  voice('bm_george', 'George', true),
  voice('bm_fable', 'Fable', true),
  voice('bm_daniel', 'Daniel'),
  voice('bm_lewis', 'Lewis'),
]

export const DEFAULT_KOKORO = 'af_heart'

// The voices on this computer: id -> 'built-in' (chosen in the installer) or 'downloaded'.
let installed = null
export const installedVoices = ({ fresh = false } = {}) => {
  if (fresh) installed = null
  installed ??= invoke('kokoro_voices')
    .then(list => new Map(list.map(v => [v.id, v.source])))
    .catch(() => new Map())
  return installed
}
const changed = () => {
  installed = null
  window.dispatchEvent(new Event('lectio:voices'))
}
export const downloadVoice = async id => {
  try {
    await invoke('kokoro_download_voice', { voice: id })
  } catch (error) {
    const message = String(error?.message ?? error)
    throw new Error(/internet|download/i.test(message) ? 'Couldn’t download the voice. Check your connection and try again.' : message)
  } finally {
    changed()
  }
}
export const removeVoice = async id => {
  await invoke('kokoro_remove_voice', { voice: id })
  changed()
}
// A short sample of each voice ships with the app, so any voice can be heard before downloading.
export const voiceSample = id => `/voices/samples/${id}.wav`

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
    if (import.meta.env.DEV) window.__lectioVoiceLoaded = true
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

// Stop and Read from here drop the sentences still waiting, and end the one being made.
let generation = 0
const cancelled = () => Object.assign(new Error('cancelled'), { cancelled: true })

const kokoro = {
  id: 'kokoro',
  cancel: () => {
    generation++
    invoke('kokoro_cancel').catch(() => {})
  },
  synth: (text, voice, mine = generation) => serial(async () => {
    if (mine !== generation) throw cancelled()
    voice ||= DEFAULT_KOKORO
    await loadKokoro(null, voice)
    const { pieces } = await send({ type: 'ids', text, voice })
    if (mine !== generation) throw cancelled()
    const wav = await invoke('kokoro_speak', { pieces, voice }).catch(error => {
      throw String(error) === 'cancelled' ? cancelled() : error
    })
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
