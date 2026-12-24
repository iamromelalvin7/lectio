// ONNX Runtime's Windows build (used for the offline Kokoro voice) links DirectML.dll, so the
// installer ships it next to lectio.exe. This puts a copy in src-tauri/dll/: from ort's download
// cache when it's there, otherwise from Microsoft's official NuGet package.
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'

const VERSION = '1.15.4'
const target = new URL('../src-tauri/dll/DirectML.dll', import.meta.url)
const done = () => console.log(`DirectML ${VERSION} ready for the installer.`)

if (process.platform !== 'win32' || existsSync(target)) process.exit(0)
mkdirSync(new URL('../src-tauri/dll/', import.meta.url), { recursive: true })

const cache = join(process.env.LOCALAPPDATA ?? '', 'ort.pyke.io', 'dfbin', 'x86_64-pc-windows-msvc')
if (existsSync(cache)) {
  for (const dir of readdirSync(cache)) {
    const dll = join(cache, dir, 'DirectML.dll')
    if (existsSync(dll)) {
      copyFileSync(dll, target)
      done()
      process.exit(0)
    }
  }
}

const url = `https://api.nuget.org/v3-flatcontainer/microsoft.ai.directml/${VERSION}/microsoft.ai.directml.${VERSION}.nupkg`
const response = await fetch(url)
if (!response.ok) throw new Error(`Couldn't download DirectML (${response.status}) from ${url}`)
const work = join(tmpdir(), `lectio-directml-${process.pid}`)
mkdirSync(work, { recursive: true })
const zip = join(work, 'directml.zip')
writeFileSync(zip, Buffer.from(await response.arrayBuffer()))
// Windows' own tar (bsdtar) reads zip files; a Git Bash tar on PATH would not.
const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
execFileSync(tar, ['-xf', zip, '-C', work, 'bin/x64-win/DirectML.dll'])
copyFileSync(join(work, 'bin', 'x64-win', 'DirectML.dll'), target)
rmSync(work, { recursive: true, force: true })
done()
