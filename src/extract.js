import { convertFileSrc } from '@tauri-apps/api/core'

const TEXT_LIMIT = 30000

const flat = value => {
  if (value == null) return []
  if (Array.isArray(value)) return value.flatMap(flat)
  if (typeof value === 'object') return flat(value.name ?? value.label ?? value.value ?? Object.values(value)[0])
  return [String(value)]
}

const flattenToc = (items, out = []) => {
  for (const item of items ?? []) {
    const label = item.title ?? item.label
    if (label) out.push(String(label).trim())
    flattenToc(item.items ?? item.subitems, out)
  }
  return out
}

// Collects what the classifier needs: metadata, contents and the opening pages.
export const extractInfo = async book => {
  const url = convertFileSrc(book.path)
  const base = { title: book.title, fileName: book.title }
  if (book.format === 'pdf') return { ...base, ...(await fromPdf(url)) }
  if (book.format === 'txt') {
    const text = await (await fetch(url)).text()
    return { ...base, text: text.slice(0, TEXT_LIMIT) }
  }
  return { ...base, ...(await fromEbook(url, book)) }
}

const fromPdf = async url => {
  const { pdfjs, pdfOptions } = await import('./pdfjs.js')
  const task = pdfjs.getDocument({ url, ...pdfOptions, disableAutoFetch: true, disableStream: true })
  try {
    const doc = await task.promise
    const { info = {}, metadata } = await doc.getMetadata().catch(() => ({}))
    const toc = flattenToc(await doc.getOutline().catch(() => null))
    let text = ''
    for (let n = 1; n <= Math.min(8, doc.numPages) && text.length < TEXT_LIMIT; n++) {
      const content = await (await doc.getPage(n)).getTextContent()
      text += ' ' + content.items.map(i => i.str).join(' ')
    }
    return {
      title: [info.Title].filter(Boolean).join(' ') || undefined,
      author: info.Author || metadata?.get?.('dc:creator')?.join?.(', '),
      subjects: [info.Subject, ...(flat(metadata?.get?.('dc:subject')))].filter(Boolean),
      keywords: info.Keywords ? [info.Keywords] : [],
      toc,
      text: text.slice(0, TEXT_LIMIT),
    }
  } finally {
    await task.destroy()
  }
}

const fromEbook = async (url, book) => {
  const { makeBook } = await import('foliate-js/view.js')
  const blob = await (await fetch(url)).blob()
  const parsed = await makeBook(new File([blob], `${book.title}.${book.format}`))
  const meta = parsed.metadata ?? {}
  let text = ''
  for (const section of (parsed.sections ?? []).slice(0, 6)) {
    if (text.length >= TEXT_LIMIT || !section.createDocument) break
    const doc = await section.createDocument().catch(() => null)
    text += ' ' + (doc?.body?.textContent ?? '')
  }
  return {
    title: flat(meta.title)[0],
    subtitle: flat(meta.subtitle)[0],
    author: flat(meta.author).join(', ') || undefined,
    subjects: flat(meta.subject),
    description: flat(meta.description).join(' ').replace(/<[^>]+>/g, ' '),
    keywords: flat(meta.publisher),
    toc: flattenToc(parsed.toc),
    text: text.replace(/\s+/g, ' ').slice(0, TEXT_LIMIT),
  }
}
