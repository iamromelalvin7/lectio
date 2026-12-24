// Highlight colours and the geometry PDFs need. Highlights are saved per book in store.js:
// ebooks keep a CFI (a position inside the book's text); PDFs keep rectangles per page as
// fractions of the page, so they stay put at any zoom.

export const HIGHLIGHT_COLORS = {
  yellow: '#f5c542',
  green: '#6cc070',
  blue: '#5aa0e6',
  pink: '#ec7fa9',
}

export const newId = () => crypto.randomUUID()

// Text-layer spans give many overlapping boxes per line; join them into one box per line run.
export const mergeRects = rects => {
  const boxes = rects
    .filter(r => r.width > 0.5 && r.height > 0.5)
    .map(r => ({ left: r.left, top: r.top, right: r.left + r.width, bottom: r.top + r.height }))
  if (!boxes.length) return []
  // Drop stray tall boxes (end-of-page markers) that would paint a block over the page.
  const heights = boxes.map(b => b.bottom - b.top).sort((a, b) => a - b)
  const median = heights[Math.floor(heights.length / 2)]
  const lines = boxes.filter(b => b.bottom - b.top <= median * 2.5).sort((a, b) => a.top - b.top || a.left - b.left)
  const merged = []
  for (const b of lines) {
    const last = merged.at(-1)
    const h = b.bottom - b.top
    if (last && Math.abs(last.top - b.top) < h * 0.5 && b.left <= last.right + h * 0.6) {
      last.right = Math.max(last.right, b.right)
      last.top = Math.min(last.top, b.top)
      last.bottom = Math.max(last.bottom, b.bottom)
    } else merged.push({ ...b })
  }
  return merged
}
