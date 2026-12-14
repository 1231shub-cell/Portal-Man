import { GoogleGenAI, ThinkingLevel, Type, type GenerateContentResponse } from '@google/genai';

const MODEL_NAME = 'gemini-3.5-flash-lite';
const FALLBACK_MODEL_NAME = 'gemini-4-hydrogen';
let primaryModelCooldownUntil = 0;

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return 'Unknown AI error';
  }
}

function isTransientAiError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('500') ||
    lower.includes('502') ||
    lower.includes('504') ||
    lower.includes('internal') ||
    lower.includes('deadline_exceeded') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('fetch failed')
  );
}

function parseAiJson<T = unknown>(rawText: string): T {
  const stripped = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(stripped) as T;
}

function buildFriendlyApiError(rawMessage: string): { statusCode: number; error: string; retryable: boolean } {
  const lower = rawMessage.toLowerCase();
  if (
    lower.includes('api_key') ||
    lower.includes('api key') ||
    lower.includes('permission_denied') ||
    lower.includes('403')
  ) {
    return {
      statusCode: 403,
      error: 'AI service key mein dikkat hai. Kripya school admin se GEMINI_API_KEY check karwayein.',
      retryable: false,
    };
  }
  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return {
      statusCode: 429,
      error: 'Abhi AI service par zyada requests aa rahi hain. Kripya 10 second ruk kar dobara scan karein.',
      retryable: true,
    };
  }
  if (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('502') ||
    lower.includes('504') ||
    lower.includes('deadline')
  ) {
    return {
      statusCode: 503,
      error: 'AI server par abhi thoda zyada load hai. 5 second baad dobara scan karein — jaldi ban jayega.',
      retryable: true,
    };
  }
  return {
    statusCode: 500,
    error: 'Chapter pages scan karne mein thodi dikkat aayi. Kripya dobara try karein.',
    retryable: true,
  };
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

    const primaryCoolingDown = Date.now() < primaryModelCooldownUntil;
    const attempts = primaryCoolingDown
      ? [
          { model: FALLBACK_MODEL_NAME, useThinkingLow: true, delayBeforeMs: 0 },
          { model: MODEL_NAME, useThinkingLow: false, delayBeforeMs: 350 },
          { model: MODEL_NAME, useThinkingLow: false, delayBeforeMs: 900 },
        ]
      : [
          { model: MODEL_NAME, useThinkingLow: false, delayBeforeMs: 0 },
          { model: MODEL_NAME, useThinkingLow: false, delayBeforeMs: 350 },
          { model: FALLBACK_MODEL_NAME, useThinkingLow: true, delayBeforeMs: 700 },
        ];

    let homework: unknown = null;
    let lastErr: unknown = new Error('AI service temporarily unavailable.');

    for (let i = 0; i < attempts.length; i++) {
      const step = attempts[i];
      if (step.delayBeforeMs > 0) await sleep(step.delayBeforeMs);
      try {
        const response: GenerateContentResponse = await ai.models.generateContent({
          model: step.model,
          contents: { parts: [...imageParts, { text: promptText }] },
          config: {
            systemInstruction:
              'You are a senior Indian school curriculum educator. Accurately read textbook photos and design structured student homework with accurate teacher answer keys.',
            responseMimeType: 'application/json',
            responseSchema: CHAPTER_HOMEWORK_SCHEMA,
            ...(step.useThinkingLow ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
          },
        });
        const rawText = (response.text || '').trim();
        if (!rawText) throw new Error('Empty AI response');
        homework = parseAiJson(rawText);
        break;
      } catch (err: unknown) {
        lastErr = err;
        const msg = extractErrorMessage(err);
        if (step.model === MODEL_NAME && isTransientAiError(msg)) {
          primaryModelCooldownUntil = Date.now() + 90_000;
        }
        const isLast = i === attempts.length - 1;
        const retryable = isTransientAiError(msg) || msg.includes('Empty AI response') || err instanceof SyntaxError;
        if (!retryable || isLast) throw err;
        console.warn(`Vercel Chapter Scanner attempt ${i + 1} (${step.model}) failed transiently; switching/retrying...`);
      }
    }

    if (!homework) {
      throw lastErr;
    }

    res.status(200).json({ ok: true, language: hwLang, pagesScanned: imageParts.length, homework });
  } catch (err: unknown) {
    const rawMessage = extractErrorMessage(err);
    console.error('Vercel Chapter Scanner error:', rawMessage);
    const friendly = buildFriendlyApiError(rawMessage);
    res.status(friendly.statusCode).json({ error: friendly.error, retryable: friendly.retryable });
  }
}
