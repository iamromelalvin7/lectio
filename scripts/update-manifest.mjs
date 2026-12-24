// Writes latest.json, the file installed copies of Lectio read to find a new version. Upload it to
// the GitHub release together with the installer. Run after `npx tauri build` with
// TAURI_SIGNING_PRIVATE_KEY set, which also writes the installer's .sig file.
//   node scripts/update-manifest.mjs "What's new in this version"
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const conf = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'))
const { version, productName } = conf
const installer = `${productName}_${version}_x64-setup.exe`
const folder = new URL('../src-tauri/target/release/bundle/nsis/', import.meta.url)
const signature = readFileSync(new URL(`${installer}.sig`, folder), 'utf8').trim()

const manifest = {
  version,
  notes: process.argv[2] ?? `Lectio ${version}`,
  pub_date: new Date().toISOString(),
  platforms: {
    'windows-x86_64': {
      signature,
      url: `https://github.com/iamromelalvin7/lectio/releases/download/v${version}/${installer}`,
    },
  },
}
const out = new URL('latest.json', folder)
writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n')
console.log(`Wrote ${fileURLToPath(out)}`)
