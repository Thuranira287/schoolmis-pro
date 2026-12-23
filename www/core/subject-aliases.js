const ALIASES = {
  // Sciences
  chem: 'Chemistry',
  chemistry: 'Chemistry',
  bio: 'Biology',
  biology: 'Biology',
  phy: 'Physics',
  physics: 'Physics',
  'gen sci': 'General Science',
  'general science': 'General Science',
  'int sci': 'Integrated Science',
  'integrated science': 'Integrated Science',
  'sci & tech': 'Science and Technology',
  'science and technology': 'Science and Technology',
  // Languages
  eng: 'English',
  english: 'English',
  kis: 'Kiswahili (or Kenyan Sign Language)',
  kiswahili: 'Kiswahili (or Kenyan Sign Language)',
  'eng lit': 'Literature in English',
  'literature in english': 'Literature in English',
  // Maths
  math: 'Mathematics',
  maths: 'Mathematics',
  mathematics: 'Mathematics',
  'adv math': 'Advanced Mathematics',
  'advanced mathematics': 'Advanced Mathematics',
  // Applied / technical
  agr: 'Agriculture',
  agri: 'Agriculture',
  agriculture: 'Agriculture',
  'agr 1': 'Agriculture',
  'agr i': 'Agriculture',
  'agri and nutrition': 'Agriculture and Nutrition',
  'agriculture and nutrition': 'Agriculture and Nutrition',
  bus: 'Business Studies',
  business: 'Business Studies',
  'business studies': 'Business Studies',
  'comp stud': 'Computer Studies',
  'computer studies': 'Computer Studies',
  'home sci': 'Home Science',
  'home science': 'Home Science',
  // Humanities
  geo: 'Geography',
  geography: 'Geography',
  hist: 'History and Citizenship',
  history: 'History and Citizenship',
  'history and citizenship': 'History and Citizenship',
  cre: 'Christian Religious Education',
  ire: 'Islamic Religious Education',
  hre: 'Hindu Religious Education',
  // Arts / PE
  pe: 'Physical Education',
  'phys ed': 'Physical Education',
  'physical education': 'Physical Education',
  music: 'Music',
  'fine art': 'Fine Art',
  // Core / activities (primary/junior short forms)
  'env act': 'Environmental Activities',
  'environmental activities': 'Environmental Activities',
  'creative act': 'Creative Activities',
  'creative activities': 'Creative Activities',
  'math act': 'Mathematical Activities',
  'mathematical activities': 'Mathematical Activities',
  'eng act': 'English Language Activities',
  'english language activities': 'English Language Activities',
  'social studies': 'Social Studies',
  'pre-technical studies': 'Pre-Technical Studies',
  'pre technical': 'Pre-Technical Studies',
  'creative arts and sports': 'Creative Arts and Sports',
  'community service learning': 'Community Service Learning',
  csl: 'Community Service Learning'
};

/** Normalize */
export function canonicalSubject(raw) {
  const cleaned = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return cleaned;
  const key = cleaned.toLowerCase();
  if (ALIASES[key]) return ALIASES[key];
  const stripped = key.replace(/\s*[ivx\d]+$/i, '').trim();
  if (stripped !== key && ALIASES[stripped]) return ALIASES[stripped];
  return cleaned;
}

export function subjectsMatch(a, b) {
  return canonicalSubject(a).toLowerCase() === canonicalSubject(b).toLowerCase();
}
