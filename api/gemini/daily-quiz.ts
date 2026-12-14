import { GoogleGenAI, ThinkingLevel, Type, type GenerateContentResponse } from '@google/genai';

const MODEL_NAME = 'gemini-4-hydrogen';
const FALLBACK_MODEL_NAME = 'gemini-3.5-flash-lite';

interface ReqLike {
  method?: string;
  body?: unknown;
}

interface ResLike {
  status: (code: number) => ResLike;
  json: (payload: unknown) => unknown;
  setHeader: (name: string, value: string) => unknown;
}

interface DailyQuizQuestion {
  q: string;
  options: [string, string, string, string];
  answerIndex: number;
  subject: string;
  explanation: string;
}

const DAILY_QUIZ_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    questions: {
      type: Type.ARRAY,
      description: 'Exactly 10 multiple-choice questions strictly matched to the requested Indian school class NCERT/CBSE syllabus and age-appropriate GK.',
      items: {
        type: Type.OBJECT,
        properties: {
          q: { type: Type.STRING },
          options: { type: Type.ARRAY, items: { type: Type.STRING } },
          answerIndex: { type: Type.INTEGER },
          subject: { type: Type.STRING },
          explanation: { type: Type.STRING },
        },
        required: ['q', 'options', 'answerIndex', 'subject', 'explanation'],
      },
    },
  },
  required: ['questions'],
};

const SYLLABUS_PROFILES: Record<string, { age: string; focus: string; rule: string }> = {
  Nursery: {
    age: '3–4 years',
    focus: 'Basic colours, fruits, vegetables, domestic/wild animals, body parts, shapes, counting 1–10, A–Z recognition, good habits.',
    rule: 'Ultra-simple 5–10 word joyful questions a 3–4 year old understands immediately.',
  },
  LKG: {
    age: '4–5 years',
    focus: 'A–Z phonics, counting 1–20, shapes, colours, animals & babies, fruits, vegetables, seasons, days of the week.',
    rule: 'Very short, cheerful questions with simple 1–2 word options.',
  },
  UKG: {
    age: '5–6 years',
    focus: 'Addition/subtraction within 10, vowels, opposites, months, Indian national symbols, living vs non-living, sense organs.',
    rule: 'Easy, clear questions for 5–6 year olds. No multi-step math.',
  },
  'Class 1': {
    age: '6–7 years',
    focus: 'NCERT Class 1: 1-digit/easy 2-digit add/sub, tens & ones, nouns & opposites, EVS (family, food, plants, animals, festivals, seasons), India GK.',
    rule: 'Strictly Class 1 NCERT level: short sentences, single-step easy math, everyday EVS.',
  },
  'Class 2': {
    age: '7–8 years',
    focus: 'NCERT Class 2: 2-digit add/sub, tables 2–5, time & calendar, basic nouns/verbs/plurals, EVS (water, air, transport, plants, animals), India GK.',
    rule: 'Strictly Class 2 NCERT level: friendly wording and elementary EVS/GK.',
  },
  'Class 3': {
    age: '8–9 years',
    focus: 'NCERT Class 3: 3-digit arithmetic, simple multiply/divide, fractions intro, EVS (plant parts, water cycle intro, food habits, states of India), English adjectives/pronouns, GK.',
    rule: 'Strictly Class 3 NCERT level.',
  },
  'Class 4': {
    age: '9–10 years',
    focus: 'NCERT Class 4: Factors & multiples, perimeter, fractions, Science/EVS (photosynthesis intro, digestion, solar system, states of matter, landforms), English tenses, GK.',
    rule: 'Strictly Class 4 NCERT level.',
  },
  'Class 5': {
    age: '10–11 years',
    focus: 'NCERT Class 5: Decimals, area & perimeter, angles, Science (seed dispersal, human organs, rocks, simple machines, conservation), Indian freedom fighters & geography, GK.',
    rule: 'Strictly Class 5 NCERT level.',
  },
  'Class 6': {
    age: '11–12 years',
    focus: 'NCERT Class 6: Science (food components, separation, magnets, circuits, light & shadows, body movements), Maths (integers, ratio, algebra intro, geometry), History/Civics/Geo, GK.',
    rule: 'Strictly Class 6 NCERT textbook & GK level.',
  },
  'Class 7': {
    age: '12–13 years',
    focus: 'NCERT Class 7: Science (nutrition, acids-bases-salts, heat, physical/chemical changes, respiration, blood circulation, light), Maths (integers, exponents, triangles, percentages), Social Science, GK.',
    rule: 'Strictly Class 7 NCERT syllabus & GK level.',
  },
  'Class 8': {
    age: '13–14 years',
    focus: 'NCERT Class 8: Science (crops, microorganisms, coal/petroleum, combustion, cell structure, force & pressure, friction, sound, electricity, light), Maths (linear equations, squares/cubes, identities, mensuration), Social Science (1857, Constitution, resources), GK.',
    rule: 'Strictly Class 8 NCERT book & GK level.',
  },
  'Class 9': {
    age: '14–15 years',
    focus: 'NCERT Class 9: Science (matter, atoms & molecules, cell, tissues, motion & laws of motion, gravitation, work & energy, sound), Maths (number systems, polynomials, coordinate geometry, lines & angles, Heron formula), Social Science, GK.',
    rule: 'Strictly Class 9 NCERT level.',
  },
  'Class 10': {
    age: '15–16 years',
    focus: 'NCERT Class 10 Board: Science (chemical reactions, acids-bases, metals, carbon compounds, life processes, heredity, light, Ohm law, magnetism), Maths (real numbers, quadratics, AP, trigonometry, circles, probability), Social Science, GK.',
    rule: 'Strictly Class 10 CBSE/NCERT Board exam MCQ level.',
  },
  'Class 11': {
    age: '16–17 years',
    focus: 'NCERT Class 11 (balanced across Science, Commerce, Humanities + National GK): Units, kinematics, thermodynamics, periodic table, chemical bonding, cell cycle, sets/sequences, Constitution, Indian economy, accountancy basics, ISRO/India GK.',
    rule: 'Strictly Class 11 NCERT senior-secondary level across streams + GK.',
  },
  'Class 12': {
    age: '17–18 years',
    focus: 'NCERT Class 12 Board & CUET (balanced across Science, Commerce, Humanities + GK): Electrostatics, current electricity, optics, solutions, electrochemistry, genetics, biotech, matrices/calculus basics, macroeconomics, Indian history/polity, GK.',
    rule: 'Strictly Class 12 NCERT & CUET level MCQs.',
  },
};

const quizCache = new Map<string, { questions: DailyQuizQuestion[]; cachedAt: number }>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseBody(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Buffer.isBuffer(raw)) return raw as Record<string, unknown>;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const p = JSON.parse(raw);
      if (p && typeof p === 'object') return p as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return {};
}

function sanitizeQuestions(rawList: unknown): DailyQuizQuestion[] | null {
  if (!Array.isArray(rawList) || rawList.length < 10) return null;
  const out: DailyQuizQuestion[] = [];
  for (const item of rawList.slice(0, 10)) {
    if (!item || typeof item !== 'object') return null;
    const rec = item as Record<string, unknown>;
    const q = String(rec.q || '').trim().slice(0, 320);
    const rawOpts = Array.isArray(rec.options) ? rec.options : [];
    const opts = rawOpts.slice(0, 4).map((o) => String(o || '').trim().slice(0, 120));
    const answerIndex = Number(rec.answerIndex);
    const subject = String(rec.subject || 'General').trim().slice(0, 40) || 'General';
    const explanation = String(rec.explanation || '').trim().slice(0, 260) || 'Keep up the great learning!';
    if (!q || opts.length !== 4 || opts.some((o) => !o) || !Number.isInteger(answerIndex) || answerIndex < 0 || answerIndex > 3) {
      return null;
    }
    out.push({ q, options: [opts[0], opts[1], opts[2], opts[3]], answerIndex, subject, explanation });
  }
  return out.length === 10 ? out : null;
}

export default async function handler(req: ReqLike, res: ResLike) {
  if (req.method === 'OPTIONS') {
    res.status(200).json({ ok: true });
    return;
  }
  if (req.method && req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(500).json({ error: 'GEMINI_API_KEY is missing in environment variables.' });
      return;
    }

    const body = parseBody(req.body);
    const rawClass = String(body.studentClass || 'Class 6').trim().slice(0, 30);
    const matchedKey =
      Object.keys(SYLLABUS_PROFILES).find((k) => k.toLowerCase() === rawClass.toLowerCase()) || 'Class 6';
    const profile = SYLLABUS_PROFILES[matchedKey];

    const rawDate = String(body.dateKey || '').trim();
    const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : new Date().toISOString().slice(0, 10);

    const cacheKey = `${dateKey}::${matchedKey}`;
    const cached = quizCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < 24 * 60 * 60 * 1000) {
      res.status(200).json({
        ok: true,
        cached: true,
        dateKey,
        studentClass: matchedKey,
        generatedBy: 'ai',
        questions: cached.questions,
      });
      return;
    }

    const prompt = `Create today's official 10-question Daily School Quiz for Indian CBSE/NCERT school students.

DATE: ${dateKey}
TARGET CLASS: ${matchedKey} (Age group: ${profile.age})
EXACT NCERT/CBSE SYLLABUS SCOPE:
${profile.focus}

STRICT DIFFICULTY RULE (CRITICAL):
${profile.rule}

COMPOSITION:
- 7 questions directly from ${matchedKey} NCERT/CBSE textbooks & core subjects.
- 3 questions from age-appropriate Indian & World General Knowledge suitable strictly for ${matchedKey}.
- NEVER ask questions meant for higher classes or too easy/babyish for ${matchedKey}.
- Every question MUST have 100% factually verified, unambiguous correct answer and 4 distinct options (no "A)" prefix, no "1." prefix).
- Vary the topic mix freshly for date ${dateKey}.`;

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const attempts = [
      { model: MODEL_NAME, useThinkingLow: true },
      { model: FALLBACK_MODEL_NAME, useThinkingLow: false },
    ];
    let questions: DailyQuizQuestion[] | null = null;
    let lastErr: unknown = new Error('Quiz generation failed.');

    for (let i = 0; i < attempts.length; i++) {
      if (i > 0) await sleep(400);
      const step = attempts[i];
      try {
        const response: GenerateContentResponse = await ai.models.generateContent({
          model: step.model,
          contents: prompt,
          config: {
            systemInstruction:
              'You are a senior Indian NCERT/CBSE curriculum expert creating daily class-exact 10-question MCQ quizzes for Nursery to Class 12. Return strictly valid JSON matching the schema with 100% factually accurate answers.',
            responseMimeType: 'application/json',
            responseSchema: DAILY_QUIZ_SCHEMA,
            ...(step.useThinkingLow ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
          },
        });
        const rawText = (response.text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
        const parsed = JSON.parse(rawText) as { questions?: unknown };
        const clean = sanitizeQuestions(parsed?.questions);
        if (clean) {
          questions = clean;
          break;
        }
        throw new Error('Invalid MCQ payload returned by AI');
      } catch (err) {
        lastErr = err;
      }
    }

    if (!questions) {
      throw lastErr;
    }

    if (quizCache.size >= 80) {
      const oldestKey = quizCache.keys().next().value;
      if (oldestKey) quizCache.delete(oldestKey);
    }
    quizCache.set(cacheKey, { questions, cachedAt: Date.now() });

    res.status(200).json({
      ok: true,
      cached: false,
      dateKey,
      studentClass: matchedKey,
      generatedBy: 'ai',
      questions,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('Vercel Daily Quiz error:', msg);
    res.status(503).json({ error: 'Quiz AI service temporarily busy.', retryable: true });
  }
}
