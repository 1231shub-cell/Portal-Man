import { GoogleGenAI } from '@google/genai';

const TTS_MODEL_NAME = 'gemini-3.8-flash-lite-tts';
const TTS_FALLBACK_MODEL_NAME = 'gemini-3.8-flash-tts';
const ALLOWED_TTS_VOICES = new Set(['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir']);

interface ReqLike {
  method?: string;
  body?: unknown;
}

interface ResLike {
  status: (code: number) => ResLike;
  json: (payload: unknown) => unknown;
  send: (body: unknown) => unknown;
  setHeader: (name: string, value: string) => unknown;
}

let sharedTtsAi: GoogleGenAI | null = null;

function getTtsClient(apiKey: string): GoogleGenAI {
  if (!sharedTtsAi) {
    sharedTtsAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedTtsAi;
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
      res.status(500).json({ error: 'GEMINI_API_KEY is missing in Vercel Environment Variables.' });
      return;
    }

    const body = parseBody(req.body);
    const rawText = String(body.text || '').replace(/\s+/g, ' ').trim();
    if (!rawText) {
      res.status(400).json({ error: 'Text is required for speech generation.' });
      return;
    }

    const s = String(body.language || '').trim().toLowerCase();
    const language = s === 'hindi' ? 'Hindi' : s === 'hinglish' ? 'Hinglish' : 'English';
    const requestedVoice = String(body.voiceName || 'Kore').trim();
    const voiceName = ALLOWED_TTS_VOICES.has(requestedVoice) ? requestedVoice : 'Kore';
    const clippedText = rawText.slice(0, 4000);

    const isMaleVoice = voiceName === 'Charon' || voiceName === 'Fenrir';
    const personaGender = isMaleVoice ? 'Indian male school teacher' : 'Indian female school teacher';
    const voiceStyle =
      language === 'English'
        ? `Warm, friendly, natural ${personaGender} speaking clear, gentle Indian English to school kids with encouraging human warmth and smooth classroom pacing`
        : language === 'Hinglish'
          ? `Warm, affectionate, natural ${personaGender} explaining a school lesson to children in everyday conversational Hinglish with expressive human warmth and clear Hindi pronunciation`
          : `Warm, affectionate, natural ${personaGender} explaining a school lesson to children in pure, gentle, natural Hindi with expressive human intonation and encouraging classroom warmth`;

    const ttsAi = getTtsClient(apiKey);
    const buildParams = (model: string) => ({
      model,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: clippedText,
              speechMetadata: { style: voiceStyle },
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

    const isTransient = (msg: string) => {
      const lower = msg.toLowerCase();
      return (
        lower.includes('429') ||
        lower.includes('resource_exhausted') ||
        lower.includes('503') ||
        lower.includes('unavailable') ||
        lower.includes('high demand') ||
        lower.includes('overloaded') ||
        lower.includes('500') ||
        lower.includes('502') ||
        lower.includes('504')
      );
    };

    let response;
    try {
      response = await ttsAi.models.generateContent(buildParams(TTS_MODEL_NAME));
    } catch (primaryErr: unknown) {
      const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
      if (!isTransient(msg)) throw primaryErr;
      await new Promise((r) => setTimeout(r, 250));
      response = await ttsAi.models.generateContent(buildParams(TTS_FALLBACK_MODEL_NAME));
    }

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) {
      res.status(502).json({ error: 'Natural voice audio could not be generated right now.' });
      return;
    }

    const wavBuffer = Buffer.from(base64Audio, 'base64');
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.status(200).send(wavBuffer);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to generate natural voice audio.';
    const lower = message.toLowerCase();
    if (
      lower.includes('429') ||
      lower.includes('resource_exhausted') ||
      lower.includes('503') ||
      lower.includes('unavailable') ||
      lower.includes('high demand')
    ) {
      res.status(503).json({ error: 'Natural voice temporarily busy. Using backup voice automatically.' });
      return;
    }
    console.error('Vercel Gemini TTS error:', message);
    res.status(message.includes('API_KEY') || message.includes('403') ? 403 : 500).json({ error: 'Natural voice unavailable right now.' });
  }
}
