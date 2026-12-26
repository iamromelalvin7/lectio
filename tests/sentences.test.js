import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sentenceTexts } from '../src/tts.js'

test('a paragraph wrapped with line breaks in the source is one sentence', () => {
  const text = `However little known the feelings or views of such a man may be on his
first entering a neighbourhood, this truth is so well fixed in the minds
of the surrounding families, that he is considered as the rightful
property of some one or other of their daughters.`
  assert.deepEqual(sentenceTexts(text), [text.replace(/\n/g, ' ')])
})

test('a title before a name does not end the sentence', () => {
  assert.deepEqual(sentenceTexts('“My dear Mr. Bennet,” said his lady. Mr. Bennet replied that he had not.'), [
    '“My dear Mr. Bennet,” said his lady.',
    'Mr. Bennet replied that he had not.',
  ])
  assert.deepEqual(sentenceTexts('Then Mrs. Long and Dr. Jones left. St. Paul’s was near.'), [
    'Then Mrs. Long and Dr. Jones left.',
    'St. Paul’s was near.',
  ])
})

test('initials stay with the name', () => {
  assert.deepEqual(sentenceTexts('It was written by J. R. R. Tolkien. He was a professor.'), [
    'It was written by J. R. R. Tolkien.',
    'He was a professor.',
  ])
})

test('ordinary sentences still split', () => {
  assert.deepEqual(sentenceTexts('It rained. We stayed in! Did you? Yes.'), ['It rained.', 'We stayed in!', 'Did you?', 'Yes.'])
})
