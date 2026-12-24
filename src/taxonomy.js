// Default taxonomy. Folders on disk are the source of truth; this list supplies the
// suggested names, their order, icons, and what the auto-classifier can choose from.
export const UNCATEGORISED = 'Uncategorised'

export const TAXONOMY = [
  { name: 'Engineering', icon: 'spanner', subs: ['Mathematics', 'Mechanics', 'Electrical Engineering', 'Electronics', 'Circuit Analysis', 'Computer Architecture', 'Microelectronics', 'Digital Systems', 'Embedded Systems', 'Signal Processing', 'Telecommunications', 'Control Systems', 'Thermodynamics', 'Fluid Mechanics', 'Electromagnetism', 'Power Systems', 'Instrumentation', 'Robotics', 'Materials Science', 'Engineering Design', 'Numerical Methods'] },
  { name: 'Mathematics', icon: 'sigma', subs: ['Algebra', 'Linear Algebra', 'Calculus', 'Geometry', 'Trigonometry', 'Statistics', 'Probability', 'Discrete Mathematics', 'Number Theory', 'Differential Equations', 'Mathematical Logic', 'Applied Mathematics'] },
  { name: 'Programming', icon: 'code', subs: ['Python', 'JavaScript', 'TypeScript', 'C', 'C++', 'C#', 'Java', 'Rust', 'Go', 'PHP', 'Web Development', 'Mobile Development', 'Desktop Development', 'Game Development', 'Automation', 'Software Testing', 'Software Engineering', 'Design Patterns', 'DevOps'] },
  { name: 'Computer Science', icon: 'chip', subs: ['Algorithms', 'Data Structures', 'Operating Systems', 'Computer Networks', 'Databases', 'System Design', 'Distributed Systems', 'Cybersecurity', 'Cloud Computing', 'Computer Organisation', 'Theory of Computation', 'Compilers', 'Technical Interviews'] },
  { name: 'Artificial Intelligence', icon: 'spark', defaultSub: 'Fundamentals', subs: ['Fundamentals', 'Machine Learning', 'Deep Learning', 'Neural Networks', 'Natural Language Processing', 'Computer Vision', 'Generative AI', 'Large Language Models', 'Reinforcement Learning', 'AI Programming'] },
  { name: 'Data Science', icon: 'bars', defaultSub: 'Fundamentals', subs: ['Fundamentals', 'Data Analysis', 'Data Engineering', 'Data Visualisation', 'Data Mining', 'Big Data', 'Statistical Modelling', 'Business Intelligence'] },
  { name: 'Self-Help', icon: 'sprout', subs: ['Mindset', 'Habits', 'Productivity', 'Discipline', 'Motivation', 'Confidence', 'Emotional Intelligence', 'Creative Thinking', 'Critical Thinking', 'Problem Solving', 'Time Management', 'Decision Making', 'Personal Growth', 'Communication'] },
  { name: 'Business', icon: 'briefcase', subs: ['Entrepreneurship', 'Startups', 'Marketing', 'Sales', 'Management', 'Leadership', 'Strategy', 'Negotiation', 'E-commerce', 'Operations', 'Product Management', 'Business Development', 'Branding'] },
  { name: 'Finance', icon: 'trend', subs: ['Personal Finance', 'Investing', 'Trading', 'Trading Psychology', 'Technical Analysis', 'Fundamental Analysis', 'Forex', 'Stock Market', 'Cryptocurrency', 'Wealth Management', 'Accounting', 'Financial Literacy'] },
  { name: 'Economics', icon: 'coins', subs: ['Microeconomics', 'Macroeconomics', 'Behavioural Economics', 'Development Economics', 'International Economics'] },
  { name: 'Career Development', icon: 'ladder', subs: ['Job Applications', 'Resumes', 'Interviews', 'Networking', 'Professional Skills', 'Personal Branding', 'Freelancing', 'Career Planning'] },
  { name: 'Psychology', icon: 'brain', subs: ['Behavioural Psychology', 'Cognitive Psychology', 'Social Psychology', 'Human Behaviour', 'Personality', 'Persuasion', 'Neuroscience'] },
  { name: 'Philosophy', icon: 'column', subs: ['Stoicism', 'Ethics', 'Logic', 'Existentialism', 'Metaphysics', 'Epistemology'] },
  { name: 'Religion', icon: 'candle', subs: ['Christianity', 'Islam', 'Theology', 'Bible Studies', 'Devotionals', 'Prayer', 'Spiritual Growth', 'Comparative Religion'] },
  { name: 'Science', icon: 'atom', subs: ['Physics', 'Chemistry', 'Biology', 'Astronomy', 'Environmental Science', 'Earth Science', 'Quantum Physics'] },
  { name: 'Health', icon: 'pulse', subs: ['Nutrition', 'Fitness', 'Mental Health', 'Medicine', 'Sleep', 'Anatomy', 'Personal Care'] },
  { name: 'Relationships', icon: 'people', subs: ['Dating', 'Marriage', 'Communication', 'Family', 'Friendships', 'Parenting'] },
  { name: 'Fiction', icon: 'moon', subs: ['Fantasy', 'Science Fiction', 'Romance', 'Mystery', 'Thriller', 'Horror', 'Adventure', 'Humour', 'Historical Fiction', 'Literary Fiction', 'Contemporary Fiction', 'Crime', 'Dystopian', 'Short Stories', "Children's Fiction"] },
  { name: 'Nonfiction', icon: 'paper', subs: ['Essays', 'Journalism', 'True Crime', 'Travel', 'Culture', 'General Knowledge'] },
  { name: 'Biographies', icon: 'person', subs: ['Autobiographies', 'Memoirs', 'Historical Figures', 'Entrepreneurs', 'Public Figures', 'Sports Personalities'] },
  { name: 'History', icon: 'hourglass', subs: ['African History', 'World History', 'Ancient History', 'Modern History', 'Military History', 'Political History'] },
  { name: 'Design', icon: 'nib', subs: ['UI Design', 'UX Design', 'Graphic Design', 'Typography', 'Branding', 'Product Design', 'Architecture', 'Illustration', 'Motion Design', '3D Design'] },
  { name: 'Literature', icon: 'quote', subs: ['Poetry', 'Drama', 'Classics', 'Literary Criticism', 'Creative Writing'] },
  { name: 'Language', icon: 'speech', subs: ['Grammar', 'Writing', 'Linguistics', 'Vocabulary', 'Foreign Languages'] },
  { name: 'Politics', icon: 'landmark', subs: ['Governance', 'International Relations', 'Political Theory', 'Public Policy'] },
  { name: 'Law', icon: 'scales', subs: ['Constitutional Law', 'Criminal Law', 'Commercial Law', 'International Law'] },
]

const byName = new Map(TAXONOMY.map(c => [c.name.toLowerCase(), c]))

export const findCategory = name => byName.get(String(name ?? '').toLowerCase())

// Taxonomy order first, then the user's own folders alphabetically, Uncategorised last.
export const categoryRank = name => {
  if (name === UNCATEGORISED) return 10_000
  const index = TAXONOMY.findIndex(c => c.name.toLowerCase() === name.toLowerCase())
  return index === -1 ? 1_000 : index
}

export const subcategoryRank = (category, sub) => {
  const index = findCategory(category)?.subs.findIndex(s => s.toLowerCase() === sub.toLowerCase()) ?? -1
  return index === -1 ? 1_000 : index
}

const ICON_PATHS = {
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  // An open-ended spanner, head to the left (the usual right-handed wrench, mirrored).
  spanner: '<g transform="matrix(-1 0 0 1 24 0)"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></g>',
  cog: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
  sigma: '<path d="M17 5H7l6 7-6 7h10"/>',
  code: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14"/>',
  chip: '<rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"/>',
  spark: '<path d="M12 3c.6 4.2 2.8 6.4 7 7-4.2.6-6.4 2.8-7 7-.6-4.2-2.8-6.4-7-7 4.2-.6 6.4-2.8 7-7Z"/><path d="M19 16v4M17 18h4"/>',
  bars: '<path d="M4 20h16M7 16v-5M12 16V6M17 16v-8"/>',
  sprout: '<path d="M12 20v-8M12 12c0-4 3-6 7-6 0 4-3 6-7 6ZM12 14c0-3-2.4-5-6-5 0 3 2.4 5 6 5Z"/>',
  briefcase: '<rect x="3.5" y="7" width="17" height="12" rx="2"/><path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3.5 12.5h17"/>',
  trend: '<path d="M4 18 9.5 12l3.5 3.5L20 8M15 8h5v5"/>',
  coins: '<ellipse cx="9" cy="7" rx="5" ry="2.5"/><path d="M4 7v4c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5V7M10 15.4c.6 1.2 2.6 2.1 5 2.1 2.8 0 5-1.1 5-2.5v-4c0-1.2-1.6-2.2-3.8-2.4"/>',
  ladder: '<path d="M8 3v18M16 3v18M8 7h8M8 12h8M8 17h8"/>',
  brain: '<path d="M9.5 4.5a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2.5 4.5 2.5 2.5 0 0 0 5 .5V5.5a2 2 0 0 0-2.5-1ZM14.5 4.5a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2.5 4.5 2.5 2.5 0 0 1-5 .5"/>',
  column: '<path d="M4 20h16M5 7h14M6 4h12M7 7v13M12 7v13M17 7v13"/>',
  candle: '<path d="M9 21h6M10 21v-9h4v9M12 12V9.5"/><path d="M12 3.5c1.2 1.5 1.6 2.6 1.6 3.4a1.6 1.6 0 0 1-3.2 0c0-.8.4-1.9 1.6-3.4Z"/>',
  atom: '<circle cx="12" cy="12" r="1.2"/><ellipse cx="12" cy="12" rx="9" ry="3.6"/><ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(120 12 12)"/>',
  pulse: '<path d="M3 12h4l2-5 4 10 2-5h6"/>',
  people: '<circle cx="9" cy="8" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><circle cx="17" cy="9" r="2.4"/><path d="M15.5 14.2A4.5 4.5 0 0 1 21 18.5"/>',
  moon: '<path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5Z"/>',
  paper: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h8M8 13h8M8 17h5"/>',
  person: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
  hourglass: '<path d="M7 3h10M7 21h10M8 3c0 4 8 5 8 9s-8 5-8 9M16 3c0 4-8 5-8 9s8 5 8 9"/>',
  nib: '<path d="m12 19 7-7-3-7-4-1-4 1-3 7 7 7ZM12 4v8"/><circle cx="12" cy="13" r="1.2"/>',
  quote: '<path d="M10 7H6.5A1.5 1.5 0 0 0 5 8.5V12h5V7ZM10 12c0 3-1.5 5-4.5 5.5M19 7h-3.5A1.5 1.5 0 0 0 14 8.5V12h5V7ZM19 12c0 3-1.5 5-4.5 5.5"/>',
  speech: '<path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-8l-4 3.5V16H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z"/>',
  landmark: '<path d="M3 20h18M5 17h14M12 4 4 8.5h16L12 4ZM6.5 8.5V17M10 8.5V17M14 8.5V17M17.5 8.5V17"/>',
  scales: '<path d="M12 4v16M8 20h8M5 7h14M5 7l-2.5 6a2.5 2.5 0 0 0 5 0L5 7ZM19 7l-2.5 6a2.5 2.5 0 0 0 5 0L19 7Z"/>',
  inbox: '<path d="M4 13h4.5l1.5 2.5h4l1.5-2.5H20M4 13l2.5-7h11L20 13v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-5Z"/>',
  folder: '<path d="M4 7.5A1.5 1.5 0 0 1 5.5 6H10l2 2h6.5A1.5 1.5 0 0 1 20 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5v-10Z"/>',
  books: '<path d="M5 4h3v16H5zM10 4h3v16h-3zM15.5 4.6l2.9-.7 3.2 15.5-2.9.7z"/>',
}

export const iconSvg = key => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.innerHTML = ICON_PATHS[key] ?? ICON_PATHS.folder
  return svg
}

export const categoryIcon = name =>
  name === UNCATEGORISED ? 'inbox' : findCategory(name)?.icon ?? 'folder'
