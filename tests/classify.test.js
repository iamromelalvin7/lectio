import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classify, extractTags } from '../src/classify.js'
import { parseSeries, groupSeries } from '../src/series.js'

const place = info => {
  const r = classify(typeof info === 'string' ? { title: info } : info)
  return r.confident ? `${r.category} › ${r.subcategory}` : 'uncertain'
}

test('places books by their primary learning objective', () => {
  const cases = {
    'Engineering Mathematics 5e': 'Engineering › Mathematics',
    'Advanced Engineering Mathematics 10e': 'Engineering › Mathematics',
    'Introduction to Linear Algebra': 'Mathematics › Linear Algebra',
    'Python Crash Course': 'Programming › Python',
    'Python for Web Development': 'Programming › Web Development',
    'Hands-On Machine Learning with Scikit-Learn, Keras and TensorFlow': 'Artificial Intelligence › Machine Learning',
    'Trading in the Zone': 'Finance › Trading Psychology',
    'The Disciplined Trader': 'Finance › Trading Psychology',
    'Atomic Habits': 'Self-Help › Habits',
    'Fundamentals of Electric Circuits': 'Engineering › Circuit Analysis',
    'Engineering Mechanics: Dynamics': 'Engineering › Mechanics',
    'Digital Signal Processing': 'Engineering › Signal Processing',
    'Grokking Algorithms': 'Computer Science › Algorithms',
    'Designing Data-Intensive Applications': 'Computer Science › System Design',
    'Mastering PostgreSQL 12': 'Computer Science › Databases',
    'A Tour of C++': 'Programming › C++',
    'Automate the Boring Stuff with Python': 'Programming › Automation',
    'Clean Code Handbook - LeetCode 50 Interview Questions': 'Computer Science › Technical Interviews',
    'Data Science and Machine Learning': 'Data Science › Fundamentals',
    'Computer Organization and Design': 'Engineering › Computer Architecture',
    'Electronic Principles': 'Engineering › Electronics',
    'The Google Resume': 'Career Development › Resumes',
    'Meditations - Marcus Aurelius': 'Philosophy › Stoicism',
  }
  for (const [title, expected] of Object.entries(cases)) assert.equal(place(title), expected, title)
})

test('uses metadata and opening text when the title says little', () => {
  assert.equal(place({ title: 'The Lord of the Rings', subjects: ['Fantasy fiction'], text: 'hobbits elves wizard' }), 'Fiction › Fantasy')
  assert.equal(place({ title: 'Book One', subjects: ['Personal finance', 'Budgeting'] }), 'Finance › Personal Finance')
})

test('stays uncertain instead of guessing', () => {
  assert.equal(place('The Lord of the Rings'), 'uncertain')
  assert.equal(place('Untitled scan 0042'), 'uncertain')
  assert.equal(classify({ title: 'Notes' }).category, 'Uncategorised')
})

test('stores related subjects as tags', () => {
  const tags = classify({ title: 'Hands-On Machine Learning with Scikit-Learn, Keras and TensorFlow' }).tags
  for (const tag of ['Scikit-Learn', 'Keras', 'TensorFlow']) assert.ok(tags.includes(tag), tag)
  assert.ok(extractTags({ title: 'Fundamentals of Electric Circuits', toc: ["Kirchhoff's laws", 'AC circuits'] }).includes("Kirchhoff's Laws"))
})

test('detects series and keeps real volume numbers', () => {
  assert.deepEqual(parseSeries('J.K. Rowling - Harry Potter 3 - Prisoner of Azkaban'), { name: 'Harry Potter', position: 3 })
  assert.deepEqual(parseSeries('Jeff Kinney - Diary of a Wimpy Kid 19 - Hot Mess'), { name: 'Diary of a Wimpy Kid', position: 19 })
  assert.deepEqual(parseSeries('The Hunger Games (Hunger Games, #2)'), { name: 'Hunger Games', position: 2 })
  assert.equal(parseSeries('Python Crash Course 2e'), null)
  assert.equal(parseSeries('Schonig - Mastering PostgreSQL 12 3e'), null)

  const books = ['Diary of a Wimpy Kid 19 - Hot Mess', 'Diary of a Wimpy Kid 17 - Diper Overlode', 'Diary of a Wimpy Kid 18 - No Brainer', 'Lone Book 4']
    .map(title => ({ title }))
  const groups = groupSeries(books)
  assert.equal(groups.size, 1)
  assert.deepEqual(groups.get('diary of a wimpy kid').books.map(b => b.position), [17, 18, 19])
})
