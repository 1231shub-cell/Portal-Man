import { GoogleGenAI, ThinkingLevel, Type, type GenerateContentResponse } from '@google/genai';

const MODEL_NAME = 'gemini-3.5-flash-lite';
const FALLBACK_MODEL_NAME = 'gemini-4-hydrogen';

interface ReqLike {
  method?: string;
  body?: unknown;
}

interface ResLike {
  status: (code: number) => ResLike;
  json: (payload: unknown) => unknown;
  setHeader: (name: string, value: string) => unknown;
}

interface CachedStoryboardEntry {
  storyboard: unknown;
  cachedAt: number;
}

const whiteboardCache = new Map<string, CachedStoryboardEntry>();
const MAX_CACHE_ITEMS = 100;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
let primaryModelCooldownUntil = 0;

const WHITEBOARD_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    topicTitle: { type: Type.STRING, description: 'Clean short title of the topic for the whiteboard header.' },
    subjectArea: { type: Type.STRING, description: 'School subject area, e.g., Science, Mathematics, Social Studies, GK.' },
    summaryLine: { type: Type.STRING, description: 'One concise beginner-friendly takeaway sentence.' },
    scenes: {
      type: Type.ARRAY,
      description: '5 to 6 sequential beginner-friendly teaching scenes.',
      items: {
        type: Type.OBJECT,
        properties: {
          sceneNumber: { type: Type.INTEGER },
          title: { type: Type.STRING, description: 'Crisp scene heading written on top of the whiteboard.' },
          diagramType: {
            type: Type.STRING,
            description: 'One of: process, cycle, comparison, hierarchy, timeline, hub, formula, ecosystem',
          },
          diagramCenterLabel: {
            type: Type.STRING,
            description: 'Short central concept label or formula written in the middle of the whiteboard diagram.',
          },
          diagramNodes: {
            type: Type.ARRAY,
            description: '3 or 4 labeled visual boxes/nodes for the animated SVG diagram.',
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                sublabel: { type: Type.STRING },
                accent: { type: Type.STRING },
              },
              required: ['label', 'sublabel', 'accent'],
            },
          },
          keyEquationOrFact: { type: Type.STRING },
          bullets: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          captionText: { type: Type.STRING },
          narrationText: { type: Type.STRING },
        },
        required: [
          'sceneNumber',
          'title',
          'diagramType',
          'diagramCenterLabel',
          'diagramNodes',
          'keyEquationOrFact',
          'bullets',
          'captionText',
          'narrationText',
        ],
      },
    },
  },
  required: ['topicTitle', 'subjectArea', 'summaryLine', 'scenes'],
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
      error: 'Abhi bahut saare students ek saath Doubt Solver use kar rahe hain. Kripya 10 second ruk kar dobara try karein.',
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
      error: 'AI server par abhi thoda zyada load hai. 5 second baad "Dobara Koshish Karein" button dabayein — jaldi khul jayega.',
      retryable: true,
    };
  }
  return {
    statusCode: 500,
    error: 'Abhi whiteboard lesson banne mein thodi dikkat aayi. Kripya ek baar dobara try karein.',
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
    const rawTopic = String(body.topic || '').trim();
    if (!rawTopic) {
      res.status(400).json({ error: 'Please enter a topic or paragraph to explain.' });
      return;
    }

    const topic = rawTopic.slice(0, 1500);
    const s = String(body.language || '').trim().toLowerCase();
    const language = s === 'hindi' ? 'Hindi' : s === 'hinglish' ? 'Hinglish' : 'English';

    const cacheKey = `${language}::${topic.toLowerCase().replace(/\s+/g, ' ')}`;
    const cached = whiteboardCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
      whiteboardCache.delete(cacheKey);
      whiteboardCache.set(cacheKey, cached);
      res.status(200).json({ ok: true, cached: true, language, storyboard: cached.storyboard });
      return;
    }

    const languageRules =
      language === 'Hindi'
        ? `- Display text (title, diagramCenterLabel, diagramNodes, keyEquationOrFact, bullets, captionText): Clear, natural Hindi in Devanagari script (simple school Hindi).
- narrationText: MUST be written 100% in natural Devanagari script (including phonetic Devanagari for English scientific words) so an Indian voice reads it smoothly.`
        : language === 'Hinglish'
          ? `- Display text (title, diagramCenterLabel, diagramNodes, keyEquationOrFact, bullets, captionText): Friendly everyday Indian Hinglish in Roman script.
- narrationText: CRITICAL! Write the exact same friendly Hinglish spoken sentences in PURE DEVANAGARI script so an Indian female teacher voice speaks it naturally with authentic Indian pronunciation!`
          : `- Display text and narrationText: Warm, clear Indian school English (simple sentences, encouraging teacher tone).`;

    const prompt = `You are a warm, friendly Indian school teacher explaining a concept on a classroom whiteboard.
Break the following topic or student-pasted paragraph into 5 to 6 sequential, beginner-friendly visual whiteboard scenes:

TOPIC / PARAGRAPH:
"""
${topic}
"""

LANGUAGE MODE: ${language}
${languageRules}

PEDAGOGY & VISUAL DESIGN RULES:
1. Scene 1 should be a welcoming hook & simple definition ("What is it?").
2. Scenes 2 to 4 should walk step-by-step through how it works, key components, or real-life Indian examples.
3. Final scene should give a quick revision cheat-sheet & memory tip.
4. Choose diagramType from: process, cycle, comparison, hierarchy, timeline, hub, formula, ecosystem.
5. Keep diagramNodes to 3 or 4 crisp labeled blocks per scene.
6. Every scene must have EXACTLY 3 concise bullet takeaways.`;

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

    let storyboard: unknown = null;
    let lastErr: unknown = new Error('AI service temporarily unavailable.');

    for (let i = 0; i < attempts.length; i++) {
      const step = attempts[i];
      if (step.delayBeforeMs > 0) await sleep(step.delayBeforeMs);
      try {
        const response: GenerateContentResponse = await ai.models.generateContent({
          model: step.model,
          contents: prompt,
          config: {
            systemInstruction:
              'You are an expert Indian school educator creating animated whiteboard explainer video storyboards. Always return clean, valid JSON matching the exact schema.',
            responseMimeType: 'application/json',
            responseSchema: WHITEBOARD_SCHEMA,
            ...(step.useThinkingLow ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
          },
        });
        const rawText = (response.text || '').trim();
        if (!rawText) throw new Error('Empty AI response');
        storyboard = parseAiJson(rawText);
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
        console.warn(`Vercel Whiteboard attempt ${i + 1} (${step.model}) failed transiently; switching/retrying...`);
      }
    }

    if (!storyboard) {
      throw lastErr;
    }

    if (whiteboardCache.size >= MAX_CACHE_ITEMS) {
      const oldestKey = whiteboardCache.keys().next().value;
      if (oldestKey) whiteboardCache.delete(oldestKey);
    }
    whiteboardCache.set(cacheKey, { storyboard, cachedAt: Date.now() });

    res.status(200).json({ ok: true, language, storyboard });
  } catch (err: unknown) {
    const rawMessage = extractErrorMessage(err);
    console.error('Vercel Whiteboard Explainer error:', rawMessage);
    const friendly = buildFriendlyApiError(rawMessage);
    res.status(friendly.statusCode).json({ error: friendly.error, retryable: friendly.retryable });
  }
}
