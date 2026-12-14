export type VoiceLanguageMode = 'Hindi' | 'English' | 'Hinglish';

export type NaturalVoiceId = 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir';

export interface VoiceOptionItem {
  uri: NaturalVoiceId;
  name: string;
  lang: string;
  label: string;
  recommended: boolean;
}

export interface SpeakIndianOptions {
  text: string;
  language: VoiceLanguageMode;
  speedMultiplier?: number;
  preferredVoiceUri?: string;
  startRatio?: number;
  onLoadingChange?: (loading: boolean) => void;
  onStart?: () => void;
  onProgress?: (ratio: number) => void;
  onEnd?: () => void;
  onError?: (err: string) => void;
}

export const DEFAULT_NATURAL_VOICE: NaturalVoiceId = 'Kore';

export const NATURAL_TEACHER_VOICES: VoiceOptionItem[] = [
  {
    uri: 'Kore',
    name: "Priya Ma'am",
    lang: 'hi-IN / en-IN',
    label: "Priya Ma'am — Warm & Natural (Recommended)",
    recommended: true,
  },
  {
    uri: 'Zephyr',
    name: "Ananya Ma'am",
    lang: 'hi-IN / en-IN',
    label: "Ananya Ma'am — Bright & Cheerful",
    recommended: false,
  },
  {
    uri: 'Puck',
    name: "Riya Ma'am",
    lang: 'hi-IN / en-IN',
    label: "Riya Ma'am — Friendly Storyteller",
    recommended: false,
  },
  {
    uri: 'Charon',
    name: 'Arjun Sir',
    lang: 'hi-IN / en-IN',
    label: 'Arjun Sir — Calm & Clear',
    recommended: false,
  },
  {
    uri: 'Fenrir',
    name: 'Kabir Sir',
    lang: 'hi-IN / en-IN',
    label: 'Kabir Sir — Energetic Teacher',
    recommended: false,
  },
];

const ALLOWED_VOICE_IDS = new Set<string>(NATURAL_TEACHER_VOICES.map((v) => v.uri));

// Tiny valid silent WAV (44 bytes + 2 samples) used to unlock mobile Safari/Chrome audio inside a user tap
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

const MAX_CLIENT_AUDIO_CACHE = 32;
const audioBlobUrlCache = new Map<string, string>();
const inflightTtsFetches = new Map<string, Promise<string>>();

let sharedAudioEl: HTMLAudioElement | null = null;
let audioUnlocked = false;
let activeSessionToken = 0;
let activeProgressTimer: ReturnType<typeof setInterval> | null = null;
let activeFetchAbort: AbortController | null = null;

function resolveNaturalVoiceId(preferred?: string): NaturalVoiceId {
  if (preferred && ALLOWED_VOICE_IDS.has(preferred)) {
    return preferred as NaturalVoiceId;
  }
  return DEFAULT_NATURAL_VOICE;
}

function getSharedAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!sharedAudioEl) {
    sharedAudioEl = new Audio();
    sharedAudioEl.preload = 'auto';
    sharedAudioEl.setAttribute('playsinline', 'true');
  }
  return sharedAudioEl;
}

/**
 * Call synchronously inside a click/tap handler before async fetches so mobile browsers
 * (iOS Safari / Android Chrome) allow subsequent natural voice audio playback without blocking.
 */
export function unlockAudioPlayback(): void {
  if (audioUnlocked) return;
  const audio = getSharedAudio();
  if (!audio) return;
  try {
    audio.src = SILENT_WAV_DATA_URI;
    audio.volume = 0.001;
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          audio.pause();
          audio.currentTime = 0;
          audio.volume = 1;
          audioUnlocked = true;
        })
        .catch(() => {
          audio.volume = 1;
        });
    } else {
      audio.volume = 1;
      audioUnlocked = true;
    }
  } catch {
    // Ignore autoplay unlock errors
  }
}

export function isSpeechSupported(): boolean {
  return typeof window !== 'undefined' && typeof Audio !== 'undefined';
}

export function getNaturalVoiceOptions(): VoiceOptionItem[] {
  return NATURAL_TEACHER_VOICES;
}

function makeCacheKey(text: string, language: VoiceLanguageMode, voiceId: NaturalVoiceId): string {
  return `${voiceId}::${language}::${text.slice(0, 4000)}`;
}

async function fetchNaturalAudioUrl(
  cleanText: string,
  language: VoiceLanguageMode,
  voiceId: NaturalVoiceId,
  signal?: AbortSignal
): Promise<string> {
  const key = makeCacheKey(cleanText, language, voiceId);
  const cached = audioBlobUrlCache.get(key);
  if (cached) {
    // Refresh LRU order
    audioBlobUrlCache.delete(key);
    audioBlobUrlCache.set(key, cached);
    return cached;
  }

  const existingInflight = inflightTtsFetches.get(key);
  if (existingInflight) {
    return existingInflight;
  }

  const fetchPromise = (async () => {
    const res = await fetch('/api/gemini/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: cleanText,
        language,
        voiceName: voiceId,
      }),
      signal,
    });

    if (!res.ok) {
      let msg = `Natural voice request failed (${res.status})`;
      try {
        const errJson = (await res.json()) as { error?: string };
        if (errJson?.error) msg = errJson.error;
      } catch {
        // Ignore JSON parse error
      }
      throw new Error(msg);
    }

    const blob = await res.blob();
    if (!blob || blob.size < 64) {
      throw new Error('Received empty audio clip.');
    }

    const blobUrl = URL.createObjectURL(blob);
    if (audioBlobUrlCache.size >= MAX_CLIENT_AUDIO_CACHE) {
      const oldestKey = audioBlobUrlCache.keys().next().value;
      if (oldestKey) {
        const oldUrl = audioBlobUrlCache.get(oldestKey);
        if (oldUrl) {
          try {
            URL.revokeObjectURL(oldUrl);
          } catch {
            // Ignore revoke error
          }
        }
        audioBlobUrlCache.delete(oldestKey);
      }
    }
    audioBlobUrlCache.set(key, blobUrl);
    return blobUrl;
  })();

  inflightTtsFetches.set(key, fetchPromise);
  try {
    return await fetchPromise;
  } finally {
    inflightTtsFetches.delete(key);
  }
}

/**
 * Quietly prefetch the next scene's natural voice audio in the background so scene transitions
 * happen with zero delay.
 */
export function prefetchIndianVoice(
  text: string,
  language: VoiceLanguageMode,
  preferredVoiceUri?: string
): void {
  const cleanText = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleanText) return;
  const voiceId = resolveNaturalVoiceId(preferredVoiceUri);
  const key = makeCacheKey(cleanText, language, voiceId);
  if (audioBlobUrlCache.has(key) || inflightTtsFetches.has(key)) return;
  void fetchNaturalAudioUrl(cleanText, language, voiceId).catch(() => {
    // Silent background prefetch failure — will retry on demand
  });
}

export function setIndianVoiceSpeed(speedMultiplier: number): void {
  const audio = getSharedAudio();
  if (audio && !audio.paused) {
    audio.playbackRate = Math.min(1.5, Math.max(0.75, speedMultiplier));
  }
}

export function seekIndianVoiceRatio(ratio: number): boolean {
  const audio = getSharedAudio();
  if (!audio || !audio.duration || !Number.isFinite(audio.duration) || audio.duration <= 0) {
    return false;
  }
  const clamped = Math.max(0, Math.min(0.99, ratio));
  try {
    audio.currentTime = clamped * audio.duration;
    return true;
  } catch {
    return false;
  }
}

export function stopIndianVoice(): void {
  activeSessionToken += 1;
  if (activeProgressTimer) {
    clearInterval(activeProgressTimer);
    activeProgressTimer = null;
  }
  if (activeFetchAbort) {
    try {
      activeFetchAbort.abort();
    } catch {
      // Ignore abort error
    }
    activeFetchAbort = null;
  }
  if (sharedAudioEl) {
    try {
      sharedAudioEl.onended = null;
      sharedAudioEl.onerror = null;
      sharedAudioEl.onplay = null;
      sharedAudioEl.pause();
      sharedAudioEl.currentTime = 0;
    } catch {
      // Ignore audio pause errors
    }
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore WebView speech cancel errors
    }
  }
}

function speakWithBrowserFallback(
  cleanText: string,
  language: VoiceLanguageMode,
  speedMultiplier: number,
  token: number,
  onStart?: () => void,
  onProgress?: (ratio: number) => void,
  onEnd?: () => void,
  onError?: (err: string) => void
): void {
  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    typeof SpeechSynthesisUtterance === 'undefined'
  ) {
    onError?.('Voice playback unavailable right now.');
    return;
  }

  const utterance = new SpeechSynthesisUtterance(cleanText);
  utterance.lang = language === 'English' ? 'en-IN' : 'hi-IN';
  utterance.rate = Math.min(1.4, Math.max(0.75, 0.95 * speedMultiplier));
  utterance.pitch = 1.05;

  const startedAt = Date.now();
  const estimatedMs = Math.max(2400, (cleanText.split(' ').length / (2.25 * speedMultiplier)) * 1000);

  utterance.onstart = () => {
    if (token !== activeSessionToken) return;
    onStart?.();
    onProgress?.(0.05);
  };
  utterance.onend = () => {
    if (token !== activeSessionToken) return;
    if (activeProgressTimer) {
      clearInterval(activeProgressTimer);
      activeProgressTimer = null;
    }
    onProgress?.(1);
    onEnd?.();
  };
  utterance.onerror = () => {
    if (token !== activeSessionToken) return;
    if (activeProgressTimer) {
      clearInterval(activeProgressTimer);
      activeProgressTimer = null;
    }
    onError?.('Voice playback interrupted.');
  };

  activeProgressTimer = setInterval(() => {
    if (token !== activeSessionToken) {
      if (activeProgressTimer) clearInterval(activeProgressTimer);
      return;
    }
    onProgress?.(Math.min(0.95, (Date.now() - startedAt) / estimatedMs));
  }, 240);

  try {
    window.speechSynthesis.speak(utterance);
  } catch {
    onError?.('Voice playback unavailable.');
  }
}

export async function speakWithIndianVoice(options: SpeakIndianOptions): Promise<void> {
  const {
    text,
    language,
    speedMultiplier = 1,
    preferredVoiceUri,
    startRatio = 0,
    onLoadingChange,
    onStart,
    onProgress,
    onEnd,
    onError,
  } = options;

  stopIndianVoice();
  const token = activeSessionToken;
  const cleanText = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleanText) {
    onEnd?.();
    return;
  }

  const audio = getSharedAudio();
  if (!audio) {
    onError?.('Audio playback is not supported in this browser.');
    return;
  }

  const voiceId = resolveNaturalVoiceId(preferredVoiceUri);
  const controller = new AbortController();
  activeFetchAbort = controller;

  onLoadingChange?.(true);
  try {
    const blobUrl = await fetchNaturalAudioUrl(cleanText, language, voiceId, controller.signal);
    if (token !== activeSessionToken) {
      onLoadingChange?.(false);
      return;
    }
    onLoadingChange?.(false);

    const clampedStart = Math.max(0, Math.min(0.96, startRatio || 0));
    audio.src = blobUrl;
    audio.volume = 1;
    audio.playbackRate = Math.min(1.5, Math.max(0.75, speedMultiplier));

    let appliedStartSeek = clampedStart <= 0.005;
    const applyStartSeekIfReady = () => {
      if (appliedStartSeek) return;
      if (audio.duration && Number.isFinite(audio.duration) && audio.duration > 0) {
        appliedStartSeek = true;
        try {
          audio.currentTime = clampedStart * audio.duration;
        } catch {
          // Ignore seek errors on early load
        }
      }
    };

    audio.onloadedmetadata = applyStartSeekIfReady;
    audio.onplay = () => {
      if (token !== activeSessionToken) return;
      applyStartSeekIfReady();
      onStart?.();
      onProgress?.(Math.max(0.01, clampedStart));
    };

    audio.onended = () => {
      if (token !== activeSessionToken) return;
      if (activeProgressTimer) {
        clearInterval(activeProgressTimer);
        activeProgressTimer = null;
      }
      onProgress?.(1);
      onEnd?.();
    };

    audio.onerror = () => {
      if (token !== activeSessionToken) return;
      if (activeProgressTimer) {
        clearInterval(activeProgressTimer);
        activeProgressTimer = null;
      }
      speakWithBrowserFallback(cleanText, language, speedMultiplier, token, onStart, onProgress, onEnd, onError);
    };

    activeProgressTimer = setInterval(() => {
      if (token !== activeSessionToken) {
        if (activeProgressTimer) clearInterval(activeProgressTimer);
        return;
      }
      applyStartSeekIfReady();
      if (audio.duration && Number.isFinite(audio.duration) && audio.duration > 0) {
        const ratio = Math.min(0.995, Math.max(0.01, audio.currentTime / audio.duration));
        onProgress?.(ratio);
      }
    }, 120);

    await audio.play();
    audioUnlocked = true;
  } catch (err: unknown) {
    onLoadingChange?.(false);
    if (token !== activeSessionToken) return;
    if (err instanceof DOMException && err.name === 'AbortError') return;

    // Graceful offline / rate-limit fallback so student still hears explanation
    speakWithBrowserFallback(cleanText, language, speedMultiplier, token, onStart, onProgress, onEnd, onError);
  }
}

export function getVoiceTestSample(language: VoiceLanguageMode): string {
  if (language === 'English') {
    return 'Hello dear students! Welcome to our Doubt Solver classroom. Ask any question and I will explain it step by step in a simple, easy way.';
  }
  if (language === 'Hinglish') {
    return 'Namaste bachon! Doubt Solver classroom mein aapka swagat hai. Koi bhi topic ya question puchho, main aapko bahut aasaan tareeke se samjhaungi!';
  }
  return 'नमस्ते बच्चों! डाउट सॉल्वर क्लासरूम में आपका स्वागत है। कोई भी सवाल या टॉपिक पूछिए, मैं आपको बहुत आसान और प्यारे तरीके से समझाऊँगी।';
}
