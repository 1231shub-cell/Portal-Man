export interface DailyQuizQuestion {
  q: string;
  options: [string, string, string, string];
  answerIndex: number; // 0..3
  subject: string;
  explanation: string;
}

export interface ClassSyllabusProfile {
  tier: 'preprimary' | 'primary_low' | 'primary_high' | 'middle' | 'secondary' | 'senior_secondary';
  classLabel: string;
  ageRange: string;
  syllabusFocus: string;
  difficultyRule: string;
}

export const CLASS_SYLLABUS_MAP: Record<string, ClassSyllabusProfile> = {
  Nursery: {
    tier: 'preprimary',
    classLabel: 'Nursery',
    ageRange: '3–4 years',
    syllabusFocus:
      'Basic colours, fruits, vegetables, domestic & wild animals, body parts, shapes, counting 1–10, simple A–Z letter recognition, good habits, and everyday objects.',
    difficultyRule: 'Ultra-simple 5–10 word questions with joyful, playful wording a 3–4 year old (with parent reading aloud) understands instantly. Zero complex vocabulary.',
  },
  LKG: {
    tier: 'preprimary',
    classLabel: 'LKG',
    ageRange: '4–5 years',
    syllabusFocus:
      'A–Z phonics, counting 1–20, simple shapes, colours, animals & their babies/homes, fruits, vegetables, seasons, body parts, days of the week, and basic Hindi/English words.',
    difficultyRule: 'Very short, cheerful questions suitable for 4–5 year olds. Simple 1–2 word options.',
  },
  UKG: {
    tier: 'preprimary',
    classLabel: 'UKG',
    ageRange: '5–6 years',
    syllabusFocus:
      'Simple addition/subtraction within 10, vowels (A,E,I,O,U), opposites, months of the year, Indian national symbols (flag, peacock, tiger, lotus), living vs non-living, sense organs, and simple GK.',
    difficultyRule: 'Easy, clear questions for 5–6 year olds. Strictly no multi-step math or difficult textbook terms.',
  },
  'Class 1': {
    tier: 'primary_low',
    classLabel: 'Class 1',
    ageRange: '6–7 years',
    syllabusFocus:
      'NCERT Class 1: 1-digit & easy 2-digit addition/subtraction, place value (tens/ones), nouns & opposites, EVS (my family, food, plants, animals, festivals, seasons, good manners), basic Indian GK.',
    difficultyRule: 'Strictly Class 1 NCERT level: short clear sentences, single-step easy math, everyday EVS facts.',
  },
  'Class 2': {
    tier: 'primary_low',
    classLabel: 'Class 2',
    ageRange: '7–8 years',
    syllabusFocus:
      'NCERT Class 2: 2-digit addition/subtraction, tables 2–5, time & calendar, English grammar basics (nouns, verbs, singular/plural), EVS (water, air, neighbourhood, transport, plants, animals), India GK.',
    difficultyRule: 'Strictly Class 2 NCERT level: friendly wording, basic arithmetic, elementary EVS and GK.',
  },
  'Class 3': {
    tier: 'primary_high',
    classLabel: 'Class 3',
    ageRange: '8–9 years',
    syllabusFocus:
      'NCERT Class 3: 3-digit arithmetic, simple multiplication/division, fractions basics, EVS (parts of plants, water cycle intro, food habits, states of India basics, safety), English grammar (adjectives, pronouns), GK.',
    difficultyRule: 'Strictly Class 3 NCERT level — neither babyish like Class 1 nor hard like Class 6.',
  },
  'Class 4': {
    tier: 'primary_high',
    classLabel: 'Class 4',
    ageRange: '9–10 years',
    syllabusFocus:
      'NCERT Class 4: Factors & multiples, perimeter basics, fractions, EVS/Science (photosynthesis intro, teeth & digestion, solar system, states of matter, landforms of India), English tenses, Indian GK.',
    difficultyRule: 'Strictly Class 4 NCERT level: conceptual yet accessible for 9–10 year olds.',
  },
  'Class 5': {
    tier: 'primary_high',
    classLabel: 'Class 5',
    ageRange: '10–11 years',
    syllabusFocus:
      'NCERT Class 5: Decimals, area & perimeter, angles, Science/EVS (seed dispersal, human skeletal/nervous basics, rocks & minerals, simple machines, conservation), Indian freedom fighters & geography, English grammar, GK.',
    difficultyRule: 'Strictly Class 5 NCERT level: clear school-textbook concepts plus fun GK.',
  },
  'Class 6': {
    tier: 'middle',
    classLabel: 'Class 6',
    ageRange: '11–12 years',
    syllabusFocus:
      'NCERT Class 6: Science (components of food, separation of substances, magnets, electricity & circuits, light & shadows, body movements), Maths (integers, ratio, algebra intro, geometry), Social Science (Indus Valley, Harappa, Earth motions, local government), English & India GK.',
    difficultyRule: 'Strictly Class 6 NCERT textbook & GK level — accurate, crisp, neither too elementary nor Class 9+.',
  },
  'Class 7': {
    tier: 'middle',
    classLabel: 'Class 7',
    ageRange: '12–13 years',
    syllabusFocus:
      'NCERT Class 7: Science (nutrition in plants/animals, acids-bases-salts, heat transfer, physical & chemical changes, respiration, blood circulation, light reflection), Maths (integers, exponents, triangles, percentages), Social Science (Delhi Sultanate, Mughals, atmosphere, democracy), English & GK.',
    difficultyRule: 'Strictly Class 7 NCERT syllabus & GK level.',
  },
  'Class 8': {
    tier: 'middle',
    classLabel: 'Class 8',
    ageRange: '13–14 years',
    syllabusFocus:
      'NCERT Class 8: Science (crop production, microorganisms, coal & petroleum, combustion & flame, cell structure, force & pressure, friction, sound, chemical effects of electric current, light), Maths (linear equations, quadrilaterals, squares & cubes, algebraic identities, mensuration), Social Science (1857 revolt, Indian Constitution, resources, judiciary), English & GK.',
    difficultyRule: 'Strictly Class 8 NCERT book & GK level — directly aligned to Class 8 chapters.',
  },
  'Class 9': {
    tier: 'secondary',
    classLabel: 'Class 9',
    ageRange: '14–15 years',
    syllabusFocus:
      'NCERT Class 9: Science (matter in surroundings, atoms & molecules, cell fundamental unit of life, tissues, motion & laws of motion, gravitation, work & energy, sound), Maths (number systems, polynomials, coordinate geometry, Euclid/lines & angles, Heron formula, surface areas), Social Science (French Revolution, Indian drainage/climate, constitutional design, poverty), GK & Current Affairs.',
    difficultyRule: 'Strictly Class 9 NCERT board-foundation level: crisp conceptual MCQs.',
  },
  'Class 10': {
    tier: 'secondary',
    classLabel: 'Class 10',
    ageRange: '15–16 years',
    syllabusFocus:
      'NCERT Class 10 Board Syllabus: Science (chemical reactions & equations, acids-bases-salts, metals & non-metals, carbon compounds, life processes, control & coordination, heredity, light reflection/refraction, electricity Ohm law, magnetic effects), Maths (real numbers, quadratic equations, AP, trigonometry, circles, probability), Social Science (Nationalism in India, federalism, globalization, agriculture), GK.',
    difficultyRule: 'Strictly Class 10 CBSE/NCERT Board exam MCQ level.',
  },
  'Class 11': {
    tier: 'senior_secondary',
    classLabel: 'Class 11',
    ageRange: '16–17 years',
    syllabusFocus:
      'NCERT Class 11 (balanced across Science, Commerce & Humanities + National GK): Units & measurements, kinematics, thermodynamics, periodic classification, chemical bonding, cell cycle/plant physiology, sets & sequences, Indian Constitution at work, Indian economic development, accounting principles, and ISRO/India GK.',
    difficultyRule: 'Strictly Class 11 NCERT senior-secondary level (mix of Physics/Chem/Bio/Maths/Commerce/Humanities fundamentals + GK so every Class 11 stream student enjoys it).',
  },
  'Class 12': {
    tier: 'senior_secondary',
    classLabel: 'Class 12',
    ageRange: '17–18 years',
    syllabusFocus:
      'NCERT Class 12 Board & CUET Foundation (balanced across Science, Commerce, Humanities & National GK): Electrostatics & current electricity, optics, solutions & electrochemistry, genetics & biotechnology, matrices & calculus basics, Indian history/polity/macroeconomics, business principles, and India/World GK.',
    difficultyRule: 'Strictly Class 12 NCERT & CUET-level MCQs across core Class 12 subjects and competitive GK.',
  },
};

export function getClassSyllabusProfile(studentClass: string): ClassSyllabusProfile {
  const clean = String(studentClass || '').trim();
  if (CLASS_SYLLABUS_MAP[clean]) return CLASS_SYLLABUS_MAP[clean];
  const lower = clean.toLowerCase().replace(/[.\-_]/g, ' ').replace(/\s+/g, ' ').trim();
  for (const [k, v] of Object.entries(CLASS_SYLLABUS_MAP)) {
    if (k.toLowerCase() === lower) return v;
  }
  if (lower.includes('nurs') || lower.includes('play') || lower === 'pg' || lower === 'nc') {
    return CLASS_SYLLABUS_MAP.Nursery;
  }
  if (lower.includes('lkg') || lower === 'l k g' || lower === 'kg 1' || lower === 'kg1') {
    return CLASS_SYLLABUS_MAP.LKG;
  }
  if (lower.includes('ukg') || lower === 'u k g' || lower === 'kg 2' || lower === 'kg2' || lower === 'kg') {
    return CLASS_SYLLABUS_MAP.UKG;
  }
  const numMatch = lower.match(/(?:class\s*)?(\d{1,2})(?:st|nd|rd|th)?\b/);
  if (numMatch) {
    const n = Number(numMatch[1]);
    if (n >= 1 && n <= 12) {
      return CLASS_SYLLABUS_MAP[`Class ${n}`];
    }
  }
  return CLASS_SYLLABUS_MAP['Class 6'];
}

// =============================================================================
// IST (Asia/Kolkata) STRICT CLOCK ENGINE FOR 7:00 PM – 11:00 PM DAILY QUIZ
// =============================================================================
export const QUIZ_OPEN_HOUR_IST = 19; // 7:00 PM IST
export const QUIZ_CLOSE_HOUR_IST = 23; // 11:00 PM IST

export interface IstClockInfo {
  dateKey: string; // YYYY-MM-DD in Asia/Kolkata
  prevDateKey: string; // Yesterday's YYYY-MM-DD in Asia/Kolkata
  hour: number; // 0..23
  minute: number; // 0..59
  second: number; // 0..59
  phase: 'before' | 'live' | 'closed';
  secondsUntilOpen: number;
  secondsUntilClose: number;
  formattedTimeIst: string;
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function getIstClockInfo(nowMs: number = Date.now()): IstClockInfo {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(nowMs));

  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }

  const year = Number(map.year || 2026);
  const month = Number(map.month || 1);
  const day = Number(map.day || 1);
  let hour = Number(map.hour || 0);
  if (hour === 24) hour = 0;
  const minute = Number(map.minute || 0);
  const second = Number(map.second || 0);

  const dateKey = `${year}-${pad2(month)}-${pad2(day)}`;
  const prevDateKey = shiftDateKey(dateKey, -1);

  const nowSecOfDay = hour * 3600 + minute * 60 + second;
  const openSecOfDay = QUIZ_OPEN_HOUR_IST * 3600;
  const closeSecOfDay = QUIZ_CLOSE_HOUR_IST * 3600;

  let phase: 'before' | 'live' | 'closed';
  let secondsUntilOpen = 0;
  let secondsUntilClose = 0;

  if (nowSecOfDay < openSecOfDay) {
    phase = 'before';
    secondsUntilOpen = openSecOfDay - nowSecOfDay;
  } else if (nowSecOfDay < closeSecOfDay) {
    phase = 'live';
    secondsUntilClose = closeSecOfDay - nowSecOfDay;
  } else {
    phase = 'closed';
    secondsUntilOpen = 24 * 3600 - nowSecOfDay + openSecOfDay;
  }

  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  const ampm = hour >= 12 ? 'PM' : 'AM';
  const formattedTimeIst = `${pad2(h12)}:${pad2(minute)}:${pad2(second)} ${ampm} IST`;

  return {
    dateKey,
    prevDateKey,
    hour,
    minute,
    second,
    phase,
    secondsUntilOpen,
    secondsUntilClose,
    formattedTimeIst,
  };
}

export function formatCountdownHms(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return `${pad2(h)}h : ${pad2(m)}m : ${pad2(s)}s`;
}

export function formatStopwatchSec(totalSec: number): string {
  const safe = Math.max(1, Math.round(totalSec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  if (m === 0) return `${s}s`;
  return `${m}m ${pad2(s)}s`;
}

export function formatDateKeyReadable(dateKey: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey;
  const [y, m, d] = dateKey.split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${pad2(d)} ${months[(m || 1) - 1] || 'Jan'} ${y}`;
}

// =============================================================================
// CURATED NCERT/CBSE + GK FALLBACK BANK (100% EXACT GRADE LEVEL PER TIER)
// Ensures every class gets 10 accurate, syllabus-matched daily questions even
// if AI servers are momentarily busy. Deterministically seeded by dateKey+class!
// =============================================================================
const FALLBACK_BANKS: Record<ClassSyllabusProfile['tier'], DailyQuizQuestion[]> = {
  preprimary: [
    { q: 'Which colour is a ripe banana? (पका हुआ केला किस रंग का होता है?)', options: ['Blue', 'Yellow', 'Black', 'Purple'], answerIndex: 1, subject: 'EVS', explanation: 'A ripe banana is bright yellow in colour.' },
    { q: 'Which animal is called the King of the Jungle?', options: ['Cow', 'Rabbit', 'Lion', 'Goat'], answerIndex: 2, subject: 'GK', explanation: 'The lion is known as the King of the Jungle.' },
    { q: 'How many fingers do we have on ONE hand?', options: ['3', '5', '8', '10'], answerIndex: 1, subject: 'Maths', explanation: 'We have 5 fingers (including the thumb) on one hand.' },
    { q: 'Which sense organ helps us to SEE things?', options: ['Eyes', 'Ears', 'Nose', 'Feet'], answerIndex: 0, subject: 'EVS', explanation: 'We see the colourful world around us with our eyes.' },
    { q: 'What comes right after the letter B?', options: ['A', 'C', 'D', 'E'], answerIndex: 1, subject: 'English', explanation: 'In the alphabet A, B, C — C comes right after B.' },
    { q: 'Which fruit is red and keeps the doctor away?', options: ['Apple', 'Potato', 'Onion', 'Brinjal'], answerIndex: 0, subject: 'EVS', explanation: 'An apple is a healthy red fruit.' },
    { q: 'How many wheels does a bicycle have?', options: ['1', '2', '4', '6'], answerIndex: 1, subject: 'GK', explanation: 'A bicycle has 2 wheels.' },
    { q: 'Which shape looks like a round ball or sun?', options: ['Square', 'Triangle', 'Circle', 'Rectangle'], answerIndex: 2, subject: 'Maths', explanation: 'A circle is completely round like a ball.' },
    { q: 'Which bird is the National Bird of India?', options: ['Crow', 'Sparrow', 'Peacock', 'Duck'], answerIndex: 2, subject: 'GK', explanation: 'The colourful peacock is India’s National Bird.' },
    { q: 'What is 2 + 1?', options: ['2', '3', '4', '5'], answerIndex: 1, subject: 'Maths', explanation: 'Counting 2 and 1 more makes 3.' },
    { q: 'Which animal gives us milk?', options: ['Cow', 'Tiger', 'Frog', 'Crow'], answerIndex: 0, subject: 'EVS', explanation: 'Cows and buffaloes give us healthy milk.' },
    { q: 'What do we see shining brightly in the sky during daytime?', options: ['Moon', 'Stars', 'Sun', 'Lamp'], answerIndex: 2, subject: 'EVS', explanation: 'The Sun shines during the day and gives us light and warmth.' },
    { q: 'Which vegetable is orange and loved by rabbits?', options: ['Carrot', 'Spinach', 'Cabbage', 'Peas'], answerIndex: 0, subject: 'EVS', explanation: 'Carrots are crunchy orange vegetables.' },
    { q: 'What is the opposite of BIG?', options: ['Tall', 'Small', 'Fast', 'Hot'], answerIndex: 1, subject: 'English', explanation: 'The opposite of big is small.' },
    { q: 'How many days are there in a week?', options: ['5', '6', '7', '10'], answerIndex: 2, subject: 'GK', explanation: 'There are 7 days in a week from Monday to Sunday.' },
    { q: 'Which animal says "Meow"?', options: ['Dog', 'Cat', 'Duck', 'Horse'], answerIndex: 1, subject: 'English', explanation: 'A cat makes the "Meow" sound.' },
  ],
  primary_low: [
    { q: 'What is 15 + 12?', options: ['25', '27', '28', '30'], answerIndex: 1, subject: 'Maths', explanation: '15 + 12 = 27.' },
    { q: 'How many vowels are there in the English alphabet?', options: ['3', '4', '5', '6'], answerIndex: 2, subject: 'English', explanation: 'There are 5 vowels: A, E, I, O, and U.' },
    { q: 'Which part of a plant grows under the soil?', options: ['Leaf', 'Flower', 'Root', 'Fruit'], answerIndex: 2, subject: 'EVS', explanation: 'Roots grow underground and absorb water for the plant.' },
    { q: 'What is the National Animal of India?', options: ['Elephant', 'Tiger', 'Deer', 'Bear'], answerIndex: 1, subject: 'GK', explanation: 'The Royal Bengal Tiger is the National Animal of India.' },
    { q: 'How many months are there in one year?', options: ['10', '11', '12', '14'], answerIndex: 2, subject: 'Maths', explanation: 'A year has 12 months from January to December.' },
    { q: 'Which festival is known as the Festival of Lights?', options: ['Holi', 'Diwali', 'Eid', 'Baisakhi'], answerIndex: 1, subject: 'EVS', explanation: 'Diwali is celebrated as the Festival of Lights.' },
    { q: 'What is 4 × 3?', options: ['7', '10', '12', '16'], answerIndex: 2, subject: 'Maths', explanation: '4 multiplied by 3 equals 12.' },
    { q: 'Which of these is a naming word (Noun)?', options: ['Run', 'Happy', 'School', 'Slowly'], answerIndex: 2, subject: 'English', explanation: 'School is the name of a place, so it is a noun.' },
    { q: 'Which gas do humans breathe IN to stay alive?', options: ['Smoke', 'Oxygen', 'Dust', 'Steam'], answerIndex: 1, subject: 'EVS', explanation: 'We breathe in fresh oxygen from the air.' },
    { q: 'What is the capital city of India?', options: ['Mumbai', 'Kolkata', 'New Delhi', 'Chennai'], answerIndex: 2, subject: 'GK', explanation: 'New Delhi is the capital of India.' },
    { q: 'How many sides does a triangle have?', options: ['2', '3', '4', '5'], answerIndex: 1, subject: 'Maths', explanation: 'A triangle always has 3 sides and 3 corners.' },
    { q: 'What is the plural of "Child"?', options: ['Childs', 'Children', 'Childes', 'Childrens'], answerIndex: 1, subject: 'English', explanation: 'The plural form of child is children.' },
    { q: 'Where does the Sun rise every morning?', options: ['West', 'North', 'East', 'South'], answerIndex: 2, subject: 'EVS', explanation: 'The Sun always rises in the East.' },
    { q: 'Which vehicle travels on railway tracks?', options: ['Bus', 'Boat', 'Train', 'Aeroplane'], answerIndex: 2, subject: 'EVS', explanation: 'A train runs on steel railway tracks.' },
    { q: 'What is 50 − 20?', options: ['20', '25', '30', '40'], answerIndex: 2, subject: 'Maths', explanation: '50 minus 20 equals 30.' },
    { q: 'Which is the National Flower of India?', options: ['Rose', 'Lotus', 'Sunflower', 'Marigold'], answerIndex: 1, subject: 'GK', explanation: 'Lotus is the National Flower of India.' },
  ],
  primary_high: [
    { q: 'Which process do green plants use to make their own food using sunlight?', options: ['Evaporation', 'Photosynthesis', 'Digestion', 'Condensation'], answerIndex: 1, subject: 'Science', explanation: 'Plants use sunlight, water, and carbon dioxide to make food through photosynthesis.' },
    { q: 'What is the perimeter of a square whose one side is 6 cm?', options: ['12 cm', '18 cm', '24 cm', '36 cm'], answerIndex: 2, subject: 'Maths', explanation: 'Perimeter of a square = 4 × side = 4 × 6 = 24 cm.' },
    { q: 'Which planet is known as the "Red Planet" in our Solar System?', options: ['Venus', 'Mars', 'Jupiter', 'Saturn'], answerIndex: 1, subject: 'Science', explanation: 'Mars looks reddish due to iron oxide (rust) on its surface.' },
    { q: 'Which is the longest river flowing in India?', options: ['Yamuna', 'Ganga', 'Kaveri', 'Narmada'], answerIndex: 1, subject: 'Social Studies', explanation: 'The Ganga is the longest river flowing through India.' },
    { q: 'Which vitamin do we get from early morning sunlight?', options: ['Vitamin A', 'Vitamin B', 'Vitamin C', 'Vitamin D'], answerIndex: 3, subject: 'Science', explanation: 'Sunlight helps our skin produce Vitamin D for strong bones.' },
    { q: 'What is 12 × 8?', options: ['84', '92', '96', '104'], answerIndex: 2, subject: 'Maths', explanation: '12 multiplied by 8 equals 96.' },
    { q: 'Choose the Adjective in the sentence: "The brave soldier saved the village."', options: ['soldier', 'saved', 'brave', 'village'], answerIndex: 2, subject: 'English', explanation: '"Brave" describes the noun soldier, making it an adjective.' },
    { q: 'How many states are there in India currently?', options: ['26', '28', '29', '30'], answerIndex: 1, subject: 'GK', explanation: 'India currently has 28 states and 8 Union Territories.' },
    { q: 'Which state of matter has a fixed shape and fixed volume?', options: ['Solid', 'Liquid', 'Gas', 'Vapour'], answerIndex: 0, subject: 'Science', explanation: 'Solids have tightly packed particles giving them a fixed shape and volume.' },
    { q: 'What is the value of 3/4 + 1/4?', options: ['1/2', '3/8', '1', '2'], answerIndex: 2, subject: 'Maths', explanation: '3/4 + 1/4 = 4/4 = 1.' },
    { q: 'Who wrote India’s National Anthem "Jana Gana Mana"?', options: ['Bankim Chandra Chatterjee', 'Rabindranath Tagore', 'Sarojini Naidu', 'Mahatma Gandhi'], answerIndex: 1, subject: 'GK', explanation: 'Nobel laureate Rabindranath Tagore composed Jana Gana Mana.' },
    { q: 'Which organ pumps blood to all parts of the human body?', options: ['Lungs', 'Brain', 'Heart', 'Stomach'], answerIndex: 2, subject: 'Science', explanation: 'The heart pumps oxygen-rich blood throughout our body.' },
    { q: 'An angle measuring exactly 90° is called a:', options: ['Acute angle', 'Right angle', 'Obtuse angle', 'Straight angle'], answerIndex: 1, subject: 'Maths', explanation: 'A 90-degree angle is called a right angle.' },
    { q: 'Which Indian city is famous as the "Pink City"?', options: ['Udaipur', 'Jaipur', 'Agra', 'Lucknow'], answerIndex: 1, subject: 'GK', explanation: 'Jaipur, the capital of Rajasthan, is known as the Pink City.' },
    { q: 'What is the LCM of 4 and 6?', options: ['8', '10', '12', '24'], answerIndex: 2, subject: 'Maths', explanation: 'The smallest common multiple of 4 and 6 is 12.' },
    { q: 'Which tiny pores on leaves help plants exchange gases?', options: ['Roots', 'Stomata', 'Petals', 'Seeds'], answerIndex: 1, subject: 'Science', explanation: 'Stomata are microscopic pores on leaves that allow gas exchange.' },
  ],
  middle: [
    { q: 'Which cell organelle is known as the "Powerhouse of the Cell"?', options: ['Nucleus', 'Ribosome', 'Mitochondria', 'Vacuole'], answerIndex: 2, subject: 'Science', explanation: 'Mitochondria generate ATP energy needed for cellular activities.' },
    { q: 'If 3x + 5 = 20, what is the value of x?', options: ['3', '4', '5', '6'], answerIndex: 2, subject: 'Maths', explanation: '3x = 20 − 5 = 15, so x = 15 / 3 = 5.' },
    { q: 'What is the SI unit of Force?', options: ['Joule', 'Newton', 'Pascal', 'Watt'], answerIndex: 1, subject: 'Science', explanation: 'Force is measured in Newtons (N), named after Sir Isaac Newton.' },
    { q: 'Who was the Chairman of the Drafting Committee of the Indian Constitution?', options: ['Dr. Rajendra Prasad', 'Dr. B. R. Ambedkar', 'Jawaharlal Nehru', 'Sardar Patel'], answerIndex: 1, subject: 'Social Science', explanation: 'Dr. B. R. Ambedkar chaired the Drafting Committee of the Indian Constitution.' },
    { q: 'Which gas is produced when a metal reacts with a dilute acid?', options: ['Oxygen', 'Carbon dioxide', 'Hydrogen', 'Nitrogen'], answerIndex: 2, subject: 'Science', explanation: 'Metals displace hydrogen gas (which burns with a pop sound) from dilute acids.' },
    { q: 'What is the sum of all interior angles of a quadrilateral?', options: ['180°', '270°', '360°', '540°'], answerIndex: 2, subject: 'Maths', explanation: 'A quadrilateral can be divided into two triangles: 2 × 180° = 360°.' },
    { q: 'Which microorganism is used in making curd from milk?', options: ['Rhizobium', 'Lactobacillus', 'Amoeba', 'Yeast'], answerIndex: 1, subject: 'Science', explanation: 'Lactobacillus bacteria multiply in milk and convert it into curd.' },
    { q: 'The Revolt of 1857 first broke out at which place?', options: ['Delhi', 'Kanpur', 'Meerut', 'Jhansi'], answerIndex: 2, subject: 'Social Science', explanation: 'The First War of Independence began at Meerut on 10 May 1857.' },
    { q: 'What is the square root of 144?', options: ['11', '12', '13', '14'], answerIndex: 1, subject: 'Maths', explanation: '12 × 12 = 144, so √144 = 12.' },
    { q: 'Which layer of Earth’s atmosphere contains the protective Ozone layer?', options: ['Troposphere', 'Stratosphere', 'Mesosphere', 'Thermosphere'], answerIndex: 1, subject: 'Social Science', explanation: 'The ozone layer lies in the stratosphere and absorbs harmful UV rays.' },
    { q: 'Which mirror is used as a rear-view mirror in vehicles to see a wider area?', options: ['Plane mirror', 'Concave mirror', 'Convex mirror', 'Cylindrical mirror'], answerIndex: 2, subject: 'Science', explanation: 'Convex mirrors form erect, diminished images providing a wider field of view.' },
    { q: 'Which Indian space agency launched Chandrayaan-3?', options: ['DRDO', 'ISRO', 'BARC', 'NASA'], answerIndex: 1, subject: 'GK', explanation: 'ISRO (Indian Space Research Organisation) successfully landed Chandrayaan-3 near the Moon’s south pole.' },
    { q: 'Pressure is defined as:', options: ['Force × Area', 'Force / Area', 'Mass × Acceleration', 'Work / Time'], answerIndex: 1, subject: 'Science', explanation: 'Pressure = Force per unit area (P = F / A), measured in Pascals.' },
    { q: 'What is the value of (a + b)²?', options: ['a² + b²', 'a² − 2ab + b²', 'a² + 2ab + b²', '2a + 2b'], answerIndex: 2, subject: 'Maths', explanation: 'Standard algebraic identity: (a + b)² = a² + 2ab + b².' },
    { q: 'Which metal is liquid at room temperature?', options: ['Sodium', 'Mercury', 'Aluminium', 'Copper'], answerIndex: 1, subject: 'Science', explanation: 'Mercury is the only metal that remains liquid at room temperature.' },
    { q: 'Which type of sentence is: "Please close the window."?', options: ['Interrogative', 'Exclamatory', 'Imperative', 'Declarative'], answerIndex: 2, subject: 'English', explanation: 'Sentences expressing requests or commands are imperative sentences.' },
  ],
  secondary: [
    { q: 'According to Ohm’s Law, at constant temperature, the relationship between V, I, and R is:', options: ['V = I / R', 'V = I × R', 'R = V × I', 'I = V × R'], answerIndex: 1, subject: 'Physics', explanation: 'Ohm’s law states V = IR, where V is potential difference, I is current, and R is resistance.' },
    { q: 'What is the pH value of a neutral solution like pure water at 25°C?', options: ['0', '5', '7', '14'], answerIndex: 2, subject: 'Chemistry', explanation: 'A pH of 7 indicates neutrality; <7 is acidic and >7 is basic.' },
    { q: 'In a right-angled triangle, what is the value of sin²θ + cos²θ?', options: ['0', '1', '2', 'tan θ'], answerIndex: 1, subject: 'Maths', explanation: 'By the fundamental trigonometric identity, sin²θ + cos²θ = 1 for all θ.' },
    { q: 'Which chamber of the human heart pumps oxygenated blood to the entire body via the aorta?', options: ['Right atrium', 'Left atrium', 'Right ventricle', 'Left ventricle'], answerIndex: 3, subject: 'Biology', explanation: 'The thick-walled left ventricle pumps oxygenated blood through the aorta.' },
    { q: 'Who led the Salt March (Dandi March) in 1930?', options: ['Subhas Chandra Bose', 'Mahatma Gandhi', 'Bhagat Singh', 'Bal Gangadhar Tilak'], answerIndex: 1, subject: 'History', explanation: 'Mahatma Gandhi marched 240 miles from Sabarmati Ashram to Dandi in 1930.' },
    { q: 'What is the chemical formula of Baking Soda?', options: ['Na₂CO₃', 'NaHCO₃', 'NaOH', 'CaOCl₂'], answerIndex: 1, subject: 'Chemistry', explanation: 'Baking soda is sodium hydrogen carbonate (NaHCO₃).' },
    { q: 'The SI unit of electric power is:', options: ['Volt', 'Ampere', 'Watt', 'Ohm'], answerIndex: 2, subject: 'Physics', explanation: 'Electric power P = VI is measured in Watts (W).' },
    { q: 'For the quadratic equation ax² + bx + c = 0, the roots are real and equal when the discriminant (b² − 4ac) is:', options: ['Greater than 0', 'Equal to 0', 'Less than 0', 'Equal to 1'], answerIndex: 1, subject: 'Maths', explanation: 'When D = b² − 4ac = 0, both roots are real and equal (−b/2a).' },
    { q: 'Which plant tissue transports food (sucrose) from leaves to other parts?', options: ['Xylem', 'Phloem', 'Epidermis', 'Parenchyma'], answerIndex: 1, subject: 'Biology', explanation: 'Phloem carries food via translocation, whereas xylem transports water and minerals.' },
    { q: 'Which Indian Article abolishes "Untouchability" in all its forms?', options: ['Article 14', 'Article 17', 'Article 21', 'Article 32'], answerIndex: 1, subject: 'Civics', explanation: 'Article 17 of the Indian Constitution abolishes untouchability.' },
    { q: 'The focal length of a spherical mirror with radius of curvature 20 cm is:', options: ['5 cm', '10 cm', '20 cm', '40 cm'], answerIndex: 1, subject: 'Physics', explanation: 'Focal length f = R / 2 = 20 / 2 = 10 cm.' },
    { q: 'Which gas is released during aerobic respiration along with water and ATP?', options: ['Oxygen', 'Nitrogen', 'Carbon dioxide', 'Methane'], answerIndex: 2, subject: 'Biology', explanation: 'Glucose breaks down with oxygen into CO₂, H₂O, and energy (ATP).' },
    { q: 'What is the probability of getting a head when tossing a fair coin once?', options: ['0', '1/4', '1/2', '1'], answerIndex: 2, subject: 'Maths', explanation: 'There is 1 favourable outcome out of 2 equally likely outcomes: 1/2.' },
    { q: 'Which soil type is best suited for growing cotton in the Deccan plateau?', options: ['Alluvial soil', 'Black (Regur) soil', 'Laterite soil', 'Arid soil'], answerIndex: 1, subject: 'Geography', explanation: 'Black cotton soil (Regur) retains moisture well and is ideal for cotton.' },
    { q: 'Which element has the atomic number 6 and forms the backbone of organic compounds?', options: ['Nitrogen', 'Oxygen', 'Carbon', 'Silicon'], answerIndex: 2, subject: 'Chemistry', explanation: 'Carbon (atomic number 6) exhibits tetravalency and catenation.' },
    { q: 'In an AP 5, 8, 11, 14, ..., what is the 10th term?', options: ['29', '32', '35', '38'], answerIndex: 1, subject: 'Maths', explanation: 'a₁₀ = a + 9d = 5 + 9(3) = 32.' },
  ],
  senior_secondary: [
    { q: 'What is the derivative of sin(x) with respect to x?', options: ['−cos(x)', 'cos(x)', 'tan(x)', '−sin(x)'], answerIndex: 1, subject: 'Maths', explanation: 'By standard calculus differentiation, d/dx [sin(x)] = cos(x).' },
    { q: 'Which law gives the direction of induced current in electromagnetic induction?', options: ['Coulomb’s Law', 'Lenz’s Law', 'Boyle’s Law', 'Snell’s Law'], answerIndex: 1, subject: 'Physics', explanation: 'Lenz’s law states that induced current opposes the change in magnetic flux causing it.' },
    { q: 'What is the hybridisation of carbon in methane (CH₄)?', options: ['sp', 'sp²', 'sp³', 'sp³d'], answerIndex: 2, subject: 'Chemistry', explanation: 'Carbon forms four sigma bonds in CH₄, giving tetrahedral sp³ hybridisation.' },
    { q: 'In DNA double helix, Adenine (A) always pairs with Thymine (T) through how many hydrogen bonds?', options: ['1', '2', '3', '4'], answerIndex: 1, subject: 'Biology', explanation: 'A=T forms 2 hydrogen bonds, while G≡C forms 3 hydrogen bonds.' },
    { q: 'Which institution is the Central Bank of India responsible for monetary policy?', options: ['SBI', 'SEBI', 'RBI', 'NABARD'], answerIndex: 2, subject: 'Economics', explanation: 'The Reserve Bank of India (RBI) regulates India’s currency and monetary policy.' },
    { q: 'According to the Double Entry System in Accountancy, every debit has a corresponding:', options: ['Asset', 'Credit', 'Liability', 'Profit'], answerIndex: 1, subject: 'Accountancy', explanation: 'Every financial transaction affects at least two accounts with equal debit and credit.' },
    { q: 'The dimensional formula of Work (or Energy) is:', options: ['[M L T⁻²]', '[M L² T⁻²]', '[M L² T⁻³]', '[M L⁻¹ T⁻²]'], answerIndex: 1, subject: 'Physics', explanation: 'Work = Force × Distance = [M L T⁻²][L] = [M L² T⁻²].' },
    { q: 'Which Constitutional Amendment lowered the voting age in India from 21 to 18 years?', options: ['42nd Amendment', '44th Amendment', '61st Amendment', '73rd Amendment'], answerIndex: 2, subject: 'Political Science', explanation: 'The 61st Constitutional Amendment Act (1988) reduced voting age to 18.' },
    { q: 'What is the value of log₁₀(1000)?', options: ['2', '3', '4', '10'], answerIndex: 1, subject: 'Maths', explanation: 'Since 10³ = 1000, log₁₀(1000) = 3.' },
    { q: 'Which phenomenon explains why optical fibres transmit light signals over long distances?', options: ['Diffraction', 'Total Internal Reflection', 'Polarisation', 'Dispersion'], answerIndex: 1, subject: 'Physics', explanation: 'Optical fibres guide light using repeated Total Internal Reflection.' },
    { q: 'What does GDP stand for in Macroeconomics?', options: ['Gross Domestic Product', 'General Development Plan', 'Global Debt Percentage', 'Gross Direct Profit'], answerIndex: 0, subject: 'Economics', explanation: 'GDP measures the total monetary value of final goods and services produced within a country.' },
    { q: 'Which enzyme is used as "molecular scissors" to cut DNA at specific sequences in biotechnology?', options: ['Ligase', 'Restriction endonuclease', 'Amylase', 'Lipase'], answerIndex: 1, subject: 'Biology', explanation: 'Restriction endonucleases recognize specific palindromic sequences and cleave DNA.' },
    { q: 'Which order of reaction has a half-life independent of initial concentration?', options: ['Zero order', 'First order', 'Second order', 'Third order'], answerIndex: 1, subject: 'Chemistry', explanation: 'For a first-order reaction, t₁/₂ = 0.693 / k, independent of initial concentration.' },
    { q: 'If A is a 2×2 identity matrix, what is the determinant |A|?', options: ['0', '1', '2', '4'], answerIndex: 1, subject: 'Maths', explanation: 'The determinant of any identity matrix is always 1.' },
    { q: 'Which Five-Year Plan in India was based on the Mahalanobis Model focusing on heavy industry?', options: ['First Plan', 'Second Plan', 'Fourth Plan', 'Fifth Plan'], answerIndex: 1, subject: 'Economics', explanation: 'The Second Five-Year Plan (1956–61) followed P. C. Mahalanobis’s industrialization model.' },
    { q: 'Who was the first Indian to win a Nobel Prize?', options: ['C. V. Raman', 'Rabindranath Tagore', 'Amartya Sen', 'Hargobind Khorana'], answerIndex: 1, subject: 'GK', explanation: 'Rabindranath Tagore won the Nobel Prize in Literature in 1913 for Gitanjali.' },
  ],
};

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function getFallbackDailyQuizQuestions(dateKey: string, studentClass: string): DailyQuizQuestion[] {
  const profile = getClassSyllabusProfile(studentClass);
  const pool = [...FALLBACK_BANKS[profile.tier]];
  // Deterministic Fisher-Yates shuffle seeded by dateKey + studentClass so every student in that class gets identical 10 questions
  let seed = hashSeed(`${dateKey}::${profile.classLabel}`);
  for (let i = pool.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, 10);
}
