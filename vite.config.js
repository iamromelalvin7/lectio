import { defineConfig } from 'vite'
import { cpSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const pdfjsAssets = ['cmaps', 'standard_fonts', 'wasm', 'iccs']

// pdf.js loads its decoders and font data at runtime; ship them with the app.
const copyPdfjsAssets = () => ({
  name: 'copy-pdfjs-assets',
  buildStart() {
    for (const dir of pdfjsAssets) {
      cpSync(
        fileURLToPath(new URL(`node_modules/pdfjs-dist/${dir}`, import.meta.url)),
        fileURLToPath(new URL(`public/pdfjs/${dir}`, import.meta.url)),
        { recursive: true },
      )
    }
  },
})

export default defineConfig({
  plugins: [copyPdfjsAssets()],
  worker: { format: 'es' },
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  // foliate-js loads its format parsers with relative dynamic imports.
  optimizeDeps: { exclude: ['foliate-js'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
})
