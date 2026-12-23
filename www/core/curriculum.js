export const SCHOOL_LEVELS = {
  LOWER_PRIMARY: 'lower_primary',
  UPPER_PRIMARY: 'upper_primary',
  JUNIOR: 'junior',
  SENIOR: 'senior'
};

export const GRADES = {
  lower_primary: [1, 2, 3],
  upper_primary: [4, 5, 6],
  junior: [7, 8, 9],
  senior: [10, 11, 12]
};

// LOWER PRIMARY (Grades 1-3):
export const LOWER_PRIMARY_SUBJECTS = [
  'English Language Activities',
  'Kiswahili Language Activities (or Kenyan Sign Language)',
  'Mathematical Activities',
  'Environmental Activities',
  'Religious Education Activities (CRE / IRE / HRE)',
  'Creative Activities',
  'Indigenous Language Activities'
];


// UPPER PRIMARY (Grades 4-6)
export const UPPER_PRIMARY_SUBJECTS = [
  'English',
  'Kiswahili (or Kenyan Sign Language)',
  'Mathematics',
  'Science and Technology',
  'Social Studies',
  'Agriculture and Nutrition',
  'Creative Arts and Sports',
  'Religious Education (CRE / IRE / HRE)'
];

// JUNIOR SCHOOL (Grades 7-9)
export const JUNIOR_SCHOOL_SUBJECTS = [
  'English',
  'Kiswahili (or Kenyan Sign Language)',
  'Mathematics',
  'Integrated Science',
  'Social Studies',
  'Pre-Technical Studies',
  'Agriculture and Nutrition',
  'Creative Arts and Sports',
  'Religious Education (CRE / IRE / HRE)'
];

// SENIOR SCHOOL:
export const SENIOR_SCHOOL_COMPULSORY = [
  'English',
  'Kiswahili (or Kenyan Sign Language)',
  'Mathematics',
  'Community Service Learning'
];

// SENIOR SCHOOL:
export const SENIOR_SCHOOL_PATHWAYS = {
  STEM: {
    label: 'Science, Technology, Engineering & Mathematics (STEM)',
    electives: [
      'Advanced Mathematics', 'Biology', 'Chemistry', 'Physics', 'General Science',
      'Agriculture', 'Computer Studies', 'Home Science', 'Drawing and Design',
      'Aviation Technology', 'Building and Construction', 'Electrical Technology',
      'Metal Technology', 'Power Mechanics', 'Wood Technology', 'Media Technology',
      'Marine and Fisheries Technology'
    ]
  },
  SOCIAL_SCIENCES: {
    label: 'Social Sciences',
    electives: [
      'Geography', 'History and Citizenship', 'Business Studies',
      'Christian Religious Education', 'Islamic Religious Education',
      'Hindu Religious Education', 'Literature in English', 'Fasihi ya Kiswahili',
      'French', 'German', 'Arabic', 'Mandarin', 'Indigenous Languages'
    ]
  },
  ARTS_SPORTS_SCIENCE: {
    label: 'Arts & Sports Science',
    electives: [
      'Music', 'Fine Art', 'Theatre and Film', 'Physical Education',
      'Sports Science', 'Dance'
    ]
  }
};

const COMPULSORY_BY_LEVEL = {
  lower_primary: LOWER_PRIMARY_SUBJECTS,
  upper_primary: UPPER_PRIMARY_SUBJECTS,
  junior: JUNIOR_SCHOOL_SUBJECTS
};

export function subjectsFor(level, pathwayKey = null) {
  if (COMPULSORY_BY_LEVEL[level]) {
    return { compulsory: COMPULSORY_BY_LEVEL[level], electives: [] };
  }
  if (level === SCHOOL_LEVELS.SENIOR) {
    const pathway = pathwayKey && SENIOR_SCHOOL_PATHWAYS[pathwayKey];
    return {
      compulsory: SENIOR_SCHOOL_COMPULSORY,
      electives: pathway ? pathway.electives : [],
      pathway: pathway ? pathway.label : null
    };
  }
  throw new Error(`Unknown school level "${level}".`);
}

export function subjectsForStudent(student) {
  const level = student.level || levelForGrade(student.grade);
  if (COMPULSORY_BY_LEVEL[level]) return [...COMPULSORY_BY_LEVEL[level]];
  if (level === SCHOOL_LEVELS.SENIOR) {
    return [...SENIOR_SCHOOL_COMPULSORY, ...(student.electives || [])];
  }
  throw new Error(`Unknown school level "${level}".`);
}

export function levelForGrade(grade) {
  for (const [level, grades] of Object.entries(GRADES)) {
    if (grades.includes(grade)) return level;
  }
  throw new Error(`Grade ${grade} is outside Lower Primary (1-3) / Upper Primary (4-6) / Junior (7-9) / Senior (10-12) School.`);
}

export function classLabel(studentOrParts) {
  const grade = studentOrParts?.grade;
  const stream = String(studentOrParts?.class || studentOrParts?.stream || '').trim();
  if (grade != null && grade !== '' && stream) {
    const streamLower = stream.toLowerCase();
    if (streamLower.includes('grade') || streamLower.startsWith(String(grade))) return stream;
    return `Grade ${grade} - ${stream}`;
  }
  if (grade != null && grade !== '') return `Grade ${grade}`;
  return stream || '—';
}

export function classGroupKey(student) {
  return `${student.grade ?? ''}::${String(student.class || '').trim().toLowerCase()}`;
}
