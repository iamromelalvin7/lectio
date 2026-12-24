import { TAXONOMY, UNCATEGORISED } from './taxonomy.js'

// Offline classifier: weighs subject phrases by where they appear (title > subject metadata >
// table of contents > opening text), applies context rules, and only commits when confident.

const FIELD_WEIGHT = { title: 6, subject: 4, toc: 1.2, text: 0.25 }
const FIELD_CAP = { title: 2, subject: 3, toc: 6, text: 12 }
const MIN_SCORE = 5
const MIN_LEAD = 1.3

// "Category/Sub": phrases. A trailing * matches any word ending; [phrase, weight] overrides the weight.
const RULES = {
  'Engineering/Mathematics': [['engineering mathematics', 6], ['mathematics for engineers', 6], ['engineering maths', 6], ['mathematical methods', 3]],
  'Engineering/Mechanics': ['engineering mechanics', 'statics', 'dynamics of rigid', 'strength of materials', 'mechanics of materials', 'kinematics'],
  'Engineering/Electrical Engineering': [['electrical engineering', 4], 'electricity', ['electrical and electronic', 4], 'electrical technology', 'electrical machines', 'transformers'],
  'Engineering/Electronics': [['electronic principles', 4], 'electronics', ['electronic devices', 4], 'semiconductor*', 'transistor*', 'diodes', 'op amp*', 'amplifiers'],
  'Engineering/Circuit Analysis': [['electric circuits', 5], ['circuit theory', 5], ['circuit analysis', 5], ['network analysis', 3], 'kirchhoff*', 'thevenin', 'norton'],
  'Engineering/Computer Architecture': [['computer architecture', 5], ['computer organization', 5], ['hardware software interface', 4], 'risc v', 'mips', 'pipelining', 'cache memory'],
  'Engineering/Microelectronics': ['microelectronic*', 'vlsi', 'cmos', 'integrated circuits', 'mosfet*'],
  'Engineering/Digital Systems': ['digital systems', 'digital logic', 'logic design', 'boolean algebra', 'flip flop*', 'fpga', 'verilog', 'vhdl'],
  'Engineering/Embedded Systems': ['embedded systems', 'embedded', 'microcontroller*', 'arduino', 'raspberry pi', 'firmware', 'rtos'],
  'Engineering/Signal Processing': [['signal processing', 5], 'signals and systems', 'fourier', 'dsp', 'filters design', 'z transform'],
  'Engineering/Telecommunications': ['telecommunication*', 'communication systems', 'wireless communication*', 'modulation', 'antenna*'],
  'Engineering/Control Systems': [['control systems', 5], 'control engineering', 'feedback control', 'pid control*', 'state space'],
  'Engineering/Thermodynamics': ['thermodynamic*', 'heat transfer', 'entropy'],
  'Engineering/Fluid Mechanics': ['fluid mechanics', 'fluid dynamics', 'hydraulics'],
  'Engineering/Electromagnetism': ['electromagnetic*', 'electromagnetism', 'maxwell', 'electrostatics'],
  'Engineering/Power Systems': ['power systems', 'power electronics', 'power generation', 'transmission lines', 'renewable energy'],
  'Engineering/Instrumentation': ['instrumentation', 'measurements', 'sensors', 'transducers'],
  'Engineering/Robotics': ['robotic*', 'robot*'],
  'Engineering/Materials Science': ['materials science', 'materials engineering'],
  'Engineering/Engineering Design': ['engineering design', 'product design engineering', 'cad'],
  'Engineering/Numerical Methods': [['numerical methods', 5], 'numerical analysis', 'finite element*'],

  'Mathematics/Algebra': ['algebra', 'abstract algebra', 'polynomials'],
  'Mathematics/Linear Algebra': [['linear algebra', 5], 'matrices', 'vector spaces', 'eigenvalue*'],
  'Mathematics/Calculus': [['calculus', 4], 'integration', 'derivatives', 'limits'],
  'Mathematics/Geometry': ['geometry', 'euclid*'],
  'Mathematics/Trigonometry': ['trigonometry'],
  'Mathematics/Statistics': [['statistics', 4], 'statistical', 'regression', 'hypothesis testing'],
  'Mathematics/Probability': [['probability', 4], 'random variables', 'stochastic'],
  'Mathematics/Discrete Mathematics': [['discrete mathematics', 5], 'combinatorics', 'graph theory'],
  'Mathematics/Number Theory': ['number theory', 'prime numbers'],
  'Mathematics/Differential Equations': [['differential equations', 5], 'ode', 'laplace transform*'],
  'Mathematics/Mathematical Logic': ['mathematical logic', 'set theory', 'proofs'],
  'Mathematics/Applied Mathematics': ['applied mathematics', 'mathematical modelling', 'mathematical modeling'],

  'Programming/Python': [['python', 3.2], 'pythonic'],
  'Programming/JavaScript': [['javascript', 4], 'node js', 'nodejs', 'ecmascript'],
  'Programming/TypeScript': [['typescript', 4]],
  'Programming/C': [['c programming', 5], ['programming in c', 5], ['ansi c', 4]],
  'Programming/C++': [['c++', 4], 'cpp', 'stl'],
  'Programming/C#': [['c#', 4], '.net', 'dotnet'],
  'Programming/Java': [['java', 4], 'spring boot', 'jvm'],
  'Programming/Rust': [['rust programming', 5], ['the rust', 3], 'cargo', 'rustacean*'],
  'Programming/Go': [['golang', 5], ['go programming', 5]],
  'Programming/PHP': [['php', 4], 'laravel'],
  'Programming/Web Development': [['web development', 5], ['web developer', 5], 'django', 'flask', 'html', 'css', 'react', 'frontend', 'backend', 'full stack'],
  'Programming/Mobile Development': ['mobile development', 'android', 'ios', 'swift', 'kotlin', 'flutter', 'react native'],
  'Programming/Desktop Development': ['desktop applications', 'desktop development', 'gui programming', 'tkinter', 'qt', 'electron', 'tauri'],
  'Programming/Game Development': ['game development', 'game programming', 'unity', 'unreal', 'godot'],
  'Programming/Automation': [['automate', 4], ['automation', 4], ['boring stuff', 4], 'scripting', 'web scraping'],
  'Programming/Software Testing': ['software testing', 'unit testing', 'test driven', 'tdd'],
  'Programming/Software Engineering': [['software engineering', 4], ['clean code', 3], 'refactoring', 'pragmatic programmer', 'agile', 'clean architecture'],
  'Programming/Design Patterns': [['design patterns', 5], 'object oriented design'],
  'Programming/DevOps': ['devops', 'docker', 'kubernetes', 'ci cd', 'continuous integration', 'terraform'],

  'Computer Science/Algorithms': [['algorithms', 4], 'algorithm', 'grokking', 'big o', 'dynamic programming', 'sorting'],
  'Computer Science/Data Structures': [['data structures', 5], 'linked lists', 'binary trees', 'hash tables', 'stacks and queues'],
  'Computer Science/Operating Systems': [['operating systems', 5], 'operating system', 'linux kernel', 'processes and threads'],
  'Computer Science/Computer Networks': [['computer networks', 5], 'networking', 'tcp ip', 'network protocols'],
  'Computer Science/Databases': [['database*', 4], 'sql', 'postgresql', 'postgres', 'mysql', 'mongodb', 'sqlite', 'nosql'],
  'Computer Science/System Design': [['system design', 6], ['data intensive', 6], 'scalable systems', 'software architecture', 'microservices'],
  'Computer Science/Distributed Systems': [['distributed systems', 5], 'consensus', 'replication'],
  'Computer Science/Cybersecurity': ['cybersecurity', 'cyber security', 'security', 'hacking', 'penetration testing', 'cryptography', 'malware'],
  'Computer Science/Cloud Computing': ['cloud computing', 'aws', 'azure', 'google cloud', 'serverless'],
  'Computer Science/Computer Organisation': ['computer organisation', 'computer systems', 'assembly language'],
  'Computer Science/Theory of Computation': ['theory of computation', 'automata', 'computability', 'formal languages'],
  'Computer Science/Compilers': ['compiler*', 'interpreters', 'parsing'],
  'Computer Science/Technical Interviews': [['leetcode', 8], ['interview questions', 6], ['coding interview*', 8], ['cracking the', 4], 'programming interview*'],

  'Artificial Intelligence/Fundamentals': [['artificial intelligence', 4], 'ai'],
  'Artificial Intelligence/Machine Learning': [['machine learning', 5], 'scikit learn', 'supervised learning', 'unsupervised learning'],
  'Artificial Intelligence/Deep Learning': [['deep learning', 5], 'tensorflow', 'pytorch', 'keras'],
  'Artificial Intelligence/Neural Networks': [['neural network*', 5], 'perceptron*', 'backpropagation'],
  'Artificial Intelligence/Natural Language Processing': [['natural language processing', 6], 'nlp', 'text mining'],
  'Artificial Intelligence/Computer Vision': [['computer vision', 6], 'image recognition', 'opencv'],
  'Artificial Intelligence/Generative AI': [['generative ai', 6], 'diffusion models', 'gans'],
  'Artificial Intelligence/Large Language Models': [['large language model*', 6], 'llm*', 'gpt', 'prompt engineering', 'transformers architecture'],
  'Artificial Intelligence/Reinforcement Learning': [['reinforcement learning', 6], 'q learning'],
  'Artificial Intelligence/AI Programming': [['python for ai', 7], ['ai programming', 7], ['programming for ai', 7], ['python for artificial intelligence', 7], ['mastering python for artificial', 7]],

  'Data Science/Fundamentals': [['data science', 5], 'data scientist*'],
  'Data Science/Data Analysis': [['data analysis', 5], 'pandas', 'data analytics', 'excel'],
  'Data Science/Data Engineering': [['data engineering', 5], 'etl', 'data pipelines', 'spark'],
  'Data Science/Data Visualisation': [['data visualisation', 5], ['data visualization', 5], 'matplotlib', 'tableau', 'power bi'],
  'Data Science/Data Mining': [['data mining', 5]],
  'Data Science/Big Data': [['big data', 5], 'hadoop'],
  'Data Science/Statistical Modelling': ['statistical modelling', 'statistical modeling', 'statistical learning'],
  'Data Science/Business Intelligence': ['business intelligence', 'dashboards', 'kpi'],

  'Self-Help/Mindset': ['mindset', 'growth mindset', 'mental toughness', 'laws of life'],
  'Self-Help/Habits': [['habits', 5], 'habit', 'routine*'],
  'Self-Help/Productivity': [['productivity', 5], 'deep work', 'getting things done', 'focus'],
  'Self-Help/Discipline': ['discipline', 'self control', 'willpower'],
  'Self-Help/Motivation': ['motivation', 'motivat*', 'inspiration'],
  'Self-Help/Confidence': ['confidence', 'self esteem'],
  'Self-Help/Emotional Intelligence': [['emotional intelligence', 6], 'emotions'],
  'Self-Help/Creative Thinking': [['creative problem solving', 6], ['creativity', 4], ['creative thinking', 6], 'new ideas', 'brainstorming', 'creative'],
  'Self-Help/Critical Thinking': [['critical thinking', 6], 'reasoning', 'cognitive biases'],
  'Self-Help/Problem Solving': [['problem solving', 4]],
  'Self-Help/Time Management': [['time management', 6], 'procrastination'],
  'Self-Help/Decision Making': [['decision making', 6], 'decisions'],
  'Self-Help/Personal Growth': ['personal growth', 'personal development', 'self improvement', 'self help'],
  'Self-Help/Communication': ['communication skills', 'public speaking', 'conversation*'],

  'Business/Entrepreneurship': [['entrepreneur*', 4], 'founder*', 'business owner*', 'ceo'],
  'Business/Startups': [['startup*', 4], 'lean startup', 'venture capital'],
  'Business/Marketing': [['marketing', 5], 'advertising', 'copywriting', 'growth hacking'],
  'Business/Sales': [['sales', 4], 'selling', 'closing'],
  'Business/Management': [['management', 3], 'managers', 'teams'],
  'Business/Leadership': [['leadership', 5], 'leaders'],
  'Business/Strategy': [['business strategy', 5], 'competitive strategy', 'strategy'],
  'Business/Negotiation': [['negotiation', 6], 'negotiat*'],
  'Business/E-commerce': ['e commerce', 'ecommerce', 'shopify', 'online store'],
  'Business/Operations': ['operations management', 'supply chain', 'logistics'],
  'Business/Product Management': [['product management', 6], 'product manager*', 'roadmap*'],
  'Business/Business Development': ['business development', 'partnerships'],
  'Business/Branding': ['brand building', 'branding'],

  'Finance/Personal Finance': [['personal finance', 6], 'budgeting', 'saving money', 'debt'],
  'Finance/Investing': [['investing', 5], 'investor*', 'investment*', 'value investing'],
  'Finance/Trading': [['trading', 4], 'trader*', 'day trading', 'swing trading'],
  'Finance/Trading Psychology': [['trading psychology', 8], ['disciplined trader', 8], ['psychology of trading', 8]],
  'Finance/Technical Analysis': [['technical analysis', 6], 'candlestick*', 'chart patterns', 'indicators'],
  'Finance/Fundamental Analysis': [['fundamental analysis', 6], 'financial statements', 'valuation'],
  'Finance/Forex': [['forex', 6], 'currency trading', 'foreign exchange'],
  'Finance/Stock Market': [['stock market', 6], 'stocks', 'equities', 'wall street'],
  'Finance/Cryptocurrency': [['cryptocurrenc*', 6], 'bitcoin', 'blockchain', 'ethereum', 'crypto'],
  'Finance/Wealth Management': ['wealth management', 'wealth', 'retirement'],
  'Finance/Accounting': [['accounting', 5], 'bookkeeping', 'ledger'],
  'Finance/Financial Literacy': ['financial literacy', 'money', 'rich dad'],

  'Economics/Microeconomics': [['microeconomics', 6]],
  'Economics/Macroeconomics': [['macroeconomics', 6], 'monetary policy', 'inflation'],
  'Economics/Behavioural Economics': [['behavioural economics', 6], ['behavioral economics', 6], 'nudge'],
  'Economics/Development Economics': ['development economics', 'poverty'],
  'Economics/International Economics': ['international economics', 'international trade', 'globalization'],

  'Career Development/Job Applications': ['job application*', 'job search', 'job hunting', 'getting hired'],
  'Career Development/Resumes': [['resume*', 6], ['résumé', 6], 'cv', 'cover letter*'],
  'Career Development/Interviews': [['job interview*', 6], 'interviewing'],
  'Career Development/Networking': ['networking', 'linkedin'],
  'Career Development/Professional Skills': ['professional skills', 'workplace', 'soft skills'],
  'Career Development/Personal Branding': ['personal brand*'],
  'Career Development/Freelancing': [['freelanc*', 6], 'upwork', 'fiverr'],
  'Career Development/Career Planning': [['career', 3], 'career planning', 'career change'],

  'Psychology/Behavioural Psychology': ['behavioural psychology', 'behavioral psychology', 'behaviourism', 'conditioning'],
  'Psychology/Cognitive Psychology': ['cognitive psychology', 'cognition', 'memory'],
  'Psychology/Social Psychology': ['social psychology', 'social influence'],
  'Psychology/Human Behaviour': ['human behaviour', 'human behavior', 'human nature'],
  'Psychology/Personality': ['personality'],
  'Psychology/Persuasion': [['persuasion', 6], 'influence'],
  'Psychology/Neuroscience': [['neuroscience', 6], 'the brain', 'neurons'],

  'Philosophy/Stoicism': [['stoic*', 6], 'meditations', 'seneca', 'marcus aurelius', 'epictetus'],
  'Philosophy/Ethics': ['ethics', 'morality', 'moral philosophy'],
  'Philosophy/Logic': ['philosophical logic', 'syllogism*'],
  'Philosophy/Existentialism': ['existentialism', 'existential*', 'nietzsche', 'sartre', 'camus'],
  'Philosophy/Metaphysics': ['metaphysics'],
  'Philosophy/Epistemology': ['epistemology', 'knowledge'],

  'Religion/Christianity': [['christian*', 5], 'jesus', 'christ', 'church', 'gospel'],
  'Religion/Islam': [['islam*', 5], 'quran', 'muslim*', 'prophet muhammad'],
  'Religion/Theology': [['theology', 5], 'theological', 'systematic theology'],
  'Religion/Bible Studies': [['bible', 5], 'scripture*', 'old testament', 'new testament'],
  'Religion/Devotionals': [['devotional*', 6], 'daily readings'],
  'Religion/Prayer': [['prayer*', 5], 'praying'],
  'Religion/Spiritual Growth': ['spiritual growth', 'spirituality', 'faith'],
  'Religion/Comparative Religion': ['comparative religion', 'world religions'],

  'Science/Physics': [['physics', 5], 'mechanics physics', 'relativity'],
  'Science/Chemistry': [['chemistry', 5], 'chemical', 'organic chemistry'],
  'Science/Biology': [['biology', 5], 'genetics', 'evolution', 'cells'],
  'Science/Astronomy': [['astronomy', 5], 'cosmos', 'universe', 'astrophysics'],
  'Science/Environmental Science': ['environmental science', 'climate change', 'ecology'],
  'Science/Earth Science': ['earth science', 'geology'],
  'Science/Quantum Physics': [['quantum', 6], 'quantum mechanics'],

  'Health/Nutrition': [['nutrition', 5], 'diet', 'eating', 'food'],
  'Health/Fitness': [['fitness', 5], 'exercise', 'workout*', 'strength training'],
  'Health/Mental Health': [['mental health', 6], 'anxiety', 'depression', 'therapy'],
  'Health/Medicine': [['medicine', 5], 'medical', 'clinical'],
  'Health/Sleep': [['sleep', 5]],
  'Health/Anatomy': [['anatomy', 6], 'physiology'],
  'Health/Personal Care': ['skincare', 'personal care', 'grooming'],

  'Relationships/Dating': [['dating', 5]],
  'Relationships/Marriage': [['marriage', 5], 'husband', 'wife'],
  'Relationships/Communication': ['communication in relationships', 'love languages'],
  'Relationships/Family': ['family'],
  'Relationships/Friendships': ['friendship*', 'friends'],
  'Relationships/Parenting': [['parenting', 6], 'raising children'],

  'Fiction/Fantasy': [['fantasy', 5], 'wizard*', 'witchcraft', 'sorcerer*', 'magic', 'dragon*', 'hobbit*', 'elves', 'quest'],
  'Fiction/Science Fiction': [['science fiction', 6], 'sci fi', 'spaceship*', 'aliens', 'dystopia'],
  'Fiction/Romance': [['romance', 6], 'love story'],
  'Fiction/Mystery': [['mystery', 5], 'detective*', 'whodunit'],
  'Fiction/Thriller': [['thriller', 6], 'suspense'],
  'Fiction/Horror': [['horror', 6], 'ghost*', 'haunted'],
  'Fiction/Adventure': [['adventure', 4]],
  'Fiction/Humour': [['humour', 5], ['humor', 5], 'comic novel', 'funny'],
  'Fiction/Historical Fiction': [['historical fiction', 6]],
  'Fiction/Literary Fiction': [['literary fiction', 6]],
  'Fiction/Contemporary Fiction': ['contemporary fiction'],
  'Fiction/Crime': [['crime fiction', 6], 'crime novel'],
  'Fiction/Dystopian': [['dystopian', 6]],
  'Fiction/Short Stories': [['short stories', 6], 'collected stories'],
  "Fiction/Children's Fiction": [["children's fiction", 6], 'juvenile fiction', 'middle grade', 'wimpy kid'],

  'Nonfiction/Essays': ['essays'],
  'Nonfiction/Journalism': ['journalism', 'reporting'],
  'Nonfiction/True Crime': [['true crime', 6]],
  'Nonfiction/Travel': [['travel', 5], 'travelogue'],
  'Nonfiction/Culture': ['culture', 'society'],
  'Nonfiction/General Knowledge': ['general knowledge', 'trivia'],

  'Biographies/Autobiographies': [['autobiography', 6]],
  'Biographies/Memoirs': [['memoir*', 6]],
  'Biographies/Historical Figures': ['biography of', 'life of'],
  'Biographies/Entrepreneurs': ['steve jobs', 'elon musk', 'founder story'],
  'Biographies/Public Figures': ['biography'],
  'Biographies/Sports Personalities': ['athlete', 'footballer', 'basketball'],

  'History/African History': [['african history', 6], 'history of africa', 'ghana', 'colonial africa'],
  'History/World History': [['world history', 6], 'history of the world'],
  'History/Ancient History': [['ancient', 4], 'rome', 'egypt', 'greece'],
  'History/Modern History': ['modern history', 'twentieth century', '20th century'],
  'History/Military History': [['military history', 6], 'world war', 'warfare'],
  'History/Political History': ['political history'],

  'Design/UI Design': [['ui design', 6], 'user interface*', 'interface design'],
  'Design/UX Design': [['ux design', 6], 'user experience', 'usability'],
  'Design/Graphic Design': [['graphic design', 6], 'layout', 'visual design'],
  'Design/Typography': [['typography', 6], 'typeface*', 'fonts'],
  'Design/Branding': ['brand identity', 'logo design'],
  'Design/Product Design': ['product design'],
  'Design/Architecture': [['architecture', 3], 'buildings', 'architectural'],
  'Design/Illustration': [['illustration', 5], 'drawing'],
  'Design/Motion Design': [['motion design', 6], 'animation', 'after effects'],
  'Design/3D Design': [['3d modeling', 6], ['3d modelling', 6], 'blender', 'cinema 4d'],

  'Literature/Poetry': [['poetry', 6], 'poems', 'verse'],
  'Literature/Drama': [['drama', 4], 'plays', 'shakespeare'],
  'Literature/Classics': [['classics', 4], 'classic literature'],
  'Literature/Literary Criticism': [['literary criticism', 6], 'literary theory'],
  'Literature/Creative Writing': [['creative writing', 6], 'fiction writing', 'storytelling'],

  'Language/Grammar': [['grammar', 6]],
  'Language/Writing': [['writing', 3], 'style guide', 'essay writing'],
  'Language/Linguistics': [['linguistics', 6]],
  'Language/Vocabulary': [['vocabulary', 6], 'word power'],
  'Language/Foreign Languages': ['learn french', 'learn spanish', 'learn german', 'language learning'],

  'Politics/Governance': ['governance', 'government'],
  'Politics/International Relations': [['international relations', 6], 'geopolitics', 'foreign policy'],
  'Politics/Political Theory': [['political theory', 6], 'political philosophy', 'democracy'],
  'Politics/Public Policy': [['public policy', 6], 'policy'],

  'Law/Constitutional Law': [['constitutional law', 6], 'constitution'],
  'Law/Criminal Law': [['criminal law', 6]],
  'Law/Commercial Law': [['commercial law', 6], 'contract law', 'business law'],
  'Law/International Law': [['international law', 6]],
}

// Category-wide signals: they tip the balance between subcategories, and pick the
// category's default subcategory when nothing more specific matches.
const CATEGORY_RULES = {
  Engineering: ['engineering', 'engineers', 'electrical', 'electronic'],
  Mathematics: ['mathematics', 'maths', 'math', 'theorem*'],
  Programming: ['programming', 'programmer*', 'coding', 'code', 'software'],
  'Computer Science': ['computer science', 'computing'],
  'Artificial Intelligence': ['artificial intelligence', 'ai', 'intelligent systems'],
  'Data Science': ['data science', 'data'],
  'Self-Help': ['self help', 'self improvement', 'life'],
  Business: ['business', 'company', 'companies'],
  Finance: ['finance', 'financial', 'markets', 'market'],
  Economics: ['economics', 'economy'],
  'Career Development': ['career', 'job', 'hiring', 'employer*'],
  Psychology: ['psychology', 'psychological'],
  Philosophy: ['philosophy', 'philosophical'],
  Religion: ['religion', 'religious', 'god'],
  Science: ['science', 'scientific'],
  Health: ['health', 'healthy', 'wellness'],
  Relationships: ['relationship*', 'love'],
  Fiction: ['fiction', 'novel', 'chapter one'],
  Biographies: ['biography', 'life story'],
  History: ['history', 'historical'],
  Design: ['design', 'designer*'],
  Literature: ['literature', 'literary'],
  Language: ['language', 'english'],
  Politics: ['politics', 'political'],
  Law: ['law', 'legal', 'court*'],
}

// Context rules: a topic qualified by a second signal means something more specific.
const CONTEXT_RULES = [
  { all: [/\btrad(?:e|er|ers|ing)\b/, /\b(?:psycholog\w*|disciplin\w*|mindset|zone|emotion\w*|belief\w*|fear)\b/], key: 'Finance/Trading Psychology', score: 20 },
  { all: [/\bengineer\w*\b/, /\b(?:mathematics|maths|calculus)\b/], key: 'Engineering/Mathematics', score: 10 },
  { all: [/\bpython\b/, /\b(?:artificial intelligence|ai)\b/], key: 'Artificial Intelligence/AI Programming', score: 10, title: true },
  { all: [/\bpython\b/, /\b(?:web|django|flask)\b/], key: 'Programming/Web Development', score: 9, title: true },
  { all: [/\bpython\b/, /\b(?:automate|automation|boring stuff)\b/], key: 'Programming/Automation', score: 9, title: true },
  { all: [/\bdata structures?\b/, /\bc\+\+|\bc\b/], key: 'Computer Science/Data Structures', score: 6, title: true },
  { all: [/^ data science\b/], key: 'Data Science/Fundamentals', score: 8, title: true },
  { all: [/\binterview\w*\b/, /\b(?:coding|leetcode|algorithm\w*|programming|software)\b/], key: 'Computer Science/Technical Interviews', score: 10 },
]

const TAG_TERMS = [
  'Python', 'JavaScript', 'TypeScript', 'Java', 'C++', 'C#', 'Rust', 'SQL', 'PostgreSQL', 'MySQL', 'MongoDB',
  'Django', 'Flask', 'React', 'HTML', 'CSS', 'Node.js', 'TensorFlow', 'Keras', 'Scikit-Learn', 'PyTorch',
  'Pandas', 'NumPy', 'Neural Networks', 'Deep Learning', 'Machine Learning', 'Statistics', 'Linear Algebra',
  'Calculus', 'Differential Equations', 'Fourier', "Kirchhoff's Laws", 'Circuit Theory', 'AC Circuits',
  'DC Circuits', 'Semiconductors', 'Transistors', 'Op-Amps', 'Digital Logic', 'Microprocessors', 'Assembly',
  'RISC-V', 'MIPS', 'Algorithms', 'Data Structures', 'Interviews', 'Leetcode', 'Distributed Systems',
  'Trading', 'Psychology', 'Habits', 'Productivity', 'Creativity', 'Leadership', 'Marketing', 'Investing',
  'Forex', 'Cryptocurrency', 'Resumes', 'Fantasy', 'Magic', 'Humour',
]

const TAG_ALIASES = {
  'Scikit-Learn': ['scikit learn', 'sklearn'], 'Node.js': ['node js', 'nodejs'], "Kirchhoff's Laws": ['kirchhoff*'],
  'AC Circuits': ['ac circuits', 'alternating current'], 'DC Circuits': ['dc circuits', 'direct current'],
  'Op-Amps': ['op amp*', 'operational amplifier*'], 'RISC-V': ['risc v'], Interviews: ['interview*'],
  Resumes: ['resume*', 'résumé*'], Humour: ['humour', 'humor', 'funny'], Creativity: ['creativ*'],
  Semiconductors: ['semiconductor*'], Transistors: ['transistor*'], Habits: ['habit*'],
}

export const normalize = text =>
  ` ${String(text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[_\-–—/]+/g, ' ')
    .replace(/[^a-z0-9+#.' ]+/g, ' ')
    .replace(/(?<![a-z0-9])\.|\.(?![a-z0-9])/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const compile = phrase => {
  const words = normalize(phrase.replace(/\*$/, '')).trim()
  const body = escape(words) + (phrase.endsWith('*') ? '[a-z0-9]*' : '')
  return new RegExp(`(?<![a-z0-9+#])${body}(?![a-z0-9+#])`, 'g')
}

const ruleWeight = phrase => 1.5 + phrase.replace(/\*$/, '').trim().split(/\s+/).length * 0.75

const compiledRules = Object.entries(RULES).map(([key, phrases]) => ({
  key,
  matchers: phrases.map(p => {
    const [phrase, weight] = Array.isArray(p) ? p : [p, ruleWeight(p)]
    return { re: compile(phrase), weight }
  }),
}))

// Every subcategory also matches its own name, unless that name is shared or too generic.
const GENERIC = new Set(['mathematics', 'fundamentals', 'communication', 'branding', 'logic', 'c', 'go', 'automation', 'algebra'])
for (const category of TAXONOMY) {
  for (const sub of category.subs) {
    const key = `${category.name}/${sub}`
    let rule = compiledRules.find(r => r.key === key)
    if (!rule) compiledRules.push((rule = { key, matchers: [] }))
    if (!GENERIC.has(sub.toLowerCase())) rule.matchers.push({ re: compile(sub), weight: ruleWeight(sub) })
  }
}

const compiledCategories = Object.entries(CATEGORY_RULES).map(([name, phrases]) => ({
  name,
  matchers: phrases.map(p => ({ re: compile(p), weight: ruleWeight(p) * 0.6 })),
}))

const compiledTags = TAG_TERMS.map(tag => ({
  tag,
  res: (TAG_ALIASES[tag] ?? [tag]).map(compile),
}))

const countMatches = (re, text) => {
  re.lastIndex = 0
  let count = 0
  let first = -1
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (first === -1) first = m.index
    count++
  }
  return { count, first }
}

const scoreField = (matchers, fields) => {
  let total = 0
  for (const [field, text] of Object.entries(fields)) {
    if (!text.trim()) continue
    for (const { re, weight } of matchers) {
      const { count, first } = countMatches(re, text)
      if (!count) continue
      // Earlier in the title means closer to the book's main subject.
      const position = field === 'title' ? 1 + 0.35 * (1 - first / text.length) : 1
      total += weight * FIELD_WEIGHT[field] * Math.min(count, FIELD_CAP[field]) * position
    }
  }
  return total
}

const buildFields = info => ({
  title: normalize([info.title, info.subtitle, info.fileName].filter(Boolean).join(' ')),
  subject: normalize([info.subjects, info.keywords, info.description].flat().filter(Boolean).join(' ')),
  toc: normalize((info.toc ?? []).slice(0, 300).join(' ')),
  text: normalize(String(info.text ?? '').slice(0, 30000)),
})

const label = key => key.replace('/', ' › ')

export const extractTags = (info, exclude = []) => {
  const fields = buildFields(info)
  const skip = new Set(exclude.map(s => s.toLowerCase()))
  const tags = []
  for (const { tag, res } of compiledTags) {
    if (skip.has(tag.toLowerCase())) continue
    const strong = res.some(re => countMatches(re, fields.title + fields.subject + fields.toc).count)
    const inText = res.reduce((n, re) => n + countMatches(re, fields.text).count, 0)
    if (strong || inText >= 4) tags.push(tag)
  }
  return tags.slice(0, 10)
}

/**
 * info: { title, subtitle, fileName, subjects, keywords, description, toc: string[], text }
 * returns { category, subcategory, confidence, confident, suggestions: [{category, subcategory, score}], tags }
 */
export const classify = info => {
  const fields = buildFields(info)

  const categoryScores = new Map(
    compiledCategories.map(c => [c.name, scoreField(c.matchers, fields)]),
  )

  const scores = new Map()
  for (const rule of compiledRules) {
    const [category] = rule.key.split('/')
    const own = scoreField(rule.matchers, fields)
    if (own > 0) scores.set(rule.key, own + (categoryScores.get(category) ?? 0) * 0.35)
  }

  const context = fields.title + fields.subject
  const contextAll = context + fields.toc
  for (const rule of CONTEXT_RULES) {
    const haystack = rule.title ? fields.title : contextAll
    if (rule.all.every(re => re.test(haystack))) {
      scores.set(rule.key, (scores.get(rule.key) ?? 0) + rule.score * FIELD_WEIGHT.subject)
    }
  }

  // A clear category signal with no specific subject falls back to the category's default.
  for (const category of TAXONOMY) {
    const catScore = categoryScores.get(category.name) ?? 0
    if (catScore < MIN_SCORE * 2) continue
    const hasSub = [...scores.keys()].some(k => k.startsWith(`${category.name}/`))
    if (!hasSub) scores.set(category.defaultSub ? `${category.name}/${category.defaultSub}` : `${category.name}/`, catScore * 0.6)
  }

  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1])
  const [topKey, top = 0] = ranked[0] ?? []
  const second = ranked[1]?.[1] ?? 0
  const confidence = top > 0 ? top / (top + second) : 0
  const confident = top >= MIN_SCORE && (second === 0 || top / second >= MIN_LEAD)

  const toPlace = key => {
    const [category, subcategory] = key.split('/')
    return { category, subcategory: subcategory || null }
  }

  const suggestions = ranked.slice(0, 3).map(([key, score]) => ({ ...toPlace(key), label: label(key), score: Math.round(score) }))
  const place = confident && topKey ? toPlace(topKey) : { category: UNCATEGORISED, subcategory: null }
  const secondary = ranked.slice(1, 4).filter(([, s]) => s >= top * 0.4).map(([k]) => k.split('/')[1]).filter(Boolean)

  return {
    ...place,
    confident,
    confidence: Math.round(confidence * 100) / 100,
    suggestions,
    tags: [...new Set([...extractTags(info, [place.subcategory ?? '']), ...secondary])].slice(0, 10),
  }
}
