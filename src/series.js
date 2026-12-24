// Detects "Series 3", "Series Book 3", "Vol. 3" or "(Series #3)" in a title.
// Edition markers such as "2e" are not series numbers.
const VOLUME = /^(.+?)\s+(?:book\s+|vol(?:ume)?\.?\s*|no\.?\s*|#)?(\d{1,3})$/i
const BRACKETED = /\(([^()]+?),?\s*(?:book\s*|#)(\d{1,3})\)/i

export const parseSeries = title => {
  const bracketed = title.match(BRACKETED)
  if (bracketed) return { name: bracketed[1].trim(), position: Number(bracketed[2]) }
  for (const part of title.split(/\s+[-–—:]\s+/)) {
    const match = part.trim().match(VOLUME)
    if (match && /[a-z]/i.test(match[1])) return { name: match[1].trim(), position: Number(match[2]) }
  }
  return null
}

// Groups books that share a series name (two or more volumes) and sorts them by volume number.
export const groupSeries = books => {
  const groups = new Map()
  for (const book of books) {
    const series = parseSeries(book.title)
    if (!series) continue
    const key = series.name.toLowerCase()
    if (!groups.has(key)) groups.set(key, { name: series.name, books: [] })
    groups.get(key).books.push({ book, position: series.position })
  }
  const result = new Map()
  for (const [key, group] of groups) {
    if (group.books.length < 2) continue
    group.books.sort((a, b) => a.position - b.position)
    result.set(key, group)
  }
  return result
}
