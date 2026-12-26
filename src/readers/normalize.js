// Converted ebooks (MOBI, PDF or Word turned into EPUB) often set sizes paragraph by paragraph,
// usually on a <span> or <font> inside the paragraph, so body text comes out a mix of small and
// big. This finds the size most of a chapter's text is set in and brings every paragraph near
// it to the reader's own text size and line spacing. Headings, drop caps and superscripts keep
// their size.

const SKIP = new Set(['SCRIPT', 'STYLE', 'SUP', 'SUB', 'RT', 'RP', 'svg', 'math'])
const LOW = 0.55 // a paragraph between these ratios of the body size is body text
const HIGH = 1.35
const LONG = 120 // and so is any paragraph this long, whatever its size

export const normalizeTextSizes = doc => {
  const body = doc?.body
  const win = doc?.defaultView
  if (!body || !win) return 0
  const styles = new Map()
  const style = el => {
    let s = styles.get(el)
    if (!s) styles.set(el, (s = win.getComputedStyle(el)))
    return s
  }
  const isInline = el => style(el).display.startsWith('inline') && style(el).float === 'none'

  // Each run of text: its size, its paragraph, and the inline wrappers between them.
  const blocks = new Map()
  const walker = doc.createTreeWalker(body, win.NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.data.replace(/\s+/g, '').length
    if (!length) continue
    const chain = []
    let el = node.parentElement
    let skipped = false
    while (el && el !== body && isInline(el)) {
      if (SKIP.has(el.tagName)) skipped = true
      chain.push(el)
      el = el.parentElement
    }
    if (skipped || !el || SKIP.has(el.tagName)) continue
    const size = parseFloat(style(node.parentElement).fontSize)
    if (!size) continue
    let block = blocks.get(el)
    if (!block) blocks.set(el, (block = { length: 0, weighted: 0, inline: new Set() }))
    block.length += length
    block.weighted += size * length
    chain.forEach(c => block.inline.add(c))
  }

  // The body size: the size the most characters are set in.
  const tally = new Map()
  for (const [, b] of blocks) {
    const size = Math.round((b.weighted / b.length) * 2) / 2
    tally.set(size, (tally.get(size) ?? 0) + b.length)
  }
  let base = 0
  let most = 0
  for (const [size, count] of tally) if (count > most) [base, most] = [size, count]
  if (!base) return 0

  let changed = 0
  for (const [el, b] of blocks) {
    if (el === body || /^H[1-6]$/.test(el.tagName)) continue
    const ratio = b.weighted / b.length / base
    if (!((ratio >= LOW && ratio <= HIGH) || b.length >= LONG)) continue
    el.style.setProperty('font-size', '1rem', 'important')
    el.style.setProperty('line-height', 'var(--lectio-line-height)', 'important')
    for (const c of b.inline) {
      c.style.setProperty('font-size', 'inherit', 'important')
      c.style.setProperty('line-height', 'inherit', 'important')
    }
    changed++
  }
  return changed
}
