// The Lectio library preview on the download page: real screens captured from the app.
// Sidebar, categories, flashcards, stats, settings and the light/dark switch work; books don't open.
(async () => {
  const data = await (await fetch('screens.json?v=1798189084')).json()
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

  // Sort by: a menu in Lectio's style instead of the system dropdown, and it really re-sorts.
  const SORTS = [['title', 'Title'], ['recent', 'Recently read'], ['author', 'Author'], ['progress', 'Progress']]
  const AUTHORS = {
    'Pride and Prejudice': 'Jane Austen', 'Moby-Dick': 'Herman Melville', 'Dracula': 'Bram Stoker',
    'Meditations': 'Marcus Aurelius', 'The Republic': 'Plato', 'Walden': 'Henry David Thoreau',
    'On the Origin of Species': 'Charles Darwin', 'The Voyage of the Beagle': 'Charles Darwin',
    'Frankenstein': 'Mary Shelley', 'Jane Eyre': 'Charlotte Brontë', 'Wuthering Heights': 'Emily Brontë',
    'The Art of War': 'Sun Tzu',
  }
  const RECENT = ['Pride and Prejudice', 'Moby-Dick', 'Dracula', 'Meditations']
  const CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>'
  const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>'
  let sort = 'title'

  const applySort = () => {
    const pct = b => Number(b.querySelector('.pct')?.textContent.replace('%', '') ?? 0)
    const recent = b => { const i = RECENT.indexOf(b.title); return i < 0 ? 99 : i }
    const byTitle = (a, b) => a.dataset.i - b.dataset.i
    const compare = {
      title: byTitle,
      recent: (a, b) => recent(a) - recent(b) || byTitle(a, b),
      progress: (a, b) => pct(b) - pct(a) || recent(a) - recent(b) || byTitle(a, b),
      author: (a, b) => (AUTHORS[a.title] ?? '~').localeCompare(AUTHORS[b.title] ?? '~') || byTitle(a, b),
    }[sort]
    for (const grid of document.querySelectorAll('#shelf .shelf-section:not(.recent) .grid')) {
      grid.append(...[...grid.children].sort((a, b) => compare(a.closest('.book') ?? a, b.closest('.book') ?? b)))
    }
  }

  const enhanceSort = () => {
    const select = document.getElementById('sort-select')
    if (!select) return
    document.querySelectorAll('#shelf .grid').forEach(g => [...g.children].forEach((c, i) => { c.dataset.i = i }))
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.id = 'sort-btn'
    btn.className = 'sort-btn'
    btn.setAttribute('aria-haspopup', 'listbox')
    btn.setAttribute('aria-expanded', 'false')
    btn.innerHTML = `<span class="sort-value">${SORTS.find(s => s[0] === sort)[1]}</span>${CHEVRON}`
    const pick = select.closest('.sort-pick')
    const label = pick.querySelector('span')
    label.id = 'sort-label'
    btn.setAttribute('aria-labelledby', 'sort-label sort-btn')
    // A <label> would forward clicks; the menu wants a plain wrapper.
    const wrap = document.createElement('div')
    wrap.id = pick.id
    wrap.className = pick.className
    wrap.append(label, btn)
    pick.replaceWith(wrap)
    applySort()
  }

  const menu = () => document.querySelector('.sort-menu')
  const closeSort = ({ focus = false } = {}) => {
    menu()?.remove()
    const btn = document.getElementById('sort-btn')
    btn?.setAttribute('aria-expanded', 'false')
    if (focus) btn?.focus()
  }
  const openSort = () => {
    const btn = document.getElementById('sort-btn')
    const list = document.createElement('div')
    list.className = 'sort-menu'
    list.setAttribute('role', 'listbox')
    list.setAttribute('aria-labelledby', 'sort-label')
    for (const [value, text] of SORTS) {
      const opt = document.createElement('button')
      opt.type = 'button'
      opt.className = 'sort-opt'
      opt.setAttribute('role', 'option')
      opt.setAttribute('aria-selected', String(value === sort))
      opt.dataset.sort = value
      opt.tabIndex = -1
      opt.innerHTML = `<span>${text}</span>${CHECK}`
      list.append(opt)
    }
    list.style.left = `${btn.offsetLeft}px`
    btn.parentElement.append(list)
    btn.setAttribute('aria-expanded', 'true')
    list.querySelector('[aria-selected="true"]').focus()
  }
  const chooseSort = value => {
    sort = value
    document.querySelector('#sort-btn .sort-value').textContent = SORTS.find(s => s[0] === value)[1]
    closeSort({ focus: true })
    applySort()
  }

  document.addEventListener('keydown', e => {
    if (e.target.id === 'sort-btn' && ['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); return openSort() }
    const list = menu()
    if (!list || !list.contains(e.target)) return
    const opts = [...list.querySelectorAll('.sort-opt')]
    const i = opts.indexOf(e.target)
    if (e.key === 'ArrowDown') { e.preventDefault(); opts[(i + 1) % opts.length].focus() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); opts[(i - 1 + opts.length) % opts.length].focus() }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); opts[e.key === 'Home' ? 0 : opts.length - 1].focus() }
    else if (e.key === 'Escape') { e.preventDefault(); closeSort({ focus: true }) }
    else if (e.key === 'Tab') closeSort()
  })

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
    enhanceSort()
  }

  const keyFor = el => {
    if (el.dataset.all !== undefined) return 'all'
    const cat = el.dataset.cat
    return el.dataset.sub ? `cat:${cat}|sub:${el.dataset.sub}` : `cat:${cat}`
  }

  document.addEventListener('click', e => {
    const t = e.target
    const opt = t.closest('.sort-opt')
    if (opt) return chooseSort(opt.dataset.sort)
    if (t.closest('#sort-btn')) return menu() ? closeSort() : openSort()
    if (menu()) closeSort()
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
