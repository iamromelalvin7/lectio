import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clauses } from '../src/tts.js'

test('short sentences stay whole', () => {
  assert.deepEqual(clauses('It was a quiet morning, and cold.'), ['It was a quiet morning, and cold.'])
})

test('long sentences split at commas into parts of at least four words', () => {
  const s = 'When you look back on the decisions that mattered most, you often find that they were small, steady choices.'
  assert.deepEqual(clauses(s), [
    'When you look back on the decisions that mattered most,',
    'you often find that they were small, steady choices.',
  ])
})

test('a short opening like "However," joins what follows', () => {
  const parts = clauses('However, the results of the experiment were far better than anyone on the team had expected.')
  assert.match(parts[0], /^However, the results/)
})

test('the parts put back together are the sentence', () => {
  const s = 'First we tried the obvious approach, which failed; then we tried something odder: it worked — mostly, at least for a while.'
  const parts = clauses(s)
  assert.ok(parts.length > 1)
  assert.equal(parts.join(' '), s)
  for (const p of parts) assert.ok(p.split(/\s+/).length >= 4, p)
})

test('a long first part without commas is cut before a joining word, never mid-phrase', () => {
  const s = 'The engineers who designed the first bridges across the river worked without computers and relied on careful drawings made by hand.'
  const parts = clauses(s)
  assert.ok(parts.length >= 2, String(parts.length))
  assert.equal(parts.join(' '), s)
  assert.ok(parts[0].split(' ').length <= 12)
  assert.match(parts[1], /^(and|but|or|which|who|that|with|without|for|from|because|when|while|as|than|into|through|about|before|after|if) /i)
})

test('no natural break: up to 16 words stay whole; longer list-like text is cut after the tenth word', () => {
  const s = 'Thermodynamic equilibrium requires consistent temperature pressure chemical potential throughout every connected region simultaneously everywhere.'
  assert.deepEqual(clauses(s), [s])
  const list = 'Alice Brown Carol Davis Edward Fisher George Harris Irene Jones Kevin Lewis Maria Nolan Oscar Perez Quinn Roberts'
  const parts = clauses(list)
  assert.equal(parts[0].split(' ').length, 10)
  assert.equal(parts.join(' '), list)
})

test('with no conjunction near the start, a preposition is used', () => {
  const s = 'Students preparing final examinations usually review lecture notes in small groups at the library late at night.'
  const parts = clauses(s)
  assert.equal(parts.join(' '), s)
  assert.ok(parts.length >= 2)
  assert.match(parts[1], /^(in|at|of|on|to|by) /)
})
