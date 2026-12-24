// Reading settings for ebooks: typeface, line spacing and how wide the text column is.
export const FONTS = { book: 'Book’s own', serif: 'Serif', sans: 'Sans' }
// A list, not an object: object keys like '2' would sort before '1.4'.
export const SPACINGS = [[1.4, 'Tight'], [1.6, 'Normal'], [1.8, 'Relaxed'], [2, 'Loose']]
export const MARGINS = { narrow: 'Narrow', normal: 'Normal', wide: 'Wide' }
// Wider margins mean a narrower column of text.
export const COLUMN = { narrow: '860px', normal: '680px', wide: '540px' }
