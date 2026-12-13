import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Volume2,
  Square,
  Lightbulb,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Loader2,
  AlertCircle,
  Trophy,
  RotateCcw,
  ArrowRight,
  BookOpen,
  Star,
} from 'lucide-react';
import {
  type VoiceLanguageMode,
  speakWithIndianVoice,
  unlockAudioPlayback,
  stopIndianVoice,
} from '../utils/indianVoice';

export type GkClassLevel = 'primary' | 'junior' | 'middle' | 'senior';

export interface DailyGkCapsule {
  id: string;
  category: string;
  title: string;
  highlight: string;
  listenText: string;
  explainerTopic: string;
}

export interface DailyGkQuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface DailyGkEdition {
  dateLabel: string;
  classLevelLabel: string;
  capsules: DailyGkCapsule[];
  quiz: DailyGkQuizQuestion[];
}

interface CachedDailyGkRecord {
  date: string;
  classLevel: GkClassLevel;
  language: VoiceLanguageMode;
  sourceSummary: string;
  edition: DailyGkEdition;
}

interface ShuffledQuizItem {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface SchoolDailyGKProps {
  onExplainTopic?: (topic: string, language: VoiceLanguageMode) => void;
  isActive?: boolean;
}

const STORAGE_LEVEL_KEY = 'selected_gk_class_level';
const STORAGE_LANG_KEY = 'selected_gk_language';

const CLASS_LEVEL_OPTIONS: Array<{
  id: GkClassLevel;
  emoji: string;
  title: string;
  grades: string;
  subtitle: string;
  activeCard: string;
  idleCard: string;
  badgeBg: string;
}> = [
  {
    id: 'primary',
    emoji: '🌱',
    title: 'Primary',
    grades: 'Class 1 – 3',
    subtitle: 'Animals, fruits, national symbols, good habits & solar system',
    activeCard: 'bg-amber-50 border-amber-400 ring-2 ring-amber-300/70 shadow-sm',
    idleCard: 'bg-white border-slate-200 hover:border-amber-300 hover:bg-amber-50/40',
    badgeBg: 'bg-amber-100 text-amber-900',
  },
  {
    id: 'junior',
    emoji: '🌿',
    title: 'Junior',
    grades: 'Class 4 – 6',
    subtitle: 'States & capitals, science facts, inventions, sports & news',
    activeCard: 'bg-emerald-50 border-emerald-500 ring-2 ring-emerald-300/70 shadow-sm',
    idleCard: 'bg-white border-slate-200 hover:border-emerald-300 hover:bg-emerald-50/40',
    badgeBg: 'bg-emerald-100 text-emerald-900',
  },
  {
    id: 'middle',
    emoji: '📘',
    title: 'Middle',
    grades: 'Class 7 – 8',
    subtitle: 'History, geography, constitution, discoveries & India news',
    activeCard: 'bg-sky-50 border-sky-500 ring-2 ring-sky-300/70 shadow-sm',
    idleCard: 'bg-white border-slate-200 hover:border-sky-300 hover:bg-sky-50/40',
    badgeBg: 'bg-sky-100 text-sky-900',
  },
  {
    id: 'senior',
    emoji: '🎯',
    title: 'Senior',
    grades: 'Class 9 – 12',
    subtitle: 'National & world current affairs, ISRO/tech, economy & summits',
    activeCard: 'bg-indigo-50 border-indigo-500 ring-2 ring-indigo-300/70 shadow-sm',
    idleCard: 'bg-white border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40',
    badgeBg: 'bg-indigo-100 text-indigo-900',
  },
];

const CAPSULE_ACCENTS = [
  { circle: 'bg-sky-600 text-white', border: 'border-sky-200/90', soft: 'bg-sky-50/60 border-sky-100' },
  { circle: 'bg-emerald-600 text-white', border: 'border-emerald-200/90', soft: 'bg-emerald-50/60 border-emerald-100' },
  { circle: 'bg-amber-500 text-white', border: 'border-amber-200/90', soft: 'bg-amber-50/60 border-amber-100' },
  { circle: 'bg-indigo-600 text-white', border: 'border-indigo-200/90', soft: 'bg-indigo-50/60 border-indigo-100' },
  { circle: 'bg-rose-500 text-white', border: 'border-rose-200/90', soft: 'bg-rose-50/60 border-rose-100' },
];

function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getCacheKey(date: string, level: GkClassLevel, lang: VoiceLanguageMode): string {
  return `svis_daily_gk_v1_${date}_${level}_${lang}`;
}

function inferLevelFromLoggedInStudent(): GkClassLevel {
  try {
    const raw = localStorage.getItem('svis_live_student_session_v5') || localStorage.getItem('svis_student_session');
    if (raw) {
      const parsed = JSON.parse(raw) as { studentClass?: string };
      const cls = String(parsed?.studentClass || '').toLowerCase();
      if (cls.includes('nursery') || cls.includes('lkg') || cls.includes('ukg')) return 'primary';
      const match = cls.match(/(\d+)/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num <= 3) return 'primary';
        if (num <= 6) return 'junior';
        if (num <= 8) return 'middle';
        return 'senior';
      }
    }
  } catch {
    // Ignore
  }
  return 'junior';
}

function readSavedLevel(): GkClassLevel {
  try {
    const raw = localStorage.getItem(STORAGE_LEVEL_KEY);
    if (raw === 'primary' || raw === 'junior' || raw === 'middle' || raw === 'senior') {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return inferLevelFromLoggedInStudent();
}

function readSavedLanguage(): VoiceLanguageMode {
  try {
    const raw = localStorage.getItem(STORAGE_LANG_KEY);
    if (raw === 'Hindi' || raw === 'English' || raw === 'Hinglish') {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return 'Hinglish';
}

function shuffleQuizQuestions(quiz: DailyGkQuizQuestion[]): ShuffledQuizItem[] {
  return (quiz || []).slice(0, 5).map((q, qIdx) => {
    const opts = Array.isArray(q.options) ? q.options.slice(0, 4) : [];
    const safeCorrectIdx = Math.min(Math.max(0, Number(q.correctIndex) || 0), Math.max(0, opts.length - 1));
    const tagged = opts.map((text, idx) => ({ text, isCorrect: idx === safeCorrectIdx }));
    for (let i = tagged.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [tagged[i], tagged[j]] = [tagged[j], tagged[i]];
    }
    const newCorrectIdx = Math.max(0, tagged.findIndex((item) => item.isCorrect));
    return {
      id: q.id || `q_${qIdx + 1}`,
      question: q.question,
      options: tagged.map((item) => item.text),
      correctIndex: newCorrectIdx,
      explanation: q.explanation,
    };
  });
}

export const SchoolDailyGK: React.FC<SchoolDailyGKProps> = ({ onExplainTopic, isActive = true }) => {
  const [classLevel, setClassLevel] = useState<GkClassLevel>(() => readSavedLevel());
  const [language, setLanguage] = useState<VoiceLanguageMode>(() => readSavedLanguage());
  const [record, setRecord] = useState<CachedDailyGkRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  // Interactive 5-Question Quiz state
  const [quizOpen, setQuizOpen] = useState(false);
  const [shuffledQuiz, setShuffledQuiz] = useState<ShuffledQuizItem[]>([]);
  const [currentQIdx, setCurrentQIdx] = useState(0);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, number>>({});
  const [quizFinished, setQuizFinished] = useState(false);

  const requestCounterRef = useRef(0);

  const stopAudio = useCallback(() => {
    stopIndianVoice();
    setSpeakingId(null);
  }, []);

  useEffect(() => {
    if (!isActive) {
      stopAudio();
    }
  }, [isActive, stopAudio]);

  useEffect(() => {
    return () => {
      stopIndianVoice();
    };
  }, []);

  const loadDailyEdition = useCallback(
    async (level: GkClassLevel, lang: VoiceLanguageMode, forceRefresh = false) => {
      stopAudio();
      setQuizOpen(false);
      setQuizFinished(false);
      setSelectedAnswers({});
      setCurrentQIdx(0);
      setErrorMsg('');

      const today = getTodayIsoDate();
      const cacheKey = getCacheKey(today, level, lang);

      if (!forceRefresh) {
        try {
          const cachedRaw = localStorage.getItem(cacheKey);
          if (cachedRaw) {
            const parsed = JSON.parse(cachedRaw) as CachedDailyGkRecord;
            if (parsed?.edition?.capsules?.length >= 5) {
              setRecord(parsed);
              setLoading(false);
              return;
            }
          }
        } catch {
          // Ignore corrupted cache
        }
      }

      const reqId = ++requestCounterRef.current;
      setLoading(true);
      try {
        const res = await fetch('/api/gemini/daily-gk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            classLevel: level,
            language: lang,
            date: today,
            forceRefresh,
          }),
        });
        const data = await res.json();
        if (reqId !== requestCounterRef.current) return;
        if (!res.ok || !data?.edition?.capsules?.length) {
          throw new Error(data?.error || 'Could not load Today’s Daily GK. Please tap Retry.');
        }

        const freshRecord: CachedDailyGkRecord = {
          date: data.date || today,
          classLevel: level,
          language: lang,
          sourceSummary: data.sourceSummary || 'Daily School GK & World Events',
          edition: data.edition as DailyGkEdition,
        };
        setRecord(freshRecord);
        try {
          localStorage.setItem(cacheKey, JSON.stringify(freshRecord));
        } catch {
          // Ignore storage quota errors
        }
      } catch (err: unknown) {
        if (reqId !== requestCounterRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch Daily GK right now.');
      } finally {
        if (reqId === requestCounterRef.current) {
          setLoading(false);
        }
      }
    },
    [stopAudio]
  );

  // Only load when this Student Portal tab is actually active
  useEffect(() => {
    if (!isActive) return;
    void loadDailyEdition(classLevel, language, false);
  }, [isActive, classLevel, language, loadDailyEdition]);

  const handleSelectLevel = (level: GkClassLevel) => {
    setClassLevel(level);
    try {
      localStorage.setItem(STORAGE_LEVEL_KEY, level);
    } catch {
      // Ignore
    }
  };

  const handleSelectLanguage = (lang: VoiceLanguageMode) => {
    setLanguage(lang);
    try {
      localStorage.setItem(STORAGE_LANG_KEY, lang);
    } catch {
      // Ignore
    }
  };

  const handleListenCapsule = (capsule: DailyGkCapsule) => {
    unlockAudioPlayback();
    if (speakingId === capsule.id) {
      stopAudio();
      return;
    }
    setSpeakingId(capsule.id);
    void speakWithIndianVoice({
      text: capsule.listenText || `${capsule.title}. ${capsule.highlight}`,
      language,
      onEnd: () => setSpeakingId(null),
      onError: () => setSpeakingId(null),
    });
  };

  const handleStartQuiz = () => {
    if (!record?.edition?.quiz?.length) return;
    stopAudio();
    setShuffledQuiz(shuffleQuizQuestions(record.edition.quiz));
    setSelectedAnswers({});
    setCurrentQIdx(0);
    setQuizFinished(false);
    setQuizOpen(true);
  };

  const handleAnswerSelect = (optionIdx: number) => {
    if (selectedAnswers[currentQIdx] !== undefined) return;
    setSelectedAnswers((prev) => ({ ...prev, [currentQIdx]: optionIdx }));
  };

  const activeProfile = CLASS_LEVEL_OPTIONS.find((opt) => opt.id === classLevel) || CLASS_LEVEL_OPTIONS[1];
  const quizScore = shuffledQuiz.reduce(
    (acc, q, idx) => (selectedAnswers[idx] === q.correctIndex ? acc + 1 : acc),
    0
  );

  return (
    <div className="svis-edu-module w-full text-slate-900">
      {/* Bright Morning Assembly GK Header Banner */}
      <div className="rounded-2xl bg-gradient-to-br from-emerald-600 via-teal-600 to-cyan-700 text-white p-5 sm:p-6 mb-5 shadow-md">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-white/20 border border-white/30 flex items-center justify-center shrink-0 text-2xl">
              🎓
            </div>
            <div>
              <p className="text-xs font-semibold text-emerald-100 m-0 mb-0.5">
                Today&apos;s Edition · {record?.edition?.dateLabel || getTodayIsoDate()} · {activeProfile.title} ({activeProfile.grades})
              </p>
              <h3 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight m-0 leading-tight">
                Daily GK &amp; Quiz (दैनिक सामान्य ज्ञान)
              </h3>
              <p className="text-xs sm:text-sm text-teal-100 mt-1 m-0">
                रोज़ाना 5 नई मज़ेदार बातें, ऑडियो के साथ सुनें और 5 सवालों का क्विज़ खेलें!
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1 p-1 bg-white/15 border border-white/25 rounded-xl">
              {(['Hindi', 'English', 'Hinglish'] as VoiceLanguageMode[]).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => handleSelectLanguage(lang)}
                  className={`px-3 py-1.5 min-h-[36px] text-xs font-bold rounded-lg transition-all whitespace-nowrap ${
                    language === lang
                      ? 'bg-white text-emerald-900 shadow-xs'
                      : 'bg-transparent text-white hover:bg-white/10'
                  }`}
                >
                  {lang}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={() => void loadDailyEdition(classLevel, language, true)}
              className="flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 disabled:opacity-50 text-xs font-bold text-white transition-colors whitespace-nowrap"
              title="Refresh Today's GK"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>
      </div>

      {/* 4 Colorful Kid-Friendly Class Level Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 mb-5">
        {CLASS_LEVEL_OPTIONS.map((tier) => {
          const isTierActive = classLevel === tier.id;
          return (
            <button
              key={tier.id}
              type="button"
              onClick={() => handleSelectLevel(tier.id)}
              className={`text-left p-3.5 rounded-2xl border-2 transition-all ${
                isTierActive ? tier.activeCard : tier.idleCard
              }`}
            >
              <div className="flex items-center gap-2 mb-1">
                <span className="text-xl leading-none">{tier.emoji}</span>
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-slate-900 leading-tight truncate">
                    {tier.title}
                  </div>
                  <div className="text-[11px] font-bold text-slate-600">{tier.grades}</div>
                </div>
              </div>
              <p className="text-[11px] sm:text-xs text-slate-600 leading-snug mt-1.5 m-0 line-clamp-2">
                {tier.subtitle}
              </p>
            </button>
          );
        })}
      </div>

      {/* Error State */}
      {errorMsg && !loading && (
        <div className="bg-rose-50 border-2 border-rose-200 rounded-2xl p-5 mb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm text-rose-900">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-rose-600" />
            <div>
              <p className="font-extrabold m-0">Aaj ka GK load nahi ho paya</p>
              <p className="text-xs text-rose-700 mt-0.5 m-0">{errorMsg}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadDailyEdition(classLevel, language, true)}
            className="px-4 py-2.5 min-h-[42px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold whitespace-nowrap self-start sm:self-auto"
          >
            🔄 Try Again
          </button>
        </div>
      )}

      {/* Loading State */}
      {loading && (
        <div className="bg-white border-2 border-emerald-200 rounded-2xl p-9 text-center shadow-sm">
          <div className="w-14 h-14 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto mb-3">
            <Loader2 className="w-7 h-7 animate-spin" />
          </div>
          <h4 className="text-base sm:text-lg font-extrabold text-slate-900 m-0 mb-1">
            Aaj ke 5 GK Capsules taiyaar ho rahe hain...
          </h4>
          <p className="text-xs sm:text-sm text-slate-600 m-0">
            {activeProfile.title} ({activeProfile.grades}) ke liye {language} mein fresh current affairs aur quiz load ho raha hai.
          </p>
        </div>
      )}

      {/* Capsules Feed View */}
      {!loading && record && !quizOpen && (
        <div>
          {/* Top Action Strip */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 bg-white rounded-2xl border border-emerald-200/80 p-3.5 sm:p-4 shadow-xs">
            <div className="text-xs font-semibold text-slate-600 flex items-center gap-2 flex-wrap">
              <BookOpen className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{record.sourceSummary}</span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-800 font-bold">5 Daily Capsules</span>
            </div>

            <button
              type="button"
              onClick={handleStartQuiz}
              className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white text-sm font-extrabold shadow-xs transition-all whitespace-nowrap"
            >
              <Trophy className="w-4 h-4" />
              <span>🎯 Take Today&apos;s 5-Question Quiz</span>
            </button>
          </div>

          {/* 5 Vibrant GK Capsules */}
          <div className="space-y-4">
            {record.edition.capsules.slice(0, 5).map((cap, idx) => {
              const isSpeaking = speakingId === cap.id;
              const style = CAPSULE_ACCENTS[idx % CAPSULE_ACCENTS.length];
              return (
                <article
                  key={`cap-${cap.id ?? idx}-${idx}`}
                  className={`bg-white border-2 ${style.border} rounded-2xl p-4 sm:p-5 shadow-xs transition-all`}
                >
                  <div className="flex items-start gap-3 mb-3">
                    <div
                      className={`w-9 h-9 rounded-xl ${style.circle} flex items-center justify-center font-extrabold text-sm tabular-nums shrink-0 shadow-xs`}
                    >
                      {idx + 1}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-xs text-slate-500 mb-0.5 flex-wrap">
                        <span className="font-bold text-slate-700">{cap.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>Did You Know? / आज की खास बात</span>
                      </div>
                      <h4 className="text-base sm:text-lg font-extrabold text-slate-900 leading-snug m-0">
                        {cap.title}
                      </h4>
                    </div>
                  </div>

                  {/* Warm Reading Highlight Box */}
                  <div className={`rounded-xl border ${style.soft} p-3.5 mb-3.5`}>
                    <p className="text-sm text-slate-800 leading-relaxed m-0">
                      {cap.highlight}
                    </p>
                  </div>

                  {/* Mobile-Friendly Action Buttons */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => handleListenCapsule(cap)}
                      className={`flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-xs sm:text-sm font-extrabold transition-all whitespace-nowrap ${
                        isSpeaking
                          ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-xs'
                          : 'bg-emerald-50 hover:bg-emerald-100 border-2 border-emerald-200 text-emerald-900'
                      }`}
                    >
                      {isSpeaking ? (
                        <Square className="w-4 h-4" />
                      ) : (
                        <Volume2 className="w-4 h-4 text-emerald-700" />
                      )}
                      <span>{isSpeaking ? 'Stop Audio' : '🎧 Listen (सुनें)'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        stopAudio();
                        onExplainTopic?.(cap.explainerTopic || cap.title, language);
                      }}
                      className="flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl border-2 border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-900 text-xs sm:text-sm font-extrabold transition-all whitespace-nowrap"
                    >
                      <Lightbulb className="w-4 h-4 text-sky-700" />
                      <span>💡 Explain in Doubt Solver</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Bottom Celebratory Quiz Invitation */}
          <div className="mt-5 rounded-2xl bg-gradient-to-r from-amber-50 via-orange-50 to-yellow-50 border-2 border-amber-200 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h4 className="text-base font-extrabold text-amber-950 m-0">
                🏆 Ready for Today&apos;s 5-Question GK Challenge?
              </h4>
              <p className="text-xs sm:text-sm text-amber-900/80 mt-1 m-0">
                Apne 5 capsules revise karein aur dekhein aap 5 mein se kitne stars jeette hain!
              </p>
            </div>
            <button
              type="button"
              onClick={handleStartQuiz}
              className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-3 min-h-[46px] rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white text-sm font-extrabold shadow-sm transition-all whitespace-nowrap"
            >
              <span>🎯 Start GK Quiz</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Joyful Interactive 5-Question Quiz */}
      {!loading && quizOpen && shuffledQuiz.length > 0 && (
        <div className="bg-white border-2 border-emerald-200 rounded-2xl p-5 sm:p-6 shadow-sm">
          <div className="flex items-center justify-between gap-3 pb-4 mb-5 border-b border-slate-100 flex-wrap">
            <div>
              <p className="text-xs font-bold text-emerald-700 m-0">
                {activeProfile.emoji} {activeProfile.title} ({activeProfile.grades}) · Daily GK Quiz
              </p>
              <h4 className="text-lg font-extrabold text-slate-900 m-0">
                {quizFinished
                  ? `Quiz Complete — ${quizScore} / ${shuffledQuiz.length} Correct!`
                  : `Question ${currentQIdx + 1} of ${shuffledQuiz.length}`}
              </h4>
            </div>
            <button
              type="button"
              onClick={() => setQuizOpen(false)}
              className="px-3.5 py-2 min-h-[40px] rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 whitespace-nowrap"
            >
              ← Back to GK Capsules
            </button>
          </div>

          {!quizFinished ? (
            (() => {
              const q = shuffledQuiz[currentQIdx];
              const chosen = selectedAnswers[currentQIdx];
              const answered = chosen !== undefined;
              const isCorrect = answered && chosen === q.correctIndex;

              return (
                <div>
                  {/* Fun Numbered Question Progress Dots */}
                  <div className="flex items-center gap-2 mb-5">
                    {shuffledQuiz.map((_, qDotIdx) => {
                      const dotAns = selectedAnswers[qDotIdx];
                      const dotOk = dotAns !== undefined && dotAns === shuffledQuiz[qDotIdx].correctIndex;
                      let dotClass = 'bg-slate-100 text-slate-500 border-slate-200';
                      if (dotAns !== undefined) {
                        dotClass = dotOk
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-rose-500 text-white border-rose-500';
                      } else if (qDotIdx === currentQIdx) {
                        dotClass = 'bg-amber-400 text-slate-950 border-amber-500';
                      }
                      return (
                        <div
                          key={qDotIdx}
                          className={`flex-1 h-8 rounded-lg border text-xs font-extrabold flex items-center justify-center tabular-nums transition-colors ${dotClass}`}
                        >
                          Q{qDotIdx + 1}
                        </div>
                      );
                    })}
                  </div>

                  <h5 className="text-base sm:text-lg font-extrabold text-slate-900 mb-4 leading-snug">
                    {q.question}
                  </h5>

                  <div className="space-y-2.5 mb-5">
                    {q.options.map((opt, optIdx) => {
                      const isThisChosen = chosen === optIdx;
                      const isThisCorrect = optIdx === q.correctIndex;
                      let btnStyle =
                        'bg-slate-50/70 border-slate-200 text-slate-900 hover:bg-sky-50 hover:border-sky-300';
                      let statusLabel = '';

                      if (answered) {
                        if (isThisCorrect) {
                          btnStyle = 'bg-emerald-50 border-emerald-500 text-emerald-950 font-extrabold';
                          statusLabel = 'Correct';
                        } else if (isThisChosen) {
                          btnStyle = 'bg-rose-50 border-rose-400 text-rose-900';
                          statusLabel = 'Your Pick';
                        } else {
                          btnStyle = 'bg-slate-50 border-slate-200 text-slate-400';
                        }
                      }

                      return (
                        <button
                          key={optIdx}
                          type="button"
                          disabled={answered}
                          onClick={() => handleAnswerSelect(optIdx)}
                          className={`w-full text-left px-4 py-3.5 min-h-[50px] rounded-xl border-2 text-sm flex items-center justify-between gap-3 transition-all ${btnStyle}`}
                        >
                          <span className="flex items-center gap-3">
                            <span className="w-7 h-7 rounded-lg bg-white border border-slate-200 flex items-center justify-center font-mono text-xs font-extrabold text-slate-700 shrink-0">
                              {String.fromCharCode(65 + optIdx)}
                            </span>
                            <span>{opt}</span>
                          </span>
                          {statusLabel && (
                            <span className="flex items-center gap-1 text-xs font-extrabold shrink-0">
                              {isThisCorrect ? (
                                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                              ) : (
                                <XCircle className="w-4 h-4 text-rose-600" />
                              )}
                              <span>{statusLabel}</span>
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {answered && (
                    <div
                      className={`rounded-xl p-4 mb-5 border-2 text-sm ${
                        isCorrect
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                          : 'bg-amber-50 border-amber-200 text-amber-950'
                      }`}
                    >
                      <p className="font-extrabold mb-1 m-0">
                        {isCorrect ? '🎉 Shabash! Bilkul Sahi Jawab!' : '💡 Achhi Koshish! Sahi jaankari dekhein:'}
                      </p>
                      <p className="text-xs sm:text-sm leading-relaxed m-0">{q.explanation}</p>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                    <span className="text-xs font-bold text-slate-600 tabular-nums">
                      Score: {quizScore} / {shuffledQuiz.length}
                    </span>
                    <button
                      type="button"
                      disabled={!answered}
                      onClick={() => {
                        if (currentQIdx + 1 < shuffledQuiz.length) {
                          setCurrentQIdx((i) => i + 1);
                        } else {
                          setQuizFinished(true);
                        }
                      }}
                      className="flex items-center gap-1.5 px-5 py-2.5 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-sm font-extrabold transition-colors whitespace-nowrap"
                    >
                      <span>{currentQIdx + 1 < shuffledQuiz.length ? 'Next Question' : 'See My Result'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })()
          ) : (
            <div>
              {/* Celebratory Score Trophy Banner */}
              <div className="text-center py-7 px-4 bg-gradient-to-br from-amber-50 via-yellow-50 to-emerald-50 rounded-2xl border-2 border-amber-200 mb-6">
                <Trophy className="w-12 h-12 text-amber-500 mx-auto mb-2" />
                <div className="flex items-center justify-center gap-1.5 mb-2">
                  {shuffledQuiz.map((_, idx) => (
                    <Star
                      key={idx}
                      className={`w-6 h-6 ${
                        idx < quizScore ? 'text-amber-400 fill-amber-400' : 'text-slate-300'
                      }`}
                    />
                  ))}
                </div>
                <p className="text-3xl font-extrabold text-slate-900 tabular-nums m-0">
                  {quizScore} / {shuffledQuiz.length}
                </p>
                <p className="text-sm font-semibold text-slate-700 mt-1 mb-4">
                  {quizScore === shuffledQuiz.length
                    ? '🌟 Champion! Aapne aaj ke sabhi 5 sawalon ke sahi jawab diye!'
                    : quizScore >= 3
                      ? '👏 Bahut Badhiya! Aapki GK taiyaari kaafi acchi hai!'
                      : '💪 Acchi shuruwat! Capsules ek baar phir padh kar dobara try karein.'}
                </p>
                <div className="flex items-center justify-center gap-3 flex-wrap">
                  <button
                    type="button"
                    onClick={handleStartQuiz}
                    className="flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-extrabold"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Play Again (Shuffled)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuizOpen(false)}
                    className="px-4 py-2.5 min-h-[44px] rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs sm:text-sm font-bold text-slate-700"
                  >
                    Back to Capsules
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {shuffledQuiz.map((q, idx) => {
                  const chosen = selectedAnswers[idx];
                  const ok = chosen === q.correctIndex;
                  return (
                    <div key={`q-${q.id ?? idx}-${idx}`} className="p-4 rounded-xl border border-slate-200 bg-slate-50/50">
                      <div className="flex items-start justify-between gap-2 mb-1">
                        <p className="text-sm font-bold text-slate-900 m-0">
                          {idx + 1}. {q.question}
                        </p>
                        <span
                          className={`text-xs font-extrabold shrink-0 ${
                            ok ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {ok ? '✓ Correct' : '✕ Missed'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 m-0 leading-relaxed">
                        <strong className="text-slate-800">Answer:</strong> {q.options[q.correctIndex]} — {q.explanation}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default SchoolDailyGK;
