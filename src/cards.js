// Flashcards made from highlights, with a simple spaced-repetition schedule (a light SM-2):
// Again comes back in 10 minutes, Good roughly multiplies the gap by the card's ease.

const DAY = 86400000
const STOP = new Set(['about', 'after', 'again', 'there', 'their', 'these', 'those', 'which', 'would', 'could', 'should', 'where', 'while', 'because', 'between', 'before', 'being', 'other', 'every', 'something', 'through', 'without', 'within'])

export const GRADES = ['Again', 'Hard', 'Good', 'Easy']

export const newCard = (now = Date.now()) => ({ due: now, interval: 0, ease: 2.5, reps: 0 })

export const schedule = (card, grade, now = Date.now()) => {
  let { interval = 0, ease = 2.5, reps = 0 } = card ?? {}
  if (grade === 0) {
    return { interval: 0, ease: Math.max(1.3, ease - 0.2), reps: 0, due: now + 10 * 60000 }
  }
  if (grade === 1) {
    interval = Math.max(1, interval * 1.2)
    ease = Math.max(1.3, ease - 0.15)
  } else if (grade === 2) {
    interval = reps === 0 ? 1 : reps === 1 ? 3 : interval * ease
  } else {
    interval = reps === 0 ? 4 : interval * ease * 1.3
    ease += 0.15
  }
  interval = Math.round(interval * 10) / 10
  return { interval, ease: Math.round(ease * 100) / 100, reps: reps + 1, due: now + interval * DAY }
}

// "10 min", "1 day", "3 days", "2 mo": how long until a card comes back.
export const describeGap = ms => {
  const days = ms / DAY
  if (days < 1) return `${Math.max(1, Math.round(ms / 60000))} min`
  if (days < 31) return `${Math.round(days)} ${Math.round(days) === 1 ? 'day' : 'days'}`
  if (days < 365) return `${Math.round(days / 30)} mo`
  return `${Math.round(days / 365 * 10) / 10} yr`
}

// The front of a card: your note, or the passage with its two most telling words hidden.
export const cardFront = h => {
  if (h.note?.trim()) return { kind: 'question', text: h.note.trim() }
  const words = [...new Set((h.text.match(/[\p{L}][\p{L}'-]{4,}/gu) ?? []).filter(w => !STOP.has(w.toLowerCase())))]
  const hidden = words.sort((a, b) => b.length - a.length).slice(0, 2)
  if (!hidden.length) return { kind: 'recall', text: h.text }
  let text = h.text
  for (const w of hidden) text = text.replace(new RegExp(`(?<![\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'u'), '_____')
  return { kind: 'cloze', text }
}

export const isDue = (card, now = Date.now()) => Boolean(card) && card.due <= now
