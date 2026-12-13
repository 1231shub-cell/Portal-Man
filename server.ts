import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MODEL_NAME = 'gemini-4-hydrogen';
const TTS_MODEL_NAME = 'gemini-3.8-flash-lite-tts';

const ALLOWED_TTS_VOICES = new Set(['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir']);
const ttsAudioCache = new Map<string, Buffer>();
const MAX_TTS_CACHE_ITEMS = 60;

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

  // 1. Wikimedia Featured Feed (Current News + On This Day — free public API, no key needed)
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
    // Graceful fallback to RSS feed below
  }

  // 2. Public Science & India Education RSS (BBC Science & Environment)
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
      // Proceed with curated curriculum GK for the date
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
          category: { type: Type.STRING, description: 'Short category like Science, India Today, Space, Nature, Sports, World Affairs.' },
          title: { type: Type.STRING, description: 'Engaging short headline.' },
          highlight: {
            type: Type.STRING,
            description: '2 to 3 clear, memorable lines answering Did You Know / Today Highlight.',
          },
          listenText: {
            type: Type.STRING,
            description:
              'Friendly 2-3 sentence audio script read aloud by an Indian female teacher. CRITICAL: For Hindi and Hinglish modes, MUST be written in pure Devanagari script (including phonetic Devanagari for English terms).',
          },
          explainerTopic: {
            type: Type.STRING,
            description: 'Clear educational topic phrase to explain this GK item in the Whiteboard Video Explainer.',
          },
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
            description: 'Exactly 4 short distinct options.',
            items: { type: Type.STRING },
          },
          correctIndex: { type: Type.INTEGER, description: '0-based index (0, 1, 2, or 3) of the correct option.' },
          explanation: { type: Type.STRING, description: '1-2 clear lines explaining the correct answer.' },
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
    chapterTitle: {
      type: Type.STRING,
      description: 'Detected chapter name and topic title (clean, ready for school homework title).',
    },
    chapterSummary: {
      type: Type.STRING,
      description: 'Short 2-3 sentence summary of what topics were found across the scanned textbook pages.',
    },
    mcqs: {
      type: Type.ARRAY,
      description: 'Multiple choice questions extracted and researched from the chapter.',
      items: {
        type: Type.OBJECT,
        properties: {
          question: { type: Type.STRING },
          options: {
            type: Type.ARRAY,
            description: 'Exactly 4 short distinct options (without A/B/C/D prefix).',
            items: { type: Type.STRING },
          },
          correctOptionIndex: {
            type: Type.INTEGER,
            description: '0-based index (0=A, 1=B, 2=C, 3=D) of the correct option.',
          },
          explanation: {
            type: Type.STRING,
            description: 'Brief 1-line explanation for teacher answer key.',
          },
        },
        required: ['question', 'options', 'correctOptionIndex', 'explanation'],
      },
    },
    fillInTheBlanks: {
      type: Type.ARRAY,
      description: 'Fill in the blank statements using ______ for the blank.',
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
      description: 'Important short-answer writing questions for student homework notebooks.',
      items: {
        type: Type.OBJECT,
        properties: {
          question: { type: Type.STRING },
          modelAnswer: { type: Type.STRING, description: 'Crisp 2-3 line model answer for teacher.' },
        },
        required: ['question', 'modelAnswer'],
      },
    },
    longQuestions: {
      type: Type.ARRAY,
      description: 'Important long-answer / diagram / thinking questions for deeper practice.',
      items: {
        type: Type.OBJECT,
        properties: {
          question: { type: Type.STRING },
          keyPoints: { type: Type.STRING, description: 'Key points expected in student answer for teacher.' },
        },
        required: ['question', 'keyPoints'],
      },
    },
  },
  required: ['chapterTitle', 'chapterSummary', 'mcqs', 'fillInTheBlanks', 'shortQuestions', 'longQuestions'],
};

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '20mb' }));

  // Endpoint 1: AI Whiteboard Video Explainer Storyboard Generator
  app.post('/api/gemini/whiteboard-explainer', async (req, res) => {
    try {
      const rawTopic = String(req.body?.topic || '').trim();
      if (!rawTopic) {
        res.status(400).json({ error: 'Please enter a topic or paragraph to explain.' });
        return;
      }
      const topic = rawTopic.slice(0, 1500);
      const language = normalizeLanguage(req.body?.language);

      const languageRules =
        language === 'Hindi'
          ? `
- Display text (title, diagramCenterLabel, diagramNodes, keyEquationOrFact, bullets, captionText): Clear, natural Hindi in Devanagari script (simple school Hindi).
- narrationText: MUST be written 100% in natural Devanagari script (including phonetic Devanagari for English scientific words like "फोटोसिंथेसिस", "क्लोरोफिल", "ग्रेविटी") so an Indian hi-IN voice reads it smoothly like a warm Indian school teacher.`
          : language === 'Hinglish'
            ? `
- Display text (title, diagramCenterLabel, diagramNodes, keyEquationOrFact, bullets, captionText): Clean, easy-to-read Hinglish (natural Roman Hindi + English school terms, e.g., "Photosynthesis — Paudhe apna khana kaise banate hain").
- narrationText: CRITICAL REQUIREMENT — Write narrationText STRICTLY in natural Devanagari script (including phonetic Devanagari for English terms, e.g., "फोटोसिंथेसिस यानी प्रकाश संश्लेषण वह प्रक्रिया है जिसमें पौधे सनलाइट और पानी से अपना खाना बनाते हैं।"). NEVER use Latin/Roman words inside narrationText so the Indian hi-IN female voice pronounces everything naturally without awkward accent breaks!`
            : `
- Display text (title, diagramCenterLabel, diagramNodes, keyEquationOrFact, bullets, captionText): Crisp, clear Indian-classroom English.
- narrationText: Warm, engaging Indian female teacher voiceover in clear English (short, easy sentences suitable for Indian school students).`;

      const prompt = `Create a 5-to-6 scene beginner-friendly interactive whiteboard video storyboard explaining the following topic or student paragraph:

TOPIC / INPUT:
"""
${topic}
"""

TARGET LANGUAGE MODE: ${language}
${languageRules}

PEDAGOGY & VISUAL RULES:
- Make it warm, visual, structured, and easy for school students to grasp step-by-step (Scene 1: Hook & Core Idea -> Scenes 2-4: Step-by-step mechanism/examples/key facts -> Scene 5-6: Real-life connection & Quick Recap).
- Vary diagramType across scenes from: "process", "cycle", "comparison", "hierarchy", "timeline", "hub", "formula", "ecosystem".
- Each scene MUST have 3 or 4 short diagramNodes (keep node labels under 4 words so they fit cleanly on a whiteboard SVG) and EXACTLY 3 crisp bullet takeaways.
- Keep narrationText around 35-55 words per scene so the video feels lively and engaging.`;

      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: prompt,
        config: {
          systemInstruction:
            'You are a beloved Indian school teacher creating clear, accurate, visual whiteboard explainer videos for students from Class 1 to Class 12. Always return valid JSON matching the exact schema.',
          responseMimeType: 'application/json',
          responseSchema: WHITEBOARD_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const rawText = (response.text || '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty response. Please try again.' });
        return;
      }

      const parsed = JSON.parse(rawText);
      res.json({ ok: true, language, storyboard: parsed });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to generate whiteboard explainer.';
      console.error('Whiteboard explainer API error:', err);
      const statusCode =
        message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
          ? 429
          : message.includes('API_KEY') || message.includes('403')
            ? 403
            : 500;
      res.status(statusCode).json({ error: message });
    }
  });

  // Endpoint 2: Daily School GK & Current Affairs (Class 1 to Class 12)
  app.post('/api/gemini/daily-gk', async (req, res) => {
    try {
      const classLevel = normalizeClassLevel(req.body?.classLevel);
      const language = normalizeLanguage(req.body?.language);
      const forceRefresh = Boolean(req.body?.forceRefresh);
      const todayIso =
        typeof req.body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date)
          ? req.body.date
          : new Date().toISOString().slice(0, 10);

      const cacheKey = `${todayIso}_${classLevel}_${language}`;
      const existing = dailyGkCache.get(cacheKey);
      if (!forceRefresh && existing && Date.now() - existing.cachedAt < 12 * 60 * 60 * 1000) {
        res.json({ ok: true, cached: true, ...(existing.data as Record<string, unknown>) });
        return;
      }

      const profile = CLASS_LEVEL_PROFILES[classLevel];
      const { headlines, sourceLabel } = await fetchPublicDailyHeadlines(todayIso);

      const languageRules =
        language === 'Hindi'
          ? `
- Write all capsule titles, highlights, quiz questions, options, and explanations in simple, accurate Hindi (Devanagari).
- Write listenText strictly in natural Devanagari Hindi suitable for an Indian female hi-IN voice.`
          : language === 'Hinglish'
            ? `
- Write capsule titles, highlights, quiz questions, options, and explanations in crisp, student-friendly Hinglish (Roman Hindi + English).
- CRITICAL: Write listenText STRICTLY in natural Devanagari script (with phonetic Devanagari for English terms like "इसरो", "सैटेलाइट", "सोलर सिस्टम") so an Indian female hi-IN voice reads it naturally without robotic English jumps!`
            : `
- Write all capsule titles, highlights, listenText, quiz questions, options, and explanations in clear, friendly Indian-school English.`;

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
1. For Primary (Class 1–3) and Junior (Class 4–6), keep facts cheerful, safe, inspiring, and age-appropriate (avoid distressing news; adapt positive science, nature, space, sports, India, or On-This-Day highlights from the feed plus curriculum GK).
2. For Middle (Class 7–8) and Senior (Class 9–12), include at least 2–3 real current affairs / science / On-This-Day highlights from today's headlines above alongside strong Indian & world GK.
3. Produce EXACTLY 5 capsules. Each highlight must be 2–3 clear, easy-to-remember sentences.
4. Each capsule must include a clear explainerTopic string (e.g., "How ISRO Satellites Orbit Earth" or "Solar System Planets for Kids") that works great when tapped to generate a Whiteboard Video Explainer.
5. Produce EXACTLY 5 quiz questions directly testing the 5 capsules above, each with 4 distinct options, a valid correctIndex (0-3), and a clear 1-2 line explanation.`;

      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: prompt,
        config: {
          systemInstruction:
            'You are a senior Indian school educator preparing safe, accurate, inspiring Daily General Knowledge & Current Affairs editions for Class 1 to Class 12. Always return valid JSON matching the schema.',
          responseMimeType: 'application/json',
          responseSchema: DAILY_GK_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const rawText = (response.text || '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty Daily GK response. Please retry.' });
        return;
      }

      const parsed = JSON.parse(rawText);
      const payload = {
        date: todayIso,
        classLevel,
        language,
        sourceSummary: sourceLabel,
        edition: parsed,
      };
      dailyGkCache.set(cacheKey, { data: payload, cachedAt: Date.now() });
      res.json({ ok: true, cached: false, ...payload });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load Daily GK edition.';
      console.error('Daily GK API error:', err);
      const statusCode =
        message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
          ? 429
          : message.includes('API_KEY') || message.includes('403')
            ? 403
            : 500;
      res.status(statusCode).json({ error: message });
    }
  });

  // 3) Natural Human-Like Teacher Voice TTS (gemini-3.8-flash-lite-tts)
  app.post('/api/gemini/tts', async (req, res) => {
    try {
      const rawText = String(req.body?.text || '').replace(/\s+/g, ' ').trim();
      const language = normalizeLanguage(req.body?.language);
      const requestedVoice = String(req.body?.voiceName || 'Kore').trim();
      const voiceName = ALLOWED_TTS_VOICES.has(requestedVoice) ? requestedVoice : 'Kore';

      if (!rawText) {
        res.status(400).json({ error: 'Text is required for speech generation.' });
        return;
      }

      const clippedText = rawText.slice(0, 1200);
      const cacheKey = `${voiceName}::${language}::${clippedText}`;
      const cachedWav = ttsAudioCache.get(cacheKey);
      if (cachedWav) {
        // Refresh LRU order
        ttsAudioCache.delete(cacheKey);
        ttsAudioCache.set(cacheKey, cachedWav);
        res.setHeader('Content-Type', 'audio/wav');
        res.setHeader('Cache-Control', 'private, max-age=3600');
        res.send(cachedWav);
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
      const response = await ttsAi.models.generateContent({
        model: TTS_MODEL_NAME,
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
      res.send(wavBuffer);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to generate natural voice audio.';
      console.error('Gemini TTS API error:', err);
      const statusCode =
        message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
          ? 429
          : message.includes('API_KEY') || message.includes('403')
            ? 403
            : 500;
      res.status(statusCode).json({ error: message });
    }
  });

  // 4) AI Chapter Photo Scanner -> Auto Homework Generator (Hindi, English, or Both)
  app.post('/api/gemini/scan-chapter-homework', async (req, res) => {
    try {
      const rawImages = Array.isArray(req.body?.images) ? req.body.images : [];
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
        const mimeType = String(img?.mimeType || 'image/jpeg').trim();
        const data = String(img?.data || '').replace(/^data:[^;]+;base64,/, '').trim();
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

      const rawLang = String(req.body?.language || 'Both').trim().toLowerCase();
      const hwLang: 'English' | 'Hindi' | 'Both' =
        rawLang === 'hindi' ? 'Hindi' : rawLang === 'english' ? 'English' : 'Both';
      const className = String(req.body?.className || 'School Student').trim().slice(0, 60);
      const subject = String(req.body?.subject || 'General').trim().slice(0, 60);
      const customInstruction = String(req.body?.customInstruction || '').trim().slice(0, 400);

      const includeMcqs = req.body?.includeMcqs !== false;
      const includeFillBlanks = req.body?.includeFillBlanks !== false;
      const includeShortAnswers = req.body?.includeShortAnswers !== false;
      const includeLongAnswers = req.body?.includeLongAnswers !== false;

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
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: {
          parts: [...imageParts, { text: promptText }],
        },
        config: {
          systemInstruction:
            'You are a senior Indian school curriculum educator. You accurately read handwritten or printed textbook photos (in English, Hindi, or mixed subjects) and design structured, error-free, age-appropriate student homework with accurate teacher answer keys.',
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
      res.json({
        ok: true,
        language: hwLang,
        pagesScanned: imageParts.length,
        homework,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to scan chapter pages.';
      console.error('Chapter Homework Scanner API error:', err);
      const statusCode =
        message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
          ? 429
          : message.includes('API_KEY') || message.includes('403')
            ? 403
            : 500;
      res.status(statusCode).json({ error: message });
    }
  });

  // Mount Vite middleware in development, or serve built dist/ in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SVIS Portal server running at http://0.0.0.0:${PORT}`);
  });
}

void startServer();
