// Turns text into Kokoro's phoneme ids, off the main thread. The speech itself is made in Rust
// (ONNX Runtime on the CPU), which is many times faster than running the model in the webview.
// This reuses kokoro-js's own text clean-up and espeak phonemizer, so it reads the same way.
import { KokoroTTS } from 'kokoro-js'
import { AutoTokenizer, env } from '@huggingface/transformers'

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX'

// The tokenizer ships with the app (public/models/), so nothing is fetched from the internet.
env.allowLocalModels = true
env.allowRemoteModels = false
env.localModelPath = '/models/'
env.useBrowserCache = false

// kokoro-js normally runs the model here; stop just before, and hand back the ids.
class Phonemes extends KokoroTTS {
  async generate_from_ids(ids) {
    return Array.from(ids.data, Number)
  }
}

let ready = null
const load = () => {
  ready ??= AutoTokenizer.from_pretrained(MODEL).then(tokenizer => new Phonemes(null, tokenizer))
  ready.catch(() => { ready = null })
  return ready
}

// Kokoro reads at most ~500 phonemes at a time, so long sentences are read in pieces.
const LIMIT = 280
const split = text => {
  const out = []
  let rest = text.trim()
  while (rest.length > LIMIT) {
    const window = rest.slice(0, LIMIT)
    const cut = Math.max(window.lastIndexOf(', '), window.lastIndexOf('; '), window.lastIndexOf(': '), window.lastIndexOf(' — '))
    const at = cut > LIMIT / 3 ? cut + 1 : window.lastIndexOf(' ') > 0 ? window.lastIndexOf(' ') : LIMIT
    out.push(rest.slice(0, at).trim())
    rest = rest.slice(at).trim()
  }
  if (rest) out.push(rest)
  return out
}

self.onmessage = async ({ data }) => {
  const { id, type } = data
  try {
    const tts = await load()
    if (type === 'load') return postMessage({ id, type: 'ready' })
    const pieces = []
    for (const piece of split(data.text)) pieces.push(await tts.generate(piece, { voice: data.voice }))
    postMessage({ id, type: 'ids', pieces })
  } catch (error) {
    postMessage({ id, type: 'error', message: String(error?.message ?? error) })
  }
}
