// Highlights and notes as Markdown, one file per book, grouped by chapter (or page in PDFs).

const quote = text => text.replace(/\s+/g, ' ').trim()

export const highlightsMarkdown = (title, list, date = new Date()) => {
  const when = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  const notes = list.filter(h => h.note?.trim()).length
  const lines = [
    `# ${title}`,
    '',
    `${list.length} ${list.length === 1 ? 'highlight' : 'highlights'}${notes ? `, ${notes} with notes` : ''}. Exported from Lectio on ${when}.`,
  ]
  let group = null
  for (const h of list) {
    const label = h.label?.trim() || 'Untitled section'
    if (label !== group) {
      group = label
      lines.push('', `## ${label}`)
    }
    lines.push('', `> ${quote(h.text)}`)
    if (h.note?.trim()) lines.push('', h.note.trim())
  }
  return `${lines.join('\n')}\n`
}

// A file name Windows accepts.
export const safeFileName = name => name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Book'
