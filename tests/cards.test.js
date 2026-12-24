import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cardFront, describeGap, isDue, newCard, schedule } from '../src/cards.js'
import { highlightsMarkdown, safeFileName } from '../src/export.js'

const DAY = 86400000

test('scheduling: Good goes 1 day, 3 days, then grows by ease', () => {
  const now = 0
  let c = newCard(now)
  c = schedule(c, 2, now)
  assert.equal(c.interval, 1)
  c = schedule(c, 2, now)
  assert.equal(c.interval, 3)
  c = schedule(c, 2, now)
  assert.equal(c.interval, 7.5)
  assert.equal(c.due, 7.5 * DAY)
})

test('scheduling: Again resets and returns in 10 minutes; ease has a floor', () => {
  let c = { interval: 20, ease: 1.35, reps: 5, due: 0 }
  c = schedule(c, 0, 0)
  assert.equal(c.reps, 0)
  assert.equal(c.due, 10 * 60000)
  assert.equal(c.ease, 1.3)
  assert.equal(isDue(c, 10 * 60000), true)
})

test('gaps read naturally', () => {
  assert.equal(describeGap(10 * 60000), '10 min')
  assert.equal(describeGap(DAY), '1 day')
  assert.equal(describeGap(4 * DAY), '4 days')
  assert.equal(describeGap(60 * DAY), '2 mo')
})

test('card fronts: the note, else the passage with key words hidden', () => {
  assert.deepEqual(cardFront({ note: 'What is entropy?', text: 'x' }), { kind: 'question', text: 'What is entropy?' })
  const cloze = cardFront({ text: 'Energy is conserved in every closed system.' })
  assert.equal(cloze.kind, 'cloze')
  assert.equal((cloze.text.match(/_____/g) ?? []).length, 2)
  assert.equal(cardFront({ text: 'It is so.' }).kind, 'recall')
})

test('Markdown export groups by chapter and keeps notes', () => {
  const md = highlightsMarkdown('My Book', [
    { text: 'First  passage', label: 'Chapter 1', note: '' },
    { text: 'Second passage', label: 'Chapter 1', note: 'A note' },
    { text: 'Third passage', label: 'Chapter 2' },
  ], new Date(2026, 11, 24))
  assert.equal(md, [
    '# My Book', '', '3 highlights, 1 with notes. Exported from Lectio on 24 December 2026.',
    '', '## Chapter 1', '', '> First passage', '', '> Second passage', '', 'A note',
    '', '## Chapter 2', '', '> Third passage', '',
  ].join('\n'))
  assert.equal(safeFileName('A: B / C?'), 'A B C')
})
