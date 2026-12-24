import '@fontsource-variable/newsreader/opsz.css'
import '@fontsource-variable/newsreader/opsz-italic.css'
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import { applyAppearance, toggleAppearance } from './appearance.js'
import { initTitlebar } from './titlebar.js'
import { initUpdates } from './updates.js'
import { initLibrary, refresh, render, showSettings } from './library.js'
import { closeBook, initReader, openBook } from './reader.js'
import { pauseIndexing } from './indexer.js'

const libraryView = document.getElementById('library')
const readerView = document.getElementById('reader')
const shelf = document.getElementById('shelf')
let shelfScroll = 0

const open = (book, jump) => {
  if (!book) return
  shelfScroll = shelf.scrollTop
  libraryView.hidden = true
  readerView.hidden = false
  pauseIndexing(true)
  openBook(book, jump)
}

const close = async () => {
  await closeBook()
  pauseIndexing(false)
  readerView.hidden = true
  libraryView.hidden = false
  render()
  shelf.scrollTop = shelfScroll
  shelf.focus({ preventScroll: true })
  refresh().catch(console.error)
}

applyAppearance()
initTitlebar()
initUpdates()
document.getElementById('appearance-toggle').addEventListener('click', toggleAppearance)

initReader(close, async () => {
  await close()
  showSettings()
})
initLibrary(open).catch(error => {
  console.error(error)
  document.getElementById('shelf-body').textContent = `Could not read the library: ${error}`
})

// Books dropped into the folder show up as soon as you come back to the window.
window.addEventListener('focus', () => {
  if (!libraryView.hidden) refresh().catch(console.error)
})

if (import.meta.env.PROD) {
  document.addEventListener('contextmenu', e => {
    if (!e.target.closest('input, textarea')) e.preventDefault()
  })
}
