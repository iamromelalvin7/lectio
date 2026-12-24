// The installer ships the Kokoro voice model and Lectio's voices, so read aloud works offline
// from the first launch. This puts them in src-tauri/kokoro/: copied from this computer's own
// downloaded copy when there is one, otherwise from Hugging Face (about 100 MB, once).
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const REPO = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main'
const MODEL = 'model_quantized.onnx'
const root = fileURLToPath(new URL('../src-tauri/kokoro/', import.meta.url))
const local = join(process.env.APPDATA ?? '', 'app.lectio.reader', 'kokoro')

// The voice list lives in one place: the menu in src/voices/index.js.
const menu = readFileSync(new URL('../src/voices/index.js', import.meta.url), 'utf8')
const block = menu.slice(menu.indexOf('KOKORO_VOICES'), menu.indexOf('].map'))
const voices = [...block.matchAll(/\['([a-z_]+)'/g)].map(m => m[1])
if (!voices.length) throw new Error('Found no Kokoro voices in src/voices/index.js')

const files = [[`onnx/${MODEL}`, MODEL], ...voices.map(v => [`voices/${v}.bin`, `voices/${v}.bin`])]
mkdirSync(join(root, 'voices'), { recursive: true })

let fetched = 0
for (const [remote, name] of files) {
  const to = join(root, name)
  if (existsSync(to)) continue
  if (existsSync(join(local, name))) {
    copyFileSync(join(local, name), to)
    continue
  }
  const response = await fetch(`${REPO}/${remote}`)
  if (!response.ok) throw new Error(`Couldn't download ${remote} (${response.status})`)
  const part = `${to}.part`
  await pipeline(Readable.fromWeb(response.body), createWriteStream(part))
  renameSync(part, to)
  fetched++
}
rmSync(join(root, 'voices', '.part'), { force: true })
console.log(`Kokoro model and ${voices.length} voices ready for the installer${fetched ? ` (downloaded ${fetched})` : ''}.`)
