import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const MODEL_NAME = 'gemini-4-hydrogen';

interface ReqLike {
  method?: string;
  body?: unknown;
}

interface ResLike {
  status: (code: number) => ResLike;
  json: (payload: unknown) => unknown;
  setHeader: (name: string, value: string) => unknown;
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

    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents: prompt,
      config: {
        systemInstruction:
          'You are an expert Indian school educator creating animated whiteboard explainer video storyboards. Always return clean, valid JSON matching the exact schema.',
        responseMimeType: 'application/json',
        responseSchema: WHITEBOARD_SCHEMA,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const rawText = (response.text || '').trim();
    if (!rawText) {
      res.status(502).json({ error: 'AI returned an empty whiteboard storyboard. Please try again.' });
      return;
    }

    const storyboard = JSON.parse(rawText);
    res.status(200).json({ ok: true, language, storyboard });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to generate whiteboard explainer.';
    console.error('Vercel Whiteboard Explainer error:', message);
    const statusCode =
      message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
        ? 429
        : message.includes('API_KEY') || message.includes('403')
          ? 403
          : 500;
    res.status(statusCode).json({ error: message });
  }
}
