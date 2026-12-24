// The installer ships the Kokoro voice model and lets you choose voices, so read aloud works
// offline from the first launch. This puts the model and every voice in src-tauri/kokoro/
// (copied from this computer's own downloaded copy when there is one, otherwise from Hugging
// Face, about 106 MB once), and writes the installer's voice list, src-tauri/installer/voices.nsh.
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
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
const block = menu.slice(menu.indexOf('export const KOKORO_VOICES'), menu.indexOf('\n]\n', menu.indexOf('export const KOKORO_VOICES')))
const catalog = [...block.matchAll(/voice\('([a-z_]+)', '([^']+)'(, true)?\)/g)].map(([, id, name, rec]) => ({ id, name, recommended: Boolean(rec) }))
const voices = catalog.map(v => v.id)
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

// The installer page: four columns (American female and male, British female and male).
const columns = [['af', 'American, female'], ['am', 'American, male'], ['bf', 'British, female'], ['bm', 'British, male']]
const lines = [
  '; Made by scripts/kokoro.mjs from src/voices/index.js. Do not edit by hand.',
  `!define LECTIO_VOICE_COUNT ${catalog.length}`,
  '!macro LECTIO_COLUMNS _m',
  ...columns.map(([, label], c) => `  !insertmacro \${_m} ${c} "${label}"`),
  '!macroend',
  '; Each voice: id, name, column, row, ticked by default',
  '!macro LECTIO_VOICES _m',
]
for (const [c, [prefix]] of columns.entries()) {
  catalog.filter(v => v.id.startsWith(`${prefix}_`)).forEach((v, row) => {
    lines.push(`  !insertmacro \${_m} ${v.id} "${v.name}" ${c} ${row} ${v.recommended ? 1 : 0}`)
  })
}
lines.push('!macroend', '')
const nsh = fileURLToPath(new URL('../src-tauri/installer/voices.nsh', import.meta.url))
mkdirSync(join(nsh, '..'), { recursive: true })
writeFileSync(nsh, lines.join('\r\n'))
console.log(`Kokoro model and ${voices.length} voices ready for the installer${fetched ? ` (downloaded ${fetched})` : ''}.`)
