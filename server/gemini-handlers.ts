import { GoogleGenAI, ThinkingLevel, Type, type GenerateContentResponse } from '@google/genai';
import { getClassSyllabusProfile, type DailyQuizQuestion } from '../src/utils/dailyQuizBank.ts';

const MODEL_NAME = 'gemini-3.5-flash-lite';
const FALLBACK_MODEL_NAME = 'gemini-4-hydrogen';
const TTS_MODEL_NAME = 'gemini-3.8-flash-lite-tts';
const TTS_FALLBACK_MODEL_NAME = 'gemini-3.8-flash-tts';

const ALLOWED_TTS_VOICES = new Set(['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir']);
const ttsAudioCache = new Map<string, Buffer>();
const MAX_TTS_CACHE_ITEMS = 60;

interface CachedStoryboardEntry {
  storyboard: unknown;
  cachedAt: number;
}
const whiteboardCache = new Map<string, CachedStoryboardEntry>();
const MAX_WHITEBOARD_CACHE_ITEMS = 100;
const WHITEBOARD_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

// If the primary model returns 503/high-demand, route directly to the fallback model for 90s
let primaryModelCooldownUntil = 0;

export interface ApiLikeRequest {
  method?: string;
  body?: unknown;
}

export interface ApiLikeResponse {
  status: (code: number) => ApiLikeResponse;
  json: (payload: unknown) => unknown;
  send: (body: unknown) => unknown;
  setHeader: (name: string, value: string) => unknown;
}

let sharedTtsAi: GoogleGenAI | null = null;

function getTtsGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  if (!sharedTtsAi) {
    // speechMetadata and speechConfig require v1beta (SDK 3.0+ defaults to v1).
    sharedTtsAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedTtsAi;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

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
  const trimmed = rawText.trim();
  const stripped = trimmed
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
      error: 'Abhi bahut saare students ek saath AI use kar rahe hain. Kripya 10 second ruk kar dobara try karein.',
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
    error: 'Abhi response banne mein thodi dikkat aayi. Kripya ek baar dobara try karein.',
    retryable: true,
  };
}

async function generateJsonWithFallback<T>(
  ai: GoogleGenAI,
  buildRequest: (model: string, useThinkingLow: boolean) => Parameters<GoogleGenAI['models']['generateContent']>[0]
): Promise<T> {
  const primaryCoolingDown = Date.now() < primaryModelCooldownUntil;
  const attempts: Array<{ model: string; useThinkingLow: boolean; delayBeforeMs: number }> = primaryCoolingDown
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

  let lastErr: unknown = new Error('AI service temporarily unavailable.');

  for (let i = 0; i < attempts.length; i++) {
    const step = attempts[i];
    if (step.delayBeforeMs > 0) {
      await sleep(step.delayBeforeMs);
    }
    try {
      const response: GenerateContentResponse = await ai.models.generateContent(
        buildRequest(step.model, step.useThinkingLow)
      );
      const rawText = (response.text || '').trim();
      if (!rawText) {
        throw new Error('Empty AI response');
      }
      return parseAiJson<T>(rawText);
    } catch (err: unknown) {
      lastErr = err;
      const msg = extractErrorMessage(err);
      if (step.model === MODEL_NAME && isTransientAiError(msg)) {
        primaryModelCooldownUntil = Date.now() + 90_000;
      }
      const isLast = i === attempts.length - 1;
      const retryable = isTransientAiError(msg) || msg.includes('Empty AI response') || err instanceof SyntaxError;
      if (!retryable || isLast) {
        throw err;
      }
      console.warn(`Gemini attempt ${i + 1} (${step.model}) failed transiently; switching/retrying...`);
    }
  }

  throw lastErr;
}

function parseRequestBody(rawBody: unknown): Record<string, unknown> {
  if (rawBody && typeof rawBody === 'object' && !Buffer.isBuffer(rawBody)) {
    return rawBody as Record<string, unknown>;
  }
  if (typeof rawBody === 'string' && rawBody.trim()) {
    try {
      const parsed = JSON.parse(rawBody);
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  if (Buffer.isBuffer(rawBody)) {
    try {
      const parsed = JSON.parse(rawBody.toString('utf8'));
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return {};
}

type LanguageMode = 'Hindi' | 'English' | 'Hinglish';
type GkClassLevel = 'primary' | 'junior' | 'middle' | 'senior';

interface DailyGkServerCacheEntry {
  data: unknown;
  cachedAt: number;
}

const dailyGkCache = new Map<string, DailyGkServerCacheEntry>();

function normalizeLanguage(raw: unknown): LanguageMode {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'hindi') return 'Hindi';
  if (s === 'hinglish') return 'Hinglish';
  return 'English';
}

function normalizeClassLevel(raw: unknown): GkClassLevel {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'primary' || s === 'junior' || s === 'middle' || s === 'senior') {
    return s;
  }
  return 'junior';
}

function stripHtmlTags(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchWithTimeout(url: string, timeoutMs = 4500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'SanskarValleySchoolPortal/1.0 (Educational Daily GK Feed)',
        Accept: 'application/json, application/xml, text/xml, */*',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchPublicDailyHeadlines(dateIso: string): Promise<{ headlines: string[]; sourceLabel: string }> {
  const headlines: string[] = [];
  const sourcesUsed: string[] = [];

  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(dateIso)
    ? dateIso.split('-')
    : new Date().toISOString().slice(0, 10).split('-');
  const [yyyy, mm, dd] = parsedDate;

  try {
    const wikiUrl = `https://api.wikimedia.org/feed/v1/wikipedia/en/featured/${yyyy}/${mm}/${dd}`;
    const res = await fetchWithTimeout(wikiUrl, 4500);
    if (res.ok) {
      const json = (await res.json()) as {
        news?: Array<{ story?: string }>;
        onthisday?: Array<{ text?: string; year?: number }>;
        tfa?: { normalizedtitle?: string; extract?: string };
      };
      if (Array.isArray(json.news)) {
        for (const item of json.news.slice(0, 5)) {
          const clean = stripHtmlTags(String(item?.story || ''));
          if (clean.length > 20) headlines.push(`[World News] ${clean.slice(0, 220)}`);
        }
      }
      if (Array.isArray(json.onthisday)) {
        for (const item of json.onthisday.slice(0, 3)) {
          const clean = stripHtmlTags(String(item?.text || ''));
          if (clean.length > 15) {
            headlines.push(`[On This Day ${item.year || ''}] ${clean.slice(0, 180)}`);
          }
        }
      }
      if (json.tfa?.normalizedtitle && json.tfa?.extract) {
        headlines.push(
          `[Knowledge Spotlight] ${json.tfa.normalizedtitle}: ${stripHtmlTags(json.tfa.extract).slice(0, 180)}`
        );
      }
      if (headlines.length > 0) sourcesUsed.push('Wikimedia Current Events');
    }
  } catch {
    // Graceful fallback
  }

  if (headlines.length < 5) {
    try {
      const rssRes = await fetchWithTimeout('https://feeds.bbci.co.uk/news/science_and_environment/rss.xml', 4000);
      if (rssRes.ok) {
        const xml = await rssRes.text();
        const itemMatches = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].slice(0, 6);
        for (const match of itemMatches) {
          const block = match[1];
          const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
          const descMatch = block.match(/<description>([\s\S]*?)<\/description>/i);
          const title = stripHtmlTags(titleMatch?.[1] || '');
          const desc = stripHtmlTags(descMatch?.[1] || '');
          if (title) {
            headlines.push(`[Science & World] ${title}${desc ? ' — ' + desc.slice(0, 140) : ''}`);
          }
        }
        if (itemMatches.length > 0) sourcesUsed.push('BBC Science & Environment Feed');
      }
    } catch {
      // Proceed with curated curriculum GK
    }
  }

  return {
    headlines: headlines.slice(0, 10),
    sourceLabel:
      sourcesUsed.length > 0
        ? `Live ${sourcesUsed.join(' + ')} & School Curriculum GK`
        : 'Daily School Curriculum GK & World Knowledge',
  };
}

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
                label: { type: Type.STRING, description: 'Short 2-4 word node label on the whiteboard.' },
                sublabel: { type: Type.STRING, description: 'Short 3-6 word supporting phrase.' },
                accent: { type: Type.STRING, description: 'One of: blue, emerald, amber, coral, indigo' },
              },
              required: ['label', 'sublabel', 'accent'],
            },
          },
          keyEquationOrFact: {
            type: Type.STRING,
            description: 'Short formula, mnemonic, or key highlight shown in a marker box on the whiteboard.',
          },
          bullets: {
            type: Type.ARRAY,
            description: 'Exactly 3 crisp, easy-to-remember bullet takeaways for students.',
            items: { type: Type.STRING },
          },
          captionText: {
            type: Type.STRING,
            description: 'Clean readable on-screen subtitle matching the chosen display language (2-3 short sentences).',
          },
          narrationText: {
            type: Type.STRING,
            description:
              'Spoken teacher narration script (35-55 words). CRITICAL: For Hindi and Hinglish modes, MUST be written strictly in natural Devanagari script including phonetic Devanagari for English terms so an Indian hi-IN voice pronounces every word naturally.',
          },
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

const DAILY_GK_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    dateLabel: { type: Type.STRING },
    classLevelLabel: { type: Type.STRING },
    capsules: {
      type: Type.ARRAY,
      description: 'Exactly 5 age-appropriate Daily GK and Current Affairs capsules.',
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          category: { type: Type.STRING },
          title: { type: Type.STRING },
          highlight: { type: Type.STRING },
          listenText: { type: Type.STRING },
          explainerTopic: { type: Type.STRING },
        },
        required: ['id', 'category', 'title', 'highlight', 'listenText', 'explainerTopic'],
      },
    },
    quiz: {
      type: Type.ARRAY,
      description: 'Exactly 5 multiple-choice questions directly based on today 5 GK capsules.',
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          question: { type: Type.STRING },
          options: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          correctIndex: { type: Type.INTEGER },
          explanation: { type: Type.STRING },
        },
        required: ['id', 'question', 'options', 'correctIndex', 'explanation'],
      },
    },
  },
  required: ['dateLabel', 'classLevelLabel', 'capsules', 'quiz'],
};

const CLASS_LEVEL_PROFILES: Record<GkClassLevel, { label: string; curriculumFocus: string }> = {
  primary: {
    label: 'Primary (Class 1 – 3)',
    curriculumFocus:
      'Fun basic facts for ages 6-9: animals, fruits, birds, Indian national symbols, good habits, weather, solar system basics, simple science wonders, and joyful kid-friendly wording.',
  },
  junior: {
    label: 'Junior (Class 4 – 6)',
    curriculumFocus:
      'School-friendly GK for ages 9-12: Indian states & capitals, basic science facts, famous inventions, sports, important national/international days, environment, and simple positive news highlights.',
  },
  middle: {
    label: 'Middle (Class 7 – 8)',
    curriculumFocus:
      'Engaging GK for ages 12-14: Indian history & geography highlights, Indian constitution basics, space & science discoveries, environment conservation, and national current affairs.',
  },
  senior: {
    label: 'Senior (Class 9 – 12)',
    curriculumFocus:
      'Exam-ready foundation GK for ages 14-18: national & international current affairs, ISRO/science & technology breakthroughs, Indian economy basics, major awards, global summits, and competitive foundation knowledge.',
  },
};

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

export async function handleWhiteboardExplainer(req: ApiLikeRequest, res: ApiLikeResponse): Promise<void> {
  if (req.method && req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  try {
    const body = parseRequestBody(req.body);
    const rawTopic = String(body.topic || '').trim();
    if (!rawTopic) {
      res.status(400).json({ error: 'Please enter a topic or paragraph to explain.' });
      return;
    }
    const topic = rawTopic.slice(0, 1500);
    const language = normalizeLanguage(body.language);

    const wbCacheKey = `${language}::${topic.toLowerCase().replace(/\s+/g, ' ')}`;
    const cachedWb = whiteboardCache.get(wbCacheKey);
    if (cachedWb && Date.now() - cachedWb.cachedAt < WHITEBOARD_CACHE_TTL_MS) {
      whiteboardCache.delete(wbCacheKey);
      whiteboardCache.set(wbCacheKey, cachedWb);
      res.status(200).json({ ok: true, cached: true, language, storyboard: cachedWb.storyboard });
      return;
    }

    const languageRules =
      language === 'Hindi'
        ? `
- Display text (title, diagramCenterLabel, diagramNodes, keyEquationOrFact, bullets, captionText): Clear, natural Hindi in Devanagari script (simple school Hindi).
- narrationText: MUST be written 100% in natural Devanagari script (including phonetic Devanagari for English scientific words like "फोटोसिंथेसिस", "क्लोरोफिल", "ग्रेविटी") so an Indian hi-IN voice reads it smoothly like a warm Indian school teacher.`
        : language === 'Hinglish'
          ? `
- Display text (title, diagramCenterLabel, diagramNodes, keyEquationOrFact, bullets, captionText): Friendly everyday Indian Hinglish written cleanly in Roman script (e.g., "Sunlight se plants apna food banate hain").
- narrationText: CRITICAL! Write the exact same friendly Hinglish spoken sentences in PURE DEVANAGARI script (e.g., "हेलो बच्चों! आज हम फोटोसिंथेसिस को बहुत आसान तरीके से समझेंगे। सनलाइट की मदद से प्लांट्स अपना खाना बनाते हैं।") so that an Indian hi-IN female teacher voice speaks it naturally with authentic Indian pronunciation and ZERO foreign accent!`
          : `
- Display text and narrationText: Warm, clear Indian school English (simple sentences, encouraging teacher tone, easy for Class 1–12 learners to follow).`;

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
4. Choose the best diagramType for each scene from: process, cycle, comparison, hierarchy, timeline, hub, formula, ecosystem.
5. Keep diagramNodes to 3 or 4 crisp labeled blocks per scene so the whiteboard SVG stays clean, uncluttered, and legible on mobile screens.
6. Every scene must have EXACTLY 3 concise bullet takeaways.`;

    const ai = getGeminiClient();
    const storyboard = await generateJsonWithFallback(ai, (model, useThinkingLow) => ({
      model,
      contents: prompt,
      config: {
        systemInstruction:
          'You are an expert Indian school educator creating animated whiteboard explainer video storyboards. Always return clean, valid JSON matching the exact schema.',
        responseMimeType: 'application/json',
        responseSchema: WHITEBOARD_SCHEMA,
        ...(useThinkingLow ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
      },
    }));

    if (whiteboardCache.size >= MAX_WHITEBOARD_CACHE_ITEMS) {
      const oldestKey = whiteboardCache.keys().next().value;
      if (oldestKey) whiteboardCache.delete(oldestKey);
    }
    whiteboardCache.set(wbCacheKey, { storyboard, cachedAt: Date.now() });

    res.status(200).json({ ok: true, language, storyboard });
  } catch (err: unknown) {
    const rawMessage = extractErrorMessage(err);
    console.error('Whiteboard Explainer API error:', rawMessage);
    const friendly = buildFriendlyApiError(rawMessage);
    res.status(friendly.statusCode).json({ error: friendly.error, retryable: friendly.retryable });
  }
}

export async function handleDailyGk(req: ApiLikeRequest, res: ApiLikeResponse): Promise<void> {
  if (req.method && req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  try {
    const body = parseRequestBody(req.body);
    const classLevel = normalizeClassLevel(body.classLevel);
    const language = normalizeLanguage(body.language);
    const forceRefresh = Boolean(body.forceRefresh);
    const requestedDate = String(body.date || '').trim();
    const todayIso = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
      ? requestedDate
      : new Date().toISOString().slice(0, 10);

    const cacheKey = `${todayIso}:${classLevel}:${language}`;
    const existing = dailyGkCache.get(cacheKey);
    if (!forceRefresh && existing && Date.now() - existing.cachedAt < 12 * 60 * 60 * 1000) {
      res.status(200).json({ ok: true, cached: true, ...(existing.data as Record<string, unknown>) });
      return;
    }

    const profile = CLASS_LEVEL_PROFILES[classLevel];
    const { headlines, sourceLabel } = await fetchPublicDailyHeadlines(todayIso);

    const languageRules =
      language === 'Hindi'
        ? `Write all titles, highlights, quiz questions, options, explanations, and listenText in pure, simple school Hindi (Devanagari).`
        : language === 'Hinglish'
          ? `Write display text (titles, highlights, quiz questions, options, explanations) in friendly school Hinglish (Roman script). CRITICAL: Write every capsule's listenText strictly in natural Devanagari script (including phonetic Devanagari for English terms) so an Indian hi-IN female teacher voice reads it smoothly!`
          : `Write all content in clear, warm, student-friendly Indian English.`;

    const headlineContext =
      headlines.length > 0
        ? `TODAY'S VERIFIED PUBLIC EVENTS & HEADLINES (${todayIso}):\n${headlines.map((h, i) => `${i + 1}. ${h}`).join('\n')}`
        : `DATE: ${todayIso}. Blend timely seasonal/calendar awareness with verified Indian & world GK.`;

    const prompt = `Generate Today's 5 Daily School GK & Current Affairs Capsules plus a 5-Question MCQ Quiz for Indian school students.

DATE: ${todayIso}
GRADE LEVEL: ${profile.label}
CURRICULUM FOCUS: ${profile.curriculumFocus}
LANGUAGE MODE: ${language}
${languageRules}

${headlineContext}

REQUIREMENTS:
1. For Primary (Class 1–3) and Junior (Class 4–6), keep facts cheerful, safe, inspiring, and age-appropriate.
2. For Middle (Class 7–8) and Senior (Class 9–12), include at least 2–3 real current affairs / science / On-This-Day highlights from today's headlines above alongside strong Indian & world GK.
3. Produce EXACTLY 5 capsules. Each highlight must be 2–3 clear, easy-to-remember sentences.
4. Each capsule must include a clear explainerTopic string.
5. Produce EXACTLY 5 quiz questions directly testing the 5 capsules above, each with 4 distinct options, a valid correctIndex (0-3), and a clear 1-2 line explanation.`;

    const ai = getGeminiClient();
    const parsed = await generateJsonWithFallback(ai, (model, useThinkingLow) => ({
      model,
      contents: prompt,
      config: {
        systemInstruction:
          'You are a senior Indian school educator preparing safe, accurate, inspiring Daily General Knowledge & Current Affairs editions for Class 1 to Class 12. Always return valid JSON matching the schema.',
        responseMimeType: 'application/json',
        responseSchema: DAILY_GK_SCHEMA,
        ...(useThinkingLow ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
      },
    }));

    const payload = {
      date: todayIso,
      classLevel,
      language,
      sourceSummary: sourceLabel,
      edition: parsed,
    };
    dailyGkCache.set(cacheKey, { data: payload, cachedAt: Date.now() });
    res.status(200).json({ ok: true, cached: false, ...payload });
  } catch (err: unknown) {
    const rawMessage = extractErrorMessage(err);
    console.error('Daily GK API error:', rawMessage);
    const friendly = buildFriendlyApiError(rawMessage);
    res.status(friendly.statusCode).json({ error: friendly.error, retryable: friendly.retryable });
  }
}

export async function handleTts(req: ApiLikeRequest, res: ApiLikeResponse): Promise<void> {
  if (req.method && req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  try {
    const body = parseRequestBody(req.body);
    const rawText = String(body.text || '').replace(/\s+/g, ' ').trim();
    const language = normalizeLanguage(body.language);
    const requestedVoice = String(body.voiceName || 'Kore').trim();
    const voiceName = ALLOWED_TTS_VOICES.has(requestedVoice) ? requestedVoice : 'Kore';

    if (!rawText) {
      res.status(400).json({ error: 'Text is required for speech generation.' });
      return;
    }

    const clippedText = rawText.slice(0, 4000);
    const cacheKey = `${voiceName}::${language}::${clippedText}`;
    const cachedWav = ttsAudioCache.get(cacheKey);
    if (cachedWav) {
      ttsAudioCache.delete(cacheKey);
      ttsAudioCache.set(cacheKey, cachedWav);
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.status(200).send(cachedWav);
      return;
    }

    const isMaleVoice = voiceName === 'Charon' || voiceName === 'Fenrir';
    const personaGender = isMaleVoice ? 'Indian male school teacher' : 'Indian female school teacher';
    const voiceStyle =
      language === 'English'
        ? `Warm, friendly, natural ${personaGender} speaking clear, gentle Indian English to school kids with encouraging human warmth, natural breathing, and smooth classroom pacing`
        : language === 'Hinglish'
          ? `Warm, affectionate, natural ${personaGender} explaining a school lesson to children in everyday conversational Hinglish with expressive human warmth, clear Hindi pronunciation, and friendly classroom tone`
          : `Warm, affectionate, natural ${personaGender} explaining a school lesson to children in pure, gentle, natural Hindi with expressive human intonation, clear pronunciation, and encouraging classroom warmth`;

    const ttsAi = getTtsGeminiClient();
    const buildTtsParams = (model: string) => ({
      model,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: clippedText,
              speechMetadata: {
                style: voiceStyle,
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName },
          },
        },
      },
    });

    let response;
    try {
      response = await ttsAi.models.generateContent(buildTtsParams(TTS_MODEL_NAME));
    } catch (primaryErr: unknown) {
      const primaryMsg = extractErrorMessage(primaryErr);
      if (!isTransientAiError(primaryMsg)) throw primaryErr;
      await sleep(250);
      response = await ttsAi.models.generateContent(buildTtsParams(TTS_FALLBACK_MODEL_NAME));
    }

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) {
      res.status(502).json({ error: 'Natural voice audio could not be generated right now.' });
      return;
    }

    const wavBuffer = Buffer.from(base64Audio, 'base64');
    if (ttsAudioCache.size >= MAX_TTS_CACHE_ITEMS) {
      const oldestKey = ttsAudioCache.keys().next().value;
      if (oldestKey) ttsAudioCache.delete(oldestKey);
    }
    ttsAudioCache.set(cacheKey, wavBuffer);

    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.status(200).send(wavBuffer);
  } catch (err: unknown) {
    const message = extractErrorMessage(err);
    if (isTransientAiError(message)) {
      console.warn('Gemini TTS temporarily busy; client will use backup voice.');
      res.status(503).json({
        error: 'Natural voice temporarily busy. Using backup voice automatically.',
      });
      return;
    }
    console.error('Gemini TTS API error:', message);
    const friendly = buildFriendlyApiError(message);
    res.status(friendly.statusCode).json({ error: friendly.error });
  }
}

export async function handleScanChapterHomework(req: ApiLikeRequest, res: ApiLikeResponse): Promise<void> {
  if (req.method && req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  try {
    const body = parseRequestBody(req.body);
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
      imageParts.push({
        inlineData: {
          mimeType,
          data,
        },
      });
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
        ? 'Write EVERYTHING (chapterTitle, chapterSummary, all questions, MCQ options, fill-in-the-blanks, and model answers) in clear, pure, natural school-level Hindi (Devanagari script).'
        : hwLang === 'English'
          ? 'Write EVERYTHING (chapterTitle, chapterSummary, all questions, MCQ options, fill-in-the-blanks, and model answers) in clear, natural school-level Indian English.'
          : 'Write EVERYTHING in BILINGUAL format (English + Hindi together) so both English-medium and Hindi-medium students and parents understand effortlessly! Example format: "What is photosynthesis? (प्रकाश संश्लेषण क्या है?)" and for options: "Oxygen (ऑक्सीजन)". Keep both English and Hindi crisp and accurate.';

    const sectionCounts = [
      includeMcqs
        ? '- mcqs: Generate 5 to 6 smart, exam-relevant Multiple Choice Questions with 4 distinct options each.'
        : '- mcqs: Return an empty array [].',
      includeFillBlanks
        ? '- fillInTheBlanks: Generate 4 crisp Fill in the Blanks questions (use ______ for the blank) testing key terms/facts from the pages.'
        : '- fillInTheBlanks: Return an empty array [].',
      includeShortAnswers
        ? '- shortQuestions: Generate 4 to 5 important Short Answer writing questions (2–3 line answers) covering definitions, reasons, and key facts.'
        : '- shortQuestions: Return an empty array [].',
      includeLongAnswers
        ? '- longQuestions: Generate 2 to 3 important Long Answer / Diagram / Conceptual writing questions that teachers commonly ask in tests & exams.'
        : '- longQuestions: Return an empty array [].',
    ].join('\n');

    const promptText = `You are an expert Indian school teacher & exam question-paper designer.
Carefully read ALL ${imageParts.length} uploaded textbook/chapter page photo(s) below.

TARGET CLASS: ${className}
SUBJECT: ${subject}
OUTPUT LANGUAGE MODE: ${hwLang}
${customInstruction ? `TEACHER SPECIAL NOTE: ${customInstruction}` : ''}

YOUR TASK:
1. Read and understand all headings, paragraphs, definitions, formulas, examples, diagrams, and exercises shown across the uploaded chapter page photos.
2. Combine what is directly on these pages with strong NCERT/CBSE Indian school exam knowledge for ${className} (${subject}) to select the MOST IMPORTANT, high-value homework questions a good teacher should assign from this chapter.
3. Match difficulty strictly to ${className} (keep wording super simple and encouraging for Nursery–Class 3, clear conceptual for Class 4–8, and exam-focused for Class 9–12).
4. LANGUAGE RULE: ${langDirective}

SECTIONS TO GENERATE:
${sectionCounts}

Return valid JSON matching the exact schema. Do NOT include question numbers like "1." inside the question strings or "A)" inside MCQ option strings — the app adds clean numbering automatically.`;

    const ai = getGeminiClient();
    const homework = await generateJsonWithFallback(ai, (model, useThinkingLow) => ({
      model,
      contents: {
        parts: [...imageParts, { text: promptText }],
      },
      config: {
        systemInstruction:
          'You are a senior Indian school curriculum educator. You accurately read handwritten or printed textbook photos (in English, Hindi, or mixed subjects) and design structured, error-free, age-appropriate student homework with accurate teacher answer keys.',
        responseMimeType: 'application/json',
        responseSchema: CHAPTER_HOMEWORK_SCHEMA,
        ...(useThinkingLow ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
      },
    }));

    res.status(200).json({
      ok: true,
      language: hwLang,
      pagesScanned: imageParts.length,
      homework,
    });
  } catch (err: unknown) {
    const rawMessage = extractErrorMessage(err);
    console.error('Chapter Homework Scanner API error:', rawMessage);
    const friendly = buildFriendlyApiError(rawMessage);
    res.status(friendly.statusCode).json({ error: friendly.error, retryable: friendly.retryable });
  }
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
          q: { type: Type.STRING, description: 'Clear, unambiguous question text matching the exact class level.' },
          options: {
            type: Type.ARRAY,
            description: 'Exactly 4 distinct, concise answer choices.',
            items: { type: Type.STRING },
          },
          answerIndex: { type: Type.INTEGER, description: '0-based index (0, 1, 2, or 3) of the single correct option.' },
          subject: { type: Type.STRING, description: 'Short subject tag like Science, Maths, English, EVS, Social Science, GK, Physics, etc.' },
          explanation: { type: Type.STRING, description: 'Crisp 1-sentence learning explanation why the answer is correct.' },
        },
        required: ['q', 'options', 'answerIndex', 'subject', 'explanation'],
      },
    },
  },
  required: ['questions'],
};

interface CachedDailyQuizEntry {
  questions: DailyQuizQuestion[];
  cachedAt: number;
}

const dailyQuizServerCache = new Map<string, CachedDailyQuizEntry>();
const MAX_DAILY_QUIZ_CACHE = 80;

function sanitizeAiQuizQuestions(rawList: unknown): DailyQuizQuestion[] | null {
  if (!Array.isArray(rawList) || rawList.length < 10) return null;
  const cleaned: DailyQuizQuestion[] = [];
  for (const item of rawList.slice(0, 10)) {
    if (!item || typeof item !== 'object') return null;
    const rec = item as Record<string, unknown>;
    const q = String(rec.q || '').trim().slice(0, 320);
    const rawOpts = Array.isArray(rec.options) ? rec.options : [];
    const opts = rawOpts.slice(0, 4).map((o) => String(o || '').trim().slice(0, 120));
    const answerIndex = Number(rec.answerIndex);
    const subject = String(rec.subject || 'General').trim().slice(0, 40) || 'General';
    const explanation = String(rec.explanation || '').trim().slice(0, 260) || 'Well done! Keep learning every day.';
    if (
      !q ||
      opts.length !== 4 ||
      opts.some((o) => !o) ||
      !Number.isInteger(answerIndex) ||
      answerIndex < 0 ||
      answerIndex > 3
    ) {
      return null;
    }
    cleaned.push({
      q,
      options: [opts[0], opts[1], opts[2], opts[3]],
      answerIndex,
      subject,
      explanation,
    });
  }
  return cleaned.length === 10 ? cleaned : null;
}

export async function handleDailyQuiz(req: ApiLikeRequest, res: ApiLikeResponse): Promise<void> {
  if (req.method && req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  try {
    const body = parseRequestBody(req.body);
    const rawClass = String(body.studentClass || 'Class 6').trim().slice(0, 30);
    const rawDate = String(body.dateKey || '').trim();
    const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
      ? rawDate
      : new Date().toISOString().slice(0, 10);

    const profile = getClassSyllabusProfile(rawClass);
    const cacheKey = `${dateKey}::${profile.classLabel}`;
    const cached = dailyQuizServerCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < 24 * 60 * 60 * 1000) {
      res.status(200).json({
        ok: true,
        cached: true,
        dateKey,
        studentClass: profile.classLabel,
        generatedBy: 'ai',
        questions: cached.questions,
      });
      return;
    }

    const prompt = `Create today's official 10-question Daily School Quiz for Indian CBSE/NCERT school students.

DATE: ${dateKey}
TARGET CLASS: ${profile.classLabel} (Age group: ${profile.ageRange})
EXACT NCERT/CBSE SYLLABUS SCOPE:
${profile.syllabusFocus}

STRICT DIFFICULTY RULE (CRITICAL):
${profile.difficultyRule}

COMPOSITION OF THE 10 QUESTIONS:
- 7 questions directly from ${profile.classLabel} NCERT/CBSE textbooks & core subjects (varied across subjects appropriate for ${profile.classLabel}).
- 3 questions from age-appropriate Indian & World General Knowledge / Science Wonders suitable strictly for ${profile.classLabel}.
- NEVER ask questions meant for higher classes or too childish for ${profile.classLabel}.
- Every question MUST have 100% factually verified, unambiguous correct answer and 4 distinct options (do NOT prefix options with "A)", "B)", etc. and do NOT prefix questions with "1.", "2.").
- Keep wording crisp, engaging, and easy to read on a mobile screen. For Nursery, LKG, UKG, Class 1, and Class 2, keep questions super short and joyful.
- Vary the topic mix freshly for date ${dateKey}.`;

    const ai = getGeminiClient();
    const quizAttempts = [
      { model: 'gemini-4-hydrogen', useThinkingLow: true, delayMs: 0 },
      { model: 'gemini-3.5-flash-lite', useThinkingLow: false, delayMs: 350 },
    ];
    let parsed: { questions?: unknown } | null = null;
    let lastQuizErr: unknown = new Error('Quiz generation failed.');
    for (const step of quizAttempts) {
      if (step.delayMs > 0) await sleep(step.delayMs);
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
        const rawText = (response.text || '').trim();
        if (!rawText) throw new Error('Empty AI response');
        parsed = parseAiJson<{ questions?: unknown }>(rawText);
        break;
      } catch (err) {
        lastQuizErr = err;
      }
    }
    if (!parsed) throw lastQuizErr;

    const questions = sanitizeAiQuizQuestions(parsed?.questions);
    if (!questions) {
      throw new Error('Generated quiz did not contain 10 valid MCQs.');
    }

    if (dailyQuizServerCache.size >= MAX_DAILY_QUIZ_CACHE) {
      const oldestKey = dailyQuizServerCache.keys().next().value;
      if (oldestKey) dailyQuizServerCache.delete(oldestKey);
    }
    dailyQuizServerCache.set(cacheKey, { questions, cachedAt: Date.now() });

    res.status(200).json({
      ok: true,
      cached: false,
      dateKey,
      studentClass: profile.classLabel,
      generatedBy: 'ai',
      questions,
    });
  } catch (err: unknown) {
    const rawMessage = extractErrorMessage(err);
    console.error('Daily Quiz API error:', rawMessage);
    const friendly = buildFriendlyApiError(rawMessage);
    res.status(friendly.statusCode).json({ error: friendly.error, retryable: friendly.retryable });
  }
}

