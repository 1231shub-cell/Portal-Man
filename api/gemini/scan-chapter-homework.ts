import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const MODEL_NAME = 'gemini-4-hydrogen';

interface ReqLike {
  method?: string;
  body?: unknown;
}

interface ResLike {
  status: (code: number) => ResLike;
  json: (payload: unknown) => unknown;
}

const CHAPTER_HOMEWORK_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    chapterTitle: { type: Type.STRING },
    chapterSummary: { type: Type.STRING },
    mcqs: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          question: { type: Type.STRING },
          options: { type: Type.ARRAY, items: { type: Type.STRING } },
          correctOptionIndex: { type: Type.INTEGER },
          explanation: { type: Type.STRING },
        },
        required: ['question', 'options', 'correctOptionIndex', 'explanation'],
      },
    },
    fillInTheBlanks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          statement: { type: Type.STRING },
          answer: { type: Type.STRING },
        },
        required: ['statement', 'answer'],
      },
    },
    shortQuestions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          question: { type: Type.STRING },
          modelAnswer: { type: Type.STRING },
        },
        required: ['question', 'modelAnswer'],
      },
    },
    longQuestions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          question: { type: Type.STRING },
          keyPoints: { type: Type.STRING },
        },
        required: ['question', 'keyPoints'],
      },
    },
  },
  required: ['chapterTitle', 'chapterSummary', 'mcqs', 'fillInTheBlanks', 'shortQuestions', 'longQuestions'],
};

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
      res.status(500).json({ error: 'GEMINI_API_KEY is missing in Vercel Environment Variables. Please add it and redeploy.' });
      return;
    }

    const body = parseBody(req.body);
    const rawImages = Array.isArray(body.images) ? body.images : [];
    if (rawImages.length === 0) {
      res.status(400).json({ error: 'Please upload at least 1 textbook page photo to scan.' });
      return;
    }
    if (rawImages.length > 6) {
      res.status(400).json({ error: 'Please upload up to 6 chapter pages at a time.' });
      return;
    }

    const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
    for (const img of rawImages) {
      const rec = img as Record<string, unknown>;
      const mimeType = String(rec?.mimeType || 'image/jpeg').trim();
      const data = String(rec?.data || '').replace(/^data:[^;]+;base64,/, '').trim();
      if (!data || !mimeType.startsWith('image/')) continue;
      imageParts.push({ inlineData: { mimeType, data } });
    }

    if (imageParts.length === 0) {
      res.status(400).json({ error: 'No valid image photos were received. Please retry uploading clear page photos.' });
      return;
    }

    const rawLang = String(body.language || 'Both').trim().toLowerCase();
    const hwLang: 'English' | 'Hindi' | 'Both' =
      rawLang === 'hindi' ? 'Hindi' : rawLang === 'english' ? 'English' : 'Both';
    const className = String(body.className || 'School Student').trim().slice(0, 60);
    const subject = String(body.subject || 'General').trim().slice(0, 60);
    const customInstruction = String(body.customInstruction || '').trim().slice(0, 400);

    const includeMcqs = body.includeMcqs !== false;
    const includeFillBlanks = body.includeFillBlanks !== false;
    const includeShortAnswers = body.includeShortAnswers !== false;
    const includeLongAnswers = body.includeLongAnswers !== false;

    const langDirective =
      hwLang === 'Hindi'
        ? 'Write EVERYTHING in clear, pure, natural school-level Hindi (Devanagari script).'
        : hwLang === 'English'
          ? 'Write EVERYTHING in clear, natural school-level Indian English.'
          : 'Write EVERYTHING in BILINGUAL format (English + Hindi together), e.g. "What is photosynthesis? (प्रकाश संश्लेषण क्या है?)".';

    const sectionCounts = [
      includeMcqs ? '- mcqs: Generate 5 to 6 exam-relevant MCQs with 4 distinct options each.' : '- mcqs: [].',
      includeFillBlanks ? '- fillInTheBlanks: Generate 4 Fill in the Blanks using ______.' : '- fillInTheBlanks: [].',
      includeShortAnswers ? '- shortQuestions: Generate 4 to 5 important Short Answer questions.' : '- shortQuestions: [].',
      includeLongAnswers ? '- longQuestions: Generate 2 to 3 important Long Answer questions.' : '- longQuestions: [].',
    ].join('\n');

    const promptText = `You are an expert Indian school teacher & exam question-paper designer.
Carefully read ALL ${imageParts.length} uploaded textbook/chapter page photo(s) below.

TARGET CLASS: ${className}
SUBJECT: ${subject}
OUTPUT LANGUAGE MODE: ${hwLang}
${customInstruction ? `TEACHER SPECIAL NOTE: ${customInstruction}` : ''}

YOUR TASK:
1. Read all headings, paragraphs, definitions, formulas, examples, diagrams, and exercises across the uploaded pages.
2. Combine them with strong NCERT/CBSE Indian school exam knowledge for ${className} (${subject}) to create high-value homework.
3. Match difficulty strictly to ${className}.
4. LANGUAGE RULE: ${langDirective}

SECTIONS TO GENERATE:
${sectionCounts}

Return valid JSON matching the exact schema. Do NOT include question numbers or A/B/C/D prefixes inside the strings.`;

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents: { parts: [...imageParts, { text: promptText }] },
      config: {
        systemInstruction:
          'You are a senior Indian school curriculum educator. Accurately read textbook photos and design structured student homework with accurate teacher answer keys.',
        responseMimeType: 'application/json',
        responseSchema: CHAPTER_HOMEWORK_SCHEMA,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const rawText = (response.text || '').trim();
    if (!rawText) {
      res.status(502).json({ error: 'AI could not extract questions from these photos. Please upload clearer photos and retry.' });
      return;
    }

    const homework = JSON.parse(rawText);
    res.status(200).json({ ok: true, language: hwLang, pagesScanned: imageParts.length, homework });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to scan chapter pages.';
    console.error('Vercel Chapter Scanner error:', message);
    const statusCode =
      message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
        ? 429
        : message.includes('API_KEY') || message.includes('403')
          ? 403
          : 500;
    res.status(statusCode).json({ error: message });
  }
}
