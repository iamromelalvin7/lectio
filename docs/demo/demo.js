// The Lectio library preview on the download page: real screens captured from the app.
// Sidebar, categories, flashcards, stats, settings and the light/dark switch work; books don't open.
(async () => {
  const data = await (await fetch('screens.json')).json()
  const root = document.documentElement
  const expanded = new Set(['Fiction'])
  let current = 'all'
  let card = 0
  let theme = 0

  const applyTheme = i => {
    const t = data.themes[i]
    root.dataset.theme = t.id
    root.setAttribute('style', t.style)
    root.style.colorScheme = t.id === 'night' ? 'dark' : 'light'
  }

  let toastTimer
  const toast = text => {
    const el = document.getElementById('toast')
    el.textContent = text
    el.hidden = false
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => { el.hidden = true }, 2600)
  }

  // Categories open and close like in the app; the captured screens have every category open.
  const syncNav = () => {
    for (const chevron of document.querySelectorAll('#genre-nav .chevron')) {
      const open = expanded.has(chevron.dataset.toggle)
      chevron.setAttribute('aria-expanded', String(open))
      chevron.setAttribute('aria-label', `${open ? 'Collapse' : 'Expand'} ${chevron.dataset.toggle}`)
      const subs = chevron.closest('.nav-group')?.querySelector('.nav-subs')
      if (subs) subs.hidden = !open
    }
  }

  const show = key => {
    if (!data.screens[key]) return
    current = key
    const lib = document.getElementById('library')
    const scroll = document.querySelector('#genre-nav')?.scrollTop ?? 0
    lib.outerHTML = data.screens[key]
    syncNav()
    const nav = document.getElementById('genre-nav')
    if (nav) nav.scrollTop = scroll
    const search = document.getElementById('search')
    if (search) { search.readOnly = false; search.value = '' }
  }

  const keyFor = el => {
    if (el.dataset.all !== undefined) return 'all'
    const cat = el.dataset.cat
    return el.dataset.sub ? `cat:${cat}|sub:${el.dataset.sub}` : `cat:${cat}`
  }

  document.addEventListener('click', e => {
    const t = e.target
    const chevron = t.closest('#genre-nav .chevron')
    if (chevron) {
      const name = chevron.dataset.toggle
      expanded.has(name) ? expanded.delete(name) : expanded.add(name)
      return syncNav()
    }
    const link = t.closest('#genre-nav .genre-link')
    if (link) { if (link.dataset.cat) expanded.add(link.dataset.cat); return show(keyFor(link)) }
    const goto = t.closest('[data-goto]')
    if (goto) {
      const g = JSON.parse(goto.dataset.goto)
      if (g.category) expanded.add(g.category)
      return show(g.subcategory ? `cat:${g.category}|sub:${g.subcategory}` : g.category ? `cat:${g.category}` : 'all')
    }
    if (t.closest('#open-cards')) { card = 0; return show('cards:0') }
    if (t.closest('#open-stats')) return show('stats')
    if (t.closest('#open-settings')) return show('settings')
    if (t.closest('[data-reveal], [data-grade]')) {
      card = Math.min(card + 1, Object.keys(data.screens).filter(k => k.startsWith('cards:')).length - 1)
      return show(`cards:${card}`)
    }
    if (t.closest('#appearance-toggle')) { theme = 1 - theme; return applyTheme(theme) }
    if (t.closest('#side-toggle')) {
      const collapsed = root.dataset.side === 'collapsed'
      if (collapsed) delete root.dataset.side
      else root.dataset.side = 'collapsed'
      return
    }
    const swatch = t.closest('[data-set-theme]')
    if (swatch) {
      const i = data.themes.findIndex(x => x.id === swatch.dataset.setTheme)
      if (i >= 0) { theme = i; return applyTheme(i) }
      return toast('That theme is in the app. Download Lectio to try it.')
    }
    if (t.closest('.book, .more-btn, [data-series]')) { e.preventDefault(); return toast('Download Lectio to open your own books.') }
    if (t.closest('#add-books')) return toast('Download Lectio to add your own books.')
    if (t.closest('#shelf button, #shelf a, #shelf input[type=checkbox]')) { e.preventDefault(); return toast('That works in the app. Download Lectio to try it.') }
  })

  // Search filters the books on All books, by title.
  document.addEventListener('input', e => {
    if (e.target.id !== 'search') return
    const q = e.target.value.trim().toLowerCase()
    if (current !== 'all') { show('all'); const s = document.getElementById('search'); s.value = e.target.value; s.focus() }
    for (const book of document.querySelectorAll('#shelf .book')) book.hidden = q && !book.title.toLowerCase().includes(q)
    for (const sec of document.querySelectorAll('#shelf section')) sec.hidden = q && !sec.querySelector('.book:not([hidden])')
  })
  document.addEventListener('change', e => { if (e.target.closest('#shelf')) toast('That works in the app. Download Lectio to try it.') })
  document.addEventListener('submit', e => e.preventDefault())

  applyTheme(0)
  show('all')
})()
