import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  RotateCcw,
  Volume2,
  VolumeX,
  Subtitles,
  Lightbulb,
  Lock,
  Gift,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Sparkles,
  BookOpen,
} from 'lucide-react';
import {
  type VoiceLanguageMode,
  type VoiceOptionItem,
  DEFAULT_NATURAL_VOICE,
  getNaturalVoiceOptions,
  speakWithIndianVoice,
  seekIndianVoiceRatio,
  setIndianVoiceSpeed,
  unlockAudioPlayback,
  stopIndianVoice,
  getVoiceTestSample,
  isSpeechSupported,
} from '../utils/indianVoice';

export interface WhiteboardDiagramNode {
  label: string;
  sublabel: string;
  accent: 'blue' | 'emerald' | 'amber' | 'coral' | 'indigo' | string;
}

export interface WhiteboardScene {
  sceneNumber: number;
  title: string;
  diagramType: string;
  diagramCenterLabel: string;
  diagramNodes: WhiteboardDiagramNode[];
  keyEquationOrFact: string;
  bullets: string[];
  captionText: string;
  narrationText: string;
}

export interface WhiteboardStoryboard {
  topicTitle: string;
  subjectArea: string;
  summaryLine: string;
  scenes: WhiteboardScene[];
}

export interface WhiteboardVideoExplainerProps {
  initialTopic?: string;
  initialLanguage?: VoiceLanguageMode;
  autoGenerateSignal?: number;
  isActive?: boolean;
}

const FREE_VIDEOS_LIMIT = 3;
const STORAGE_USED_KEY = 'free_explainer_videos_used';
const STORAGE_BONUS_KEY = 'svis_explainer_bonus_credits';
const STORAGE_RESET_DATE_KEY = 'svis_explainer_quota_date';

const QUICK_TOPICS: Array<{
  emoji: string;
  label: string;
  subject: string;
  topic: string;
  bg: string;
  border: string;
  text: string;
}> = [
  {
    emoji: '🌱',
    label: 'Photosynthesis',
    subject: 'Science',
    topic: 'How Photosynthesis works in plants step by step',
    bg: 'bg-emerald-50/80 hover:bg-emerald-100/80',
    border: 'border-emerald-200',
    text: 'text-emerald-950',
  },
  {
    emoji: '🌧️',
    label: 'Water Cycle',
    subject: 'EVS · Geography',
    topic: 'The Water Cycle: Evaporation, Condensation, and Precipitation',
    bg: 'bg-sky-50/80 hover:bg-sky-100/80',
    border: 'border-sky-200',
    text: 'text-sky-950',
  },
  {
    emoji: '🪐',
    label: 'Solar System',
    subject: 'Space Science',
    topic: 'Our Solar System and the 8 Planets orbiting the Sun',
    bg: 'bg-indigo-50/80 hover:bg-indigo-100/80',
    border: 'border-indigo-200',
    text: 'text-indigo-950',
  },
  {
    emoji: '➗',
    label: 'Fractions Easy',
    subject: 'Mathematics',
    topic: 'Understanding Fractions, Numerator, Denominator and Equivalent Fractions',
    bg: 'bg-amber-50/80 hover:bg-amber-100/80',
    border: 'border-amber-200',
    text: 'text-amber-950',
  },
  {
    emoji: '🫀',
    label: 'Digestive System',
    subject: 'Biology',
    topic: 'How the Human Digestive System breaks down food',
    bg: 'bg-rose-50/80 hover:bg-rose-100/80',
    border: 'border-rose-200',
    text: 'text-rose-950',
  },
  {
    emoji: '🇮🇳',
    label: 'Indian Constitution',
    subject: 'Civics · SST',
    topic: 'Key Features and Fundamental Rights of the Indian Constitution',
    bg: 'bg-orange-50/80 hover:bg-orange-100/80',
    border: 'border-orange-200',
    text: 'text-orange-950',
  },
];

const ACCENT_PALETTE: Record<string, { fill: string; stroke: string; text: string; sub: string }> = {
  blue: { fill: '#E0F2FE', stroke: '#0284C7', text: '#0C4A6E', sub: '#0369A1' },
  emerald: { fill: '#D1FAE5', stroke: '#059669', text: '#064E3B', sub: '#047857' },
  amber: { fill: '#FEF3C7', stroke: '#D97706', text: '#78350F', sub: '#B45309' },
  coral: { fill: '#FFE4E6', stroke: '#E11D48', text: '#881337', sub: '#BE123C' },
  indigo: { fill: '#E0E7FF', stroke: '#4F46E5', text: '#312E81', sub: '#4338CA' },
};

function getTodayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

function readQuotaState(): { used: number; bonus: number } {
  try {
    const today = getTodayDateString();
    const savedDate = localStorage.getItem(STORAGE_RESET_DATE_KEY);
    if (savedDate && savedDate !== today) {
      localStorage.setItem(STORAGE_USED_KEY, '0');
      localStorage.setItem(STORAGE_RESET_DATE_KEY, today);
    } else if (!savedDate) {
      localStorage.setItem(STORAGE_RESET_DATE_KEY, today);
    }
    const used = Math.max(0, parseInt(localStorage.getItem(STORAGE_USED_KEY) || '0', 10) || 0);
    const bonus = Math.max(0, parseInt(localStorage.getItem(STORAGE_BONUS_KEY) || '0', 10) || 0);
    return { used, bonus };
  } catch {
    return { used: 0, bonus: 0 };
  }
}

const STORAGE_WB_CACHE_KEY = 'svis_wb_storyboards_v1';
const MAX_LOCAL_WB_CACHE = 15;
const LOCAL_WB_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface LocalCachedStoryboard {
  key: string;
  storyboard: WhiteboardStoryboard;
  savedAt: number;
}

function makeWbCacheKey(topic: string, lang: VoiceLanguageMode): string {
  return `${lang}::${topic.trim().toLowerCase().replace(/\s+/g, ' ')}`;
}

function readLocalCachedStoryboard(topic: string, lang: VoiceLanguageMode): WhiteboardStoryboard | null {
  try {
    const raw = localStorage.getItem(STORAGE_WB_CACHE_KEY);
    if (!raw) return null;
    const list = JSON.parse(raw) as LocalCachedStoryboard[];
    if (!Array.isArray(list)) return null;
    const key = makeWbCacheKey(topic, lang);
    const now = Date.now();
    const hit = list.find((item) => item?.key === key && now - (item.savedAt || 0) < LOCAL_WB_CACHE_TTL_MS);
    return hit?.storyboard?.scenes?.length ? hit.storyboard : null;
  } catch {
    return null;
  }
}

function saveLocalCachedStoryboard(topic: string, lang: VoiceLanguageMode, storyboard: WhiteboardStoryboard): void {
  try {
    const raw = localStorage.getItem(STORAGE_WB_CACHE_KEY);
    const prev = raw ? (JSON.parse(raw) as LocalCachedStoryboard[]) : [];
    const key = makeWbCacheKey(topic, lang);
    const filtered = (Array.isArray(prev) ? prev : []).filter((item) => item?.key !== key);
    const next: LocalCachedStoryboard[] = [{ key, storyboard, savedAt: Date.now() }, ...filtered].slice(
      0,
      MAX_LOCAL_WB_CACHE
    );
    localStorage.setItem(STORAGE_WB_CACHE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

function formatFriendlyDoubtError(rawMessage: string): string {
  const msg = String(rawMessage || '').trim();
  const lower = msg.toLowerCase();
  if (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('502') ||
    lower.includes('504')
  ) {
    return 'AI server par abhi thoda zyada load hai. 5 second ruk kar "Dobara Koshish Karein" dabayein — jaldi khul jayega.';
  }
  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return 'Abhi bahut saare students ek saath Doubt Solver use kar rahe hain. Kripya 10 second ruk kar dobara try karein.';
  }
  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('load failed')) {
    return 'Internet connection slow ya band lag raha hai. Network check karke dobara try karein.';
  }
  if (msg.startsWith('{') && msg.includes('"error"')) {
    return 'Abhi AI server busy hai. Kripya 5 second baad "Dobara Koshish Karein" dabayein.';
  }
  return msg || 'Abhi whiteboard lesson banne mein thodi dikkat aayi. Kripya ek baar dobara try karein.';
}

function clampLabel(text: string, maxLen: number): string {
  const s = String(text || '').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen - 1)}…`;
}

function WhiteboardDiagramCanvas({
  scene,
  progress,
}: {
  scene: WhiteboardScene;
  progress: number;
}) {
  const nodes = (scene.diagramNodes || []).slice(0, 4);
  const type = String(scene.diagramType || 'process').toLowerCase();
  const showCenter = progress >= 0.08;
  const visibleNodeCount =
    progress >= 0.52
      ? nodes.length
      : progress >= 0.36
        ? Math.min(3, nodes.length)
        : progress >= 0.22
          ? Math.min(2, nodes.length)
          : progress >= 0.12
            ? Math.min(1, nodes.length)
            : 0;

  const getPalette = (accent: string, idx: number) => {
    const fallbackOrder = ['blue', 'emerald', 'amber', 'indigo'];
    return ACCENT_PALETTE[accent] || ACCENT_PALETTE[fallbackOrder[idx % fallbackOrder.length]];
  };

  return (
    <svg
      key={`scene-${scene.sceneNumber}-${type}`}
      viewBox="0 0 640 280"
      className="w-full h-auto block select-none"
      role="img"
      aria-label={`Whiteboard illustration for ${scene.title}`}
    >
      <defs>
        <pattern id="svisWbGridWarm" width="26" height="26" patternUnits="userSpaceOnUse">
          <path d="M 26 0 L 0 0 0 26" fill="none" stroke="#E0F2FE" strokeWidth="0.9" opacity="0.8" />
        </pattern>
        <marker id="svisWbArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#475569" />
        </marker>
        <marker id="svisWbArrowSky" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#0284C7" />
        </marker>
      </defs>

      <rect x="0" y="0" width="640" height="280" rx="12" fill="#FFFEFA" />
      <rect x="0" y="0" width="640" height="280" rx="12" fill="url(#svisWbGridWarm)" />

      {/* Marker underline under heading */}
      <path
        d="M 24 38 Q 190 32, 360 38 T 616 35"
        fill="none"
        stroke="#0284C7"
        strokeWidth="3"
        strokeLinecap="round"
        className="svis-wb-stroke"
      />
      <text x="24" y="26" fill="#0F172A" fontSize="14.5" fontWeight="800">
        {clampLabel(scene.diagramCenterLabel || scene.title, 60)}
      </text>

      {/* CYCLE LAYOUT */}
      {type === 'cycle' && (
        <g>
          {showCenter && (
            <g className="svis-wb-pop">
              <circle cx="320" cy="156" r="48" fill="#FEF3C7" stroke="#F59E0B" strokeWidth="2.8" strokeDasharray="6 4" />
              <text x="320" y="152" textAnchor="middle" fill="#78350F" fontSize="12" fontWeight="800">
                {clampLabel(scene.diagramCenterLabel, 17)}
              </text>
              <text x="320" y="169" textAnchor="middle" fill="#B45309" fontSize="10" fontWeight="600">
                Cycle Flow
              </text>
            </g>
          )}
          {nodes.map((node, idx) => {
            if (idx >= visibleNodeCount) return null;
            const positions = [
              { x: 320, y: 70 },
              { x: 515, y: 156 },
              { x: 320, y: 242 },
              { x: 125, y: 156 },
            ];
            const pos = positions[idx % 4];
            const nextPos = positions[(idx + 1) % Math.max(1, nodes.length)];
            const pal = getPalette(node.accent, idx);
            return (
              <g key={idx} className="svis-wb-pop">
                {nodes.length > 1 && idx < visibleNodeCount && (
                  <path
                    d={`M ${pos.x} ${pos.y} Q 320 156, ${nextPos.x} ${nextPos.y}`}
                    fill="none"
                    stroke="#38BDF8"
                    strokeWidth="2.4"
                    className="svis-wb-flow"
                  />
                )}
                <rect x={pos.x - 84} y={pos.y - 25} width="168" height="50" rx="12" fill={pal.fill} stroke={pal.stroke} strokeWidth="2.2" />
                <text x={pos.x} y={pos.y - 4} textAnchor="middle" fill={pal.text} fontSize="12" fontWeight="800">
                  {idx + 1}. {clampLabel(node.label, 20)}
                </text>
                <text x={pos.x} y={pos.y + 14} textAnchor="middle" fill={pal.sub} fontSize="10" fontWeight="600">
                  {clampLabel(node.sublabel, 26)}
                </text>
              </g>
            );
          })}
        </g>
      )}

      {/* HUB / ECOSYSTEM LAYOUT */}
      {(type === 'hub' || type === 'ecosystem') && (
        <g>
          {showCenter && (
            <g className="svis-wb-pop">
              <rect x="238" y="124" width="164" height="64" rx="16" fill="#1E3A8A" stroke="#38BDF8" strokeWidth="2.8" />
              <text x="320" y="152" textAnchor="middle" fill="#FFFFFF" fontSize="12.5" fontWeight="800">
                {clampLabel(scene.diagramCenterLabel, 20)}
              </text>
              <text x="320" y="170" textAnchor="middle" fill="#BAE6FD" fontSize="10" fontWeight="600">
                Main Idea
              </text>
            </g>
          )}
          {nodes.map((node, idx) => {
            if (idx >= visibleNodeCount) return null;
            const coords = [
              { x: 112, y: 88, lx: 238, ly: 140 },
              { x: 528, y: 88, lx: 402, ly: 140 },
              { x: 112, y: 222, lx: 238, ly: 170 },
              { x: 528, y: 222, lx: 402, ly: 170 },
            ];
            const c = coords[idx % 4];
            const pal = getPalette(node.accent, idx);
            return (
              <g key={idx} className="svis-wb-pop">
                <line
                  x1={c.lx}
                  y1={c.ly}
                  x2={c.x}
                  y2={c.y}
                  stroke={pal.stroke}
                  strokeWidth="2.4"
                  className="svis-wb-flow"
                  markerEnd="url(#svisWbArrowSky)"
                />
                <rect x={c.x - 86} y={c.y - 26} width="172" height="52" rx="12" fill={pal.fill} stroke={pal.stroke} strokeWidth="2.2" />
                <text x={c.x} y={c.y - 5} textAnchor="middle" fill={pal.text} fontSize="12" fontWeight="800">
                  {clampLabel(node.label, 22)}
                </text>
                <text x={c.x} y={c.y + 13} textAnchor="middle" fill={pal.sub} fontSize="10" fontWeight="600">
                  {clampLabel(node.sublabel, 26)}
                </text>
              </g>
            );
          })}
        </g>
      )}

      {/* COMPARISON / FORMULA LAYOUT */}
      {(type === 'comparison' || type === 'formula') && (
        <g>
          {showCenter && scene.keyEquationOrFact && (
            <g className="svis-wb-pop">
              <rect x="60" y="52" width="520" height="44" rx="12" fill="#FEF3C7" stroke="#F59E0B" strokeWidth="2.2" strokeDasharray="6 3" />
              <text x="320" y="79" textAnchor="middle" fill="#78350F" fontSize="13.5" fontWeight="800">
                {clampLabel(scene.keyEquationOrFact, 64)}
              </text>
            </g>
          )}
          {nodes.map((node, idx) => {
            if (idx >= visibleNodeCount) return null;
            const cols = Math.min(2, Math.max(1, nodes.length));
            const col = idx % cols;
            const row = Math.floor(idx / cols);
            const x = col === 0 ? 40 : 334;
            const y = 114 + row * 74;
            const pal = getPalette(node.accent, idx);
            return (
              <g key={idx} className="svis-wb-pop">
                <rect x={x} y={y} width="266" height="60" rx="12" fill={pal.fill} stroke={pal.stroke} strokeWidth="2.2" />
                <circle cx={x + 22} cy={y + 30} r="13" fill={pal.stroke} />
                <text x={x + 22} y={y + 34} textAnchor="middle" fill="#FFFFFF" fontSize="11.5" fontWeight="800">
                  {idx + 1}
                </text>
                <text x={x + 44} y={y + 25} fill={pal.text} fontSize="12.5" fontWeight="800">
                  {clampLabel(node.label, 24)}
                </text>
                <text x={x + 44} y={y + 44} fill={pal.sub} fontSize="10.5" fontWeight="600">
                  {clampLabel(node.sublabel, 34)}
                </text>
              </g>
            );
          })}
        </g>
      )}

      {/* HIERARCHY LAYOUT */}
      {type === 'hierarchy' && (
        <g>
          {showCenter && (
            <g className="svis-wb-pop">
              <rect x="195" y="54" width="250" height="48" rx="12" fill="#E0E7FF" stroke="#4F46E5" strokeWidth="2.4" />
              <text x="320" y="83" textAnchor="middle" fill="#312E81" fontSize="13" fontWeight="800">
                {clampLabel(scene.diagramCenterLabel, 28)}
              </text>
            </g>
          )}
          {nodes.map((node, idx) => {
            if (idx >= visibleNodeCount) return null;
            const count = Math.max(1, nodes.length);
            const totalW = 588;
            const gap = 14;
            const boxW = Math.min(176, (totalW - gap * (count - 1)) / count);
            const startX = (640 - (boxW * count + gap * (count - 1))) / 2;
            const x = startX + idx * (boxW + gap);
            const cx = x + boxW / 2;
            const pal = getPalette(node.accent, idx);
            return (
              <g key={idx} className="svis-wb-pop">
                <path
                  d={`M 320 102 L 320 128 L ${cx} 128 L ${cx} 152`}
                  fill="none"
                  stroke={pal.stroke}
                  strokeWidth="2.2"
                  className="svis-wb-stroke"
                  markerEnd="url(#svisWbArrow)"
                />
                <rect x={x} y="154" width={boxW} height="88" rx="12" fill={pal.fill} stroke={pal.stroke} strokeWidth="2.2" />
                <text x={cx} y="185" textAnchor="middle" fill={pal.text} fontSize="11.8" fontWeight="800">
                  {clampLabel(node.label, 18)}
                </text>
                <text x={cx} y="209" textAnchor="middle" fill={pal.sub} fontSize="10" fontWeight="600">
                  {clampLabel(node.sublabel, 22)}
                </text>
              </g>
            );
          })}
        </g>
      )}

      {/* DEFAULT: PROCESS / TIMELINE STEP-BY-STEP FLOW */}
      {!['cycle', 'hub', 'ecosystem', 'comparison', 'formula', 'hierarchy'].includes(type) && (
        <g>
          <line x1="48" y1="152" x2="592" y2="152" stroke="#BAE6FD" strokeWidth="3.5" strokeDasharray="6 6" />
          {nodes.map((node, idx) => {
            if (idx >= visibleNodeCount) return null;
            const count = Math.max(1, nodes.length);
            const gap = 16;
            const boxW = Math.min(144, (584 - gap * (count - 1)) / count);
            const startX = (640 - (boxW * count + gap * (count - 1))) / 2;
            const x = startX + idx * (boxW + gap);
            const cx = x + boxW / 2;
            const pal = getPalette(node.accent, idx);
            const isLast = idx === count - 1;
            return (
              <g key={idx} className="svis-wb-pop">
                {!isLast && idx + 1 < visibleNodeCount && (
                  <line
                    x1={x + boxW}
                    y1="152"
                    x2={x + boxW + gap}
                    y2="152"
                    stroke="#0284C7"
                    strokeWidth="2.6"
                    markerEnd="url(#svisWbArrowSky)"
                  />
                )}
                <circle cx={cx} cy="78" r="16" fill={pal.stroke} />
                <text x={cx} y="83" textAnchor="middle" fill="#FFFFFF" fontSize="12.5" fontWeight="800">
                  {idx + 1}
                </text>
                <line x1={cx} y1="94" x2={cx} y2="112" stroke={pal.stroke} strokeWidth="2.2" />
                <rect x={x} y="112" width={boxW} height="88" rx="12" fill={pal.fill} stroke={pal.stroke} strokeWidth="2.2" />
                <text x={cx} y="145" textAnchor="middle" fill={pal.text} fontSize="11.8" fontWeight="800">
                  {clampLabel(node.label, 18)}
                </text>
                <text x={cx} y="169" textAnchor="middle" fill={pal.sub} fontSize="10" fontWeight="600">
                  {clampLabel(node.sublabel, 22)}
                </text>
              </g>
            );
          })}
          {showCenter && scene.keyEquationOrFact && (
            <g className="svis-wb-fade">
              <rect x="64" y="220" width="512" height="38" rx="10" fill="#FEF3C7" stroke="#F59E0B" strokeWidth="1.8" />
              <text x="320" y="244" textAnchor="middle" fill="#78350F" fontSize="12" fontWeight="700">
                ★ Remember: {clampLabel(scene.keyEquationOrFact, 60)}
              </text>
            </g>
          )}
        </g>
      )}
    </svg>
  );
}

export const WhiteboardVideoExplainer: React.FC<WhiteboardVideoExplainerProps> = ({
  initialTopic = '',
  initialLanguage = 'Hinglish',
  autoGenerateSignal = 0,
  isActive = true,
}) => {
  const [topicInput, setTopicInput] = useState(initialTopic);
  const [language, setLanguage] = useState<VoiceLanguageMode>(initialLanguage);
  const [storyboard, setStoryboard] = useState<WhiteboardStoryboard | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingHint, setLoadingHint] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Player state
  const [sceneIndex, setSceneIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [sceneProgress, setSceneProgress] = useState(1);
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 1.25>(1);
  const [showCaptions, setShowCaptions] = useState(true);
  const [muted, setMuted] = useState(false);

  // Natural AI teacher voice selection state
  const [selectedVoiceUri, setSelectedVoiceUri] = useState<string>(() => {
    try {
      return localStorage.getItem('svis_doubt_teacher_voice_v1') || DEFAULT_NATURAL_VOICE;
    } catch {
      return DEFAULT_NATURAL_VOICE;
    }
  });
  const [voiceLoading, setVoiceLoading] = useState(false);
  const [testingVoice, setTestingVoice] = useState(false);

  // Freemium quota state
  const [quotaState, setQuotaState] = useState<{ used: number; bonus: number }>(() => readQuotaState());
  const [showUnlockModal, setShowUnlockModal] = useState(false);
  const [adCountdown, setAdCountdown] = useState<number | null>(null);
  const [unlockFeedback, setUnlockFeedback] = useState('');

  const isPlayingRef = useRef(false);
  const activeTrackKeyRef = useRef('');
  const fallbackTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastAutoSignalRef = useRef(0);

  const totalAllowance = FREE_VIDEOS_LIMIT + quotaState.bonus;
  const freeVideosLeft = Math.max(0, totalAllowance - quotaState.used);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  const stopPlayback = useCallback(() => {
    isPlayingRef.current = false;
    activeTrackKeyRef.current = '';
    setIsPlaying(false);
    setVoiceLoading(false);
    setTestingVoice(false);
    stopIndianVoice();
    if (fallbackTimerRef.current) {
      clearInterval(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
  }, []);

  // Stop narration immediately if student switches away from Doubt Solver tab
  useEffect(() => {
    if (!isActive) {
      stopPlayback();
    }
  }, [isActive, stopPlayback]);

  useEffect(() => {
    return () => {
      stopIndianVoice();
      if (fallbackTimerRef.current) clearInterval(fallbackTimerRef.current);
    };
  }, []);

  const voiceOptions: VoiceOptionItem[] = useMemo(() => getNaturalVoiceOptions(), []);

  const buildStoryboardAudioTrack = (board: WhiteboardStoryboard) => {
    const scripts = board.scenes.map((s) =>
      String(s.narrationText || s.captionText || s.title || '').replace(/\s+/g, ' ').trim()
    );
    const weights = scripts.map((txt) => Math.max(24, txt.length));
    const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;
    let cursor = 0;
    const ranges = weights.map((w) => {
      const start = cursor / totalWeight;
      cursor += w;
      const end = cursor / totalWeight;
      return { start, end };
    });
    const fullScript = scripts.filter(Boolean).join(' ... ');
    return { fullScript, ranges };
  };

  const playSceneAt = useCallback(
    (
      board: WhiteboardStoryboard,
      idx: number,
      speed: 1 | 1.25,
      voiceUri: string,
      isMuted: boolean,
      lang: VoiceLanguageMode
    ) => {
      if (!board || !board.scenes[idx]) {
        stopPlayback();
        return;
      }
      if (fallbackTimerRef.current) {
        clearInterval(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }

      setSceneIndex(idx);
      setSceneProgress(0.05);
      setIsPlaying(true);
      isPlayingRef.current = true;

      const advanceMutedNext = () => {
        if (!isPlayingRef.current) return;
        if (idx + 1 < board.scenes.length) {
          setTimeout(() => {
            if (isPlayingRef.current) {
              playSceneAt(board, idx + 1, speed, voiceUri, isMuted, lang);
            }
          }, 550);
        } else {
          setSceneProgress(1);
          setIsPlaying(false);
          isPlayingRef.current = false;
          activeTrackKeyRef.current = '';
        }
      };

      if (isMuted || !isSpeechSupported()) {
        activeTrackKeyRef.current = '';
        stopIndianVoice();
        const durationMs = Math.round(7000 / speed);
        const start = Date.now();
        fallbackTimerRef.current = setInterval(() => {
          if (!isPlayingRef.current) {
            if (fallbackTimerRef.current) clearInterval(fallbackTimerRef.current);
            return;
          }
          const ratio = Math.min(1, (Date.now() - start) / durationMs);
          setSceneProgress(ratio);
          if (ratio >= 1) {
            if (fallbackTimerRef.current) clearInterval(fallbackTimerRef.current);
            advanceMutedNext();
          }
        }, 120);
        return;
      }

      // Single-track continuous natural audio: 1 TTS request covers ALL 5–6 scenes!
      const { fullScript, ranges } = buildStoryboardAudioTrack(board);
      const effectiveVoice = voiceUri || DEFAULT_NATURAL_VOICE;
      const trackKey = `${board.topicTitle}::${lang}::${effectiveVoice}::${board.scenes.length}`;
      const startRatio = ranges[idx]?.start ?? 0;

      // Instant seek inside the already-loaded single lesson track (0 extra API calls)
      if (activeTrackKeyRef.current === trackKey && seekIndianVoiceRatio(startRatio)) {
        setIndianVoiceSpeed(speed);
        return;
      }

      activeTrackKeyRef.current = trackKey;

      void speakWithIndianVoice({
        text: fullScript,
        language: lang,
        speedMultiplier: speed,
        preferredVoiceUri: effectiveVoice,
        startRatio,
        onLoadingChange: (isFetching) => {
          setVoiceLoading(isFetching);
        },
        onProgress: (globalRatio) => {
          if (!isPlayingRef.current) return;
          let matchedIdx = ranges.length - 1;
          for (let i = 0; i < ranges.length; i++) {
            if (globalRatio <= ranges[i].end || i === ranges.length - 1) {
              matchedIdx = i;
              break;
            }
          }
          const seg = ranges[matchedIdx];
          const span = Math.max(0.001, seg.end - seg.start);
          const localProgress = Math.min(1, Math.max(0.05, (globalRatio - seg.start) / span));
          setSceneIndex(matchedIdx);
          setSceneProgress(localProgress);
        },
        onEnd: () => {
          activeTrackKeyRef.current = '';
          setSceneIndex(board.scenes.length - 1);
          setSceneProgress(1);
          setIsPlaying(false);
          isPlayingRef.current = false;
        },
        onError: () => {
          activeTrackKeyRef.current = '';
          setVoiceLoading(false);
          const durationMs = Math.round(6500 / speed);
          const start = Date.now();
          fallbackTimerRef.current = setInterval(() => {
            if (!isPlayingRef.current) {
              if (fallbackTimerRef.current) clearInterval(fallbackTimerRef.current);
              return;
            }
            const ratio = Math.min(1, (Date.now() - start) / durationMs);
            setSceneProgress(ratio);
            if (ratio >= 1) {
              if (fallbackTimerRef.current) clearInterval(fallbackTimerRef.current);
              advanceMutedNext();
            }
          }, 120);
        },
      });
    },
    [stopPlayback]
  );

  const handleGenerate = useCallback(
    async (overrideTopic?: string, overrideLang?: VoiceLanguageMode) => {
      const targetTopic = (overrideTopic ?? topicInput).trim();
      const targetLang = overrideLang ?? language;
      if (!targetTopic) {
        setErrorMsg('Please type your question, chapter topic, or paste a paragraph to understand.');
        return;
      }

      const currentQuota = readQuotaState();
      setQuotaState(currentQuota);
      const remaining = FREE_VIDEOS_LIMIT + currentQuota.bonus - currentQuota.used;
      if (remaining <= 0) {
        setUnlockFeedback('');
        setShowUnlockModal(true);
        return;
      }

      unlockAudioPlayback();
      stopPlayback();
      setErrorMsg('');

      // Check local browser cache first for instant zero-error opening on repeated doubts
      const localCached = readLocalCachedStoryboard(targetTopic, targetLang);
      if (localCached) {
        setStoryboard(localCached);
        setSceneIndex(0);
        setSceneProgress(0.05);
        playSceneAt(localCached, 0, playbackSpeed, selectedVoiceUri || DEFAULT_NATURAL_VOICE, muted, targetLang);
        return;
      }

      setLoading(true);
      setLoadingHint('5–6 visual diagrams, aasan revision points aur natural teacher voice taiyaar ki ja rahi hai.');
      try {
        let board: WhiteboardStoryboard | null = null;
        let lastErrorMessage = '';

        // Automatic client retry (2 rounds x 3 server model attempts = 6 resilient tries)
        for (let attempt = 1; attempt <= 2; attempt++) {
          if (attempt === 2) {
            setLoadingHint('Server par thoda load hai — auto-retry ho raha hai, bas 2 second rukiye…');
            await new Promise((r) => setTimeout(r, 1500));
          }
          try {
            const res = await fetch('/api/gemini/whiteboard-explainer', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ topic: targetTopic, language: targetLang }),
            });
            const rawBody = await res.text();
            let data: { storyboard?: WhiteboardStoryboard; error?: string; retryable?: boolean } | null = null;
            try {
              data = rawBody
                ? (JSON.parse(rawBody) as { storyboard?: WhiteboardStoryboard; error?: string; retryable?: boolean })
                : null;
            } catch {
              data = null;
            }

            if (res.ok && data?.storyboard?.scenes?.length) {
              board = data.storyboard as WhiteboardStoryboard;
              break;
            }

            const isTransientStatus =
              res.status === 503 || res.status === 429 || res.status === 502 || res.status === 504 || res.status === 500;
            const errText =
              res.status === 404 || !data
                ? `Doubt Solver server se connect nahi ho pa raha (HTTP ${res.status}). Kripya thodi der baad try karein.`
                : data?.error || 'Could not create whiteboard explanation right now. Please retry.';
            lastErrorMessage = errText;

            const shouldRetry = attempt < 2 && (isTransientStatus || data?.retryable === true);
            if (!shouldRetry) {
              throw new Error(errText);
            }
          } catch (attemptErr: unknown) {
            const msg = attemptErr instanceof Error ? attemptErr.message : String(attemptErr);
            lastErrorMessage = msg;
            const isNetOrBusy =
              msg.toLowerCase().includes('fetch') ||
              msg.toLowerCase().includes('network') ||
              msg.includes('503') ||
              msg.includes('429') ||
              msg.toLowerCase().includes('load') ||
              msg.toLowerCase().includes('busy');
            if (attempt >= 2 || !isNetOrBusy) {
              throw attemptErr;
            }
          }
        }

        if (!board) {
          throw new Error(lastErrorMessage || 'Could not create whiteboard explanation right now. Please retry.');
        }

        saveLocalCachedStoryboard(targetTopic, targetLang, board);

        const nextUsed = currentQuota.used + 1;
        try {
          localStorage.setItem(STORAGE_USED_KEY, String(nextUsed));
          localStorage.setItem(STORAGE_RESET_DATE_KEY, getTodayDateString());
        } catch {
          // Ignore storage quota errors
        }
        setQuotaState({ used: nextUsed, bonus: currentQuota.bonus });

        setStoryboard(board);
        setSceneIndex(0);
        setSceneProgress(0.05);

        playSceneAt(board, 0, playbackSpeed, selectedVoiceUri || DEFAULT_NATURAL_VOICE, muted, targetLang);
      } catch (err: unknown) {
        const rawErr = err instanceof Error ? err.message : 'Something went wrong while solving your doubt.';
        setErrorMsg(formatFriendlyDoubtError(rawErr));
      } finally {
        setLoading(false);
        setLoadingHint('');
      }
    },
    [topicInput, language, stopPlayback, selectedVoiceUri, playSceneAt, playbackSpeed, muted]
  );

  const handleGenerateRef = useRef(handleGenerate);
  handleGenerateRef.current = handleGenerate;

  useEffect(() => {
    if (autoGenerateSignal > 0 && autoGenerateSignal !== lastAutoSignalRef.current) {
      lastAutoSignalRef.current = autoGenerateSignal;
      if (initialTopic) {
        setTopicInput(initialTopic);
      }
      if (initialLanguage) {
        setLanguage(initialLanguage);
      }
      if (initialTopic.trim()) {
        void handleGenerateRef.current(initialTopic, initialLanguage);
      }
    }
  }, [autoGenerateSignal, initialTopic, initialLanguage]);

  const handleTogglePlay = () => {
    if (!storyboard) return;
    unlockAudioPlayback();
    if (isPlaying) {
      stopPlayback();
    } else {
      const startIdx = sceneIndex >= storyboard.scenes.length - 1 && sceneProgress >= 0.99 ? 0 : sceneIndex;
      playSceneAt(storyboard, startIdx, playbackSpeed, selectedVoiceUri, muted, language);
    }
  };

  const handleStepScene = (delta: number) => {
    if (!storyboard) return;
    unlockAudioPlayback();
    const nextIdx = Math.max(0, Math.min(storyboard.scenes.length - 1, sceneIndex + delta));
    if (isPlaying) {
      playSceneAt(storyboard, nextIdx, playbackSpeed, selectedVoiceUri, muted, language);
    } else {
      stopPlayback();
      setSceneIndex(nextIdx);
      setSceneProgress(1);
    }
  };

  const handleReplay = () => {
    if (!storyboard) return;
    unlockAudioPlayback();
    playSceneAt(storyboard, 0, playbackSpeed, selectedVoiceUri, muted, language);
  };

  const handleSpeedToggle = (newSpeed: 1 | 1.25) => {
    setPlaybackSpeed(newSpeed);
    if (isPlaying && storyboard) {
      setIndianVoiceSpeed(newSpeed);
    }
  };

  const handleScrub = (val: number) => {
    if (!storyboard || storyboard.scenes.length === 0) return;
    const total = storyboard.scenes.length;
    const clamped = Math.max(0, Math.min(total - 0.001, val));
    const idx = Math.floor(clamped);
    const localProgress = Math.max(0.15, clamped - idx);
    if (isPlaying) {
      playSceneAt(storyboard, idx, playbackSpeed, selectedVoiceUri, muted, language);
    } else {
      setSceneIndex(idx);
      setSceneProgress(localProgress);
    }
  };

  const handleTestVoice = () => {
    unlockAudioPlayback();
    if (testingVoice) {
      stopIndianVoice();
      setTestingVoice(false);
      setVoiceLoading(false);
      return;
    }
    stopPlayback();
    setTestingVoice(true);
    void speakWithIndianVoice({
      text: getVoiceTestSample(language),
      language,
      speedMultiplier: playbackSpeed,
      preferredVoiceUri: selectedVoiceUri || DEFAULT_NATURAL_VOICE,
      onLoadingChange: (isFetching) => setVoiceLoading(isFetching),
      onEnd: () => {
        setTestingVoice(false);
        setVoiceLoading(false);
      },
      onError: () => {
        setTestingVoice(false);
        setVoiceLoading(false);
      },
    });
  };

  const grantBonusVideos = (amount: number, msg: string) => {
    const nextBonus = quotaState.bonus + amount;
    try {
      localStorage.setItem(STORAGE_BONUS_KEY, String(nextBonus));
    } catch {
      // Ignore
    }
    setQuotaState({ used: quotaState.used, bonus: nextBonus });
    setUnlockFeedback(msg);
    setTimeout(() => {
      setShowUnlockModal(false);
      setUnlockFeedback('');
    }, 1100);
  };

  const handleRewardedAdUnlock = () => {
    try {
      const bridge = (window as unknown as { AndroidAdBridge?: { onPortalAction?: (e: string) => void } }).AndroidAdBridge;
      bridge?.onPortalAction?.('rewarded_unlock_explainer');
    } catch {
      // Safe browser fallback
    }
    setAdCountdown(5);
    let left = 5;
    const t = setInterval(() => {
      left -= 1;
      if (left <= 0) {
        clearInterval(t);
        setAdCountdown(null);
        grantBonusVideos(3, '+3 Free Doubt Solver videos unlocked!');
      } else {
        setAdCountdown(left);
      }
    }, 1000);
  };

  const activeScene = storyboard?.scenes[sceneIndex] || null;
  const totalScenes = storyboard?.scenes.length || 0;
  const globalTimelineValue = totalScenes > 0 ? sceneIndex + sceneProgress : 0;

  return (
    <div className="svis-edu-module w-full text-slate-900 space-y-6">
      {/* Institutional Smart Classroom Hero Banner */}
      <div className="rounded-3xl bg-gradient-to-br from-[#1e1b4b] via-[#27348b] to-[#1d4ed8] text-white p-6 sm:p-8 shadow-lg">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="flex items-start gap-4">
            <div className="w-14 h-14 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0 text-3xl shadow-sm">
              💡
            </div>
            <div className="space-y-1.5">
              <p className="text-xs sm:text-sm font-semibold text-sky-200 tracking-wide">
                Smart Visual Classroom · Hindi, English &amp; Hinglish
              </p>
              <h3 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight leading-tight">
                Doubt Solver (डाउट सॉल्वर)
              </h3>
              <p className="text-sm sm:text-base text-blue-100/95 max-w-2xl leading-relaxed">
                कोई भी कठिन टॉपिक या सवाल लिखें — टीचर बोर्ड पर चित्र बनाकर आसान भाषा में समझाएंगी!
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between sm:justify-start gap-4 self-stretch md:self-center bg-white/12 border border-white/25 rounded-2xl px-5 py-3.5 shrink-0">
            <div>
              <div className="text-[11px] font-semibold text-sky-200">Daily Free Credits</div>
              <div className="text-sm sm:text-base font-extrabold text-white tabular-nums whitespace-nowrap mt-0.5">
                {Math.min(freeVideosLeft, FREE_VIDEOS_LIMIT)} of {FREE_VIDEOS_LIMIT} Free Left
                {freeVideosLeft > FREE_VIDEOS_LIMIT ? ` (+${freeVideosLeft - FREE_VIDEOS_LIMIT})` : ''}
              </div>
            </div>
            {freeVideosLeft === 0 && (
              <button
                type="button"
                onClick={() => setShowUnlockModal(true)}
                className="px-4 py-2.5 min-h-[42px] rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs sm:text-sm font-extrabold transition-colors whitespace-nowrap shrink-0 shadow-sm"
              >
                Unlock +3
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Systematic Ask-Your-Doubt Card */}
      <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-6 sm:p-8 space-y-6">
        {/* Step 1: Question Box */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="wbTopicInput" className="text-base sm:text-lg font-extrabold text-slate-900">
              01. Apna Doubt ya Topic Likhein
            </label>
            <span className="text-xs font-medium text-slate-500 tabular-nums">
              {topicInput.length} / 1500
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500">
            Apna sawal likhein ya textbook ka koi paragraph paste karein.
          </p>
          <textarea
            id="wbTopicInput"
            rows={4}
            value={topicInput}
            onChange={(e) => setTopicInput(e.target.value)}
            placeholder="जैसे: Photosynthesis kaise hota hai? या Fractions samjhaiye... या अपनी किताब का कोई पैराग्राफ पेस्ट करें"
            className="w-full rounded-2xl border-2 border-slate-200 bg-slate-50/70 px-5 py-4 text-sm sm:text-base text-slate-900 placeholder:text-slate-400 leading-relaxed focus:outline-none focus:border-blue-600 focus:bg-white transition-colors resize-y"
            maxLength={1500}
          />
        </div>

        {/* Popular School Topics Grid */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs sm:text-sm font-bold text-slate-700">
              Popular School Topics — Tap karke try karein
            </p>
            {topicInput.trim().length > 0 && (
              <button
                type="button"
                onClick={() => setTopicInput('')}
                className="text-xs font-bold text-slate-500 hover:text-slate-800 px-2.5 py-1 rounded-lg hover:bg-slate-100 transition-colors"
              >
                Clear
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {QUICK_TOPICS.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => setTopicInput(item.topic)}
                className={`flex items-center gap-3.5 px-4 py-3.5 min-h-[58px] rounded-2xl border transition-all text-left ${item.bg} ${item.border} ${item.text}`}
              >
                <span className="text-2xl shrink-0 leading-none">{item.emoji}</span>
                <div className="min-w-0">
                  <div className="text-sm font-extrabold leading-snug truncate">{item.label}</div>
                  <div className="text-xs opacity-75 font-medium truncate">{item.subject}</div>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Step 2: Language Selector + Primary CTA */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pt-6 border-t border-slate-100">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <span className="text-sm font-extrabold text-slate-800 whitespace-nowrap">
              02. Language Chunein
            </span>
            <div className="grid grid-cols-3 gap-1.5 p-1.5 bg-slate-100 rounded-2xl border border-slate-200/80">
              {(['Hindi', 'English', 'Hinglish'] as VoiceLanguageMode[]).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setLanguage(lang)}
                  className={`py-2.5 px-4 min-h-[44px] text-xs sm:text-sm font-bold rounded-xl transition-all whitespace-nowrap ${
                    language === lang
                      ? 'bg-[#1e1b4b] text-white shadow-sm'
                      : 'bg-transparent text-slate-600 hover:text-slate-900 hover:bg-white/60'
                  }`}
                >
                  {lang}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void handleGenerate()}
            className="w-full md:w-auto flex items-center justify-center gap-2.5 py-3.5 px-7 min-h-[54px] rounded-2xl bg-gradient-to-r from-[#1e1b4b] via-[#2b3087] to-[#2563eb] hover:opacity-95 disabled:opacity-60 text-white text-sm sm:text-base font-extrabold shadow-md transition-all whitespace-nowrap shrink-0"
          >
            {loading ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                <span>Board Taiyaar Ho Raha Hai…</span>
              </>
            ) : (
              <>
                <Lightbulb className="w-5 h-5 shrink-0" />
                <span>Solve My Doubt on Whiteboard</span>
              </>
            )}
          </button>
        </div>

        {errorMsg && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-rose-50 border border-rose-200 px-5 py-4 text-sm font-medium text-rose-800">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => void handleGenerate()}
              disabled={loading}
              className="px-4 py-2 min-h-[40px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-extrabold whitespace-nowrap shrink-0 transition-colors"
            >
              Dobara Koshish Karein
            </button>
          </div>
        )}
      </div>

      {/* Loading Card */}
      {loading && (
        <div className="bg-white border border-blue-200 rounded-3xl p-10 sm:p-14 text-center shadow-sm space-y-4">
          <div className="w-16 h-16 rounded-2xl bg-blue-50 text-blue-700 flex items-center justify-center mx-auto">
            <Loader2 className="w-8 h-8 animate-spin" />
          </div>
          <h4 className="text-lg sm:text-xl font-extrabold text-slate-900">
            Teacher aapke liye Whiteboard Lesson bana rahi hain…
          </h4>
          <p className="text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
            {loadingHint || '5–6 visual diagrams, aasan revision points aur natural teacher voice taiyaar ki ja rahi hai.'}
          </p>
        </div>
      )}

      {/* Interactive Classroom Whiteboard Player */}
      {!loading && storyboard && activeScene && (
        <div className="space-y-6">
          {/* Classroom Whiteboard Frame */}
          <div className="rounded-3xl bg-gradient-to-b from-amber-200 via-amber-100 to-amber-200 p-3 sm:p-4 shadow-md border-2 border-amber-300/90">
            <div className="bg-white rounded-2xl border border-amber-200/80 overflow-hidden">
              {/* Top Whiteboard Info Bar */}
              <div className="px-5 sm:px-7 py-4 bg-slate-50 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-bold text-blue-700">
                    {storyboard.subjectArea} · Step {sceneIndex + 1} of {totalScenes}
                  </p>
                  <h4 className="text-base sm:text-xl font-extrabold text-slate-900 truncate">
                    {storyboard.topicTitle}
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCaptions((v) => !v)}
                  className={`flex items-center gap-2 px-4 py-2 min-h-[42px] rounded-xl text-xs sm:text-sm font-bold transition-colors whitespace-nowrap shrink-0 ${
                    showCaptions
                      ? 'bg-[#1e1b4b] text-white'
                      : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                  title="Show / Hide Subtitles"
                >
                  <Subtitles className="w-4 h-4 shrink-0" />
                  <span>{showCaptions ? 'Captions On' : 'Captions Off'}</span>
                </button>
              </div>

              <div className="p-5 sm:p-7 space-y-5">
                <div className="flex items-center justify-between gap-3">
                  <h5 className="text-base sm:text-lg font-extrabold text-slate-900">
                    {sceneIndex + 1}. {activeScene.title}
                  </h5>
                  <span className="text-xs sm:text-sm font-mono font-bold tabular-nums text-blue-700 whitespace-nowrap">
                    {Math.round(sceneProgress * 100)}%
                  </span>
                </div>

                {/* Animated Diagram Stage */}
                <div className="rounded-2xl overflow-hidden border border-slate-200 bg-slate-50/40">
                  <WhiteboardDiagramCanvas scene={activeScene} progress={sceneProgress} />
                </div>

                {/* 3 Crisp Progressive Takeaways */}
                <div className="pt-4 border-t border-slate-100 space-y-3">
                  <p className="text-xs font-bold text-slate-500">Key Points to Remember</p>
                  {(activeScene.bullets || []).slice(0, 3).map((bullet, bIdx) => {
                    const thresholds = [0.28, 0.54, 0.76];
                    const visible = sceneProgress >= thresholds[bIdx];
                    return (
                      <div
                        key={`${sceneIndex}-b-${bIdx}`}
                        className={`flex items-start gap-3.5 p-4 rounded-2xl transition-all duration-300 ${
                          visible
                            ? 'bg-emerald-50/75 border border-emerald-200/80 opacity-100 svis-wb-fade'
                            : 'bg-slate-50 border border-slate-100 opacity-35'
                        }`}
                      >
                        <CheckCircle2
                          className={`w-5 h-5 shrink-0 mt-0.5 ${
                            visible ? 'text-emerald-600' : 'text-slate-300'
                          }`}
                        />
                        <span className="text-sm sm:text-base font-medium text-slate-800 leading-relaxed">
                          {bullet}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Synchronized Subtitle Bar */}
              {showCaptions && (
                <div className="bg-slate-900 px-6 py-4 text-center">
                  <p className="text-sm sm:text-base font-medium text-white leading-relaxed max-w-3xl mx-auto">
                    {activeScene.captionText}
                  </p>
                </div>
              )}
            </div>

            {/* Classroom Marker Tray */}
            <div className="flex items-center justify-between px-4 pt-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-block w-10 h-2 rounded-full bg-blue-600 shadow-xs" />
                <span className="inline-block w-10 h-2 rounded-full bg-emerald-600 shadow-xs" />
                <span className="inline-block w-10 h-2 rounded-full bg-rose-500 shadow-xs" />
                <span className="inline-block w-8 h-2.5 rounded-sm bg-slate-700 ml-2" />
              </div>
              <span className="text-xs font-bold text-amber-950">Smart Classroom Board</span>
            </div>
          </div>

          {/* Playback Control Deck */}
          <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-5 sm:p-6 space-y-5">
            <div className="flex items-center gap-4">
              <span className="text-xs sm:text-sm font-mono font-bold tabular-nums text-slate-600 whitespace-nowrap">
                Scene {sceneIndex + 1} / {totalScenes}
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(0.1, totalScenes - 0.01)}
                step={0.05}
                value={globalTimelineValue}
                onChange={(e) => handleScrub(parseFloat(e.target.value))}
                aria-label="Lesson timeline scrubber"
                className="flex-1 accent-blue-700 cursor-pointer h-2.5"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => handleStepScene(-1)}
                  disabled={sceneIndex === 0}
                  className="p-3 min-w-[46px] min-h-[46px] rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-800 flex items-center justify-center transition-colors"
                  title="Previous Scene"
                >
                  <SkipBack className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  className="flex items-center justify-center gap-2.5 px-6 py-3 min-h-[46px] rounded-xl bg-[#1e1b4b] hover:bg-[#312e81] text-white text-sm sm:text-base font-extrabold shadow-xs transition-colors whitespace-nowrap"
                >
                  {voiceLoading && isPlaying ? (
                    <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                  ) : isPlaying ? (
                    <Pause className="w-5 h-5 shrink-0" />
                  ) : (
                    <Play className="w-5 h-5 shrink-0" />
                  )}
                  <span>{voiceLoading && isPlaying ? 'Loading Voice…' : isPlaying ? 'Pause' : 'Play'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleStepScene(1)}
                  disabled={sceneIndex >= totalScenes - 1}
                  className="p-3 min-w-[46px] min-h-[46px] rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-800 flex items-center justify-center transition-colors"
                  title="Next Scene"
                >
                  <SkipForward className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={handleReplay}
                  className="p-3 min-w-[46px] min-h-[46px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center transition-colors"
                  title="Replay"
                >
                  <RotateCcw className="w-5 h-5" />
                </button>
              </div>

              <div className="flex items-center gap-2.5">
                <div className="flex items-center gap-1 bg-slate-100 rounded-xl p-1 border border-slate-200">
                  {([1, 1.25] as const).map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => handleSpeedToggle(spd)}
                      className={`px-3.5 py-2 min-h-[38px] rounded-lg text-xs sm:text-sm font-bold tabular-nums transition-colors whitespace-nowrap ${
                        playbackSpeed === spd
                          ? 'bg-[#1e1b4b] text-white'
                          : 'bg-transparent text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const nextMuted = !muted;
                    setMuted(nextMuted);
                    if (isPlaying && storyboard) {
                      playSceneAt(storyboard, sceneIndex, playbackSpeed, selectedVoiceUri, nextMuted, language);
                    }
                  }}
                  className={`flex items-center gap-2 px-4 py-2.5 min-h-[46px] rounded-xl border text-xs sm:text-sm font-bold transition-colors whitespace-nowrap ${
                    muted
                      ? 'bg-rose-50 border-rose-200 text-rose-700'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  }`}
                  title={muted ? 'Unmute Voice' : 'Mute Voice'}
                >
                  {muted ? <VolumeX className="w-4 h-4 shrink-0" /> : <Volume2 className="w-4 h-4 shrink-0" />}
                  <span>{muted ? 'Muted' : 'Audio On'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Bottom 2-Column Split: Lesson Steps + Teacher Voice Settings */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Storyboard Scenes */}
            <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200/90 p-6 shadow-sm flex flex-col justify-between space-y-5">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <BookOpen className="w-5 h-5 text-blue-700 shrink-0" />
                    <h5 className="text-base font-extrabold text-slate-900">
                      Lesson Steps ({totalScenes} Scenes)
                    </h5>
                  </div>
                  <span className="text-xs font-medium text-slate-500">Tap any step to jump</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {storyboard.scenes.map((sc, idx) => {
                    const active = idx === sceneIndex;
                    return (
                      <button
                        key={`sc-${sc.sceneNumber ?? idx}-${idx}`}
                        type="button"
                        onClick={() => playSceneAt(storyboard, idx, playbackSpeed, selectedVoiceUri, muted, language)}
                        className={`text-left px-4 py-3.5 min-h-[54px] rounded-2xl border text-xs sm:text-sm transition-all flex items-center justify-between gap-3 ${
                          active
                            ? 'bg-blue-50 border-blue-500 text-slate-900 font-extrabold shadow-xs'
                            : 'bg-slate-50/70 border-slate-200 text-slate-700 hover:bg-slate-100 font-semibold'
                        }`}
                      >
                        <span className="truncate">
                          {idx + 1}. {sc.title}
                        </span>
                        <span className="text-xs font-bold text-blue-700 shrink-0 whitespace-nowrap">
                          {active && isPlaying ? 'Playing' : 'Play'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {storyboard.summaryLine && (
                <div className="pt-4 border-t border-slate-100 text-sm text-slate-700 leading-relaxed">
                  <strong className="text-slate-900">Key Takeaway:</strong> {storyboard.summaryLine}
                </div>
              )}
            </div>

            {/* Natural Human AI Teacher Voice Picker */}
            <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200/90 p-6 shadow-sm flex flex-col justify-between space-y-5">
              <div className="space-y-4">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <h5 className="text-base font-extrabold text-slate-900">Teacher Voice</h5>
                    <span className="text-xs font-bold text-emerald-700">Natural Voice</span>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-500">
                    Apni pasand ke teacher ki awaaz chunein.
                  </p>
                </div>
                <select
                  value={selectedVoiceUri}
                  onChange={(e) => {
                    unlockAudioPlayback();
                    const nextUri = e.target.value;
                    setSelectedVoiceUri(nextUri);
                    try {
                      localStorage.setItem('svis_doubt_teacher_voice_v1', nextUri);
                    } catch {
                      // Ignore storage error
                    }
                    if (isPlaying && storyboard) {
                      playSceneAt(storyboard, sceneIndex, playbackSpeed, nextUri, muted, language);
                    }
                  }}
                  aria-label="Choose Natural Teacher Voice"
                  className="w-full rounded-2xl border border-slate-300 bg-slate-50 px-4 py-3.5 text-sm font-semibold text-slate-800 focus:outline-none focus:border-blue-600"
                >
                  {voiceOptions.map((v, vIdx) => (
                    <option key={`${v.uri}-${vIdx}`} value={v.uri}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={handleTestVoice}
                className="w-full flex items-center justify-center gap-2.5 py-3.5 px-5 min-h-[50px] rounded-2xl border-2 border-blue-200 bg-blue-50 hover:bg-blue-100 text-sm font-extrabold text-blue-950 transition-colors"
              >
                {voiceLoading && testingVoice ? (
                  <Loader2 className="w-4 h-4 text-blue-700 animate-spin shrink-0" />
                ) : (
                  <Volume2 className="w-4 h-4 text-blue-700 shrink-0" />
                )}
                <span>
                  {voiceLoading && testingVoice
                    ? 'Preparing Natural Voice…'
                    : testingVoice
                      ? 'Stop Voice Test'
                      : 'Test Teacher Voice'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Spacious Welcome Empty State */}
      {!loading && !storyboard && (
        <div className="bg-white border border-slate-200/90 rounded-3xl p-8 sm:p-10 shadow-sm space-y-7">
          <div className="text-center max-w-2xl mx-auto space-y-2.5">
            <div className="w-16 h-16 rounded-2xl bg-blue-50 border border-blue-100 text-blue-700 flex items-center justify-center mx-auto">
              <Sparkles className="w-8 h-8" />
            </div>
            <h4 className="text-lg sm:text-xl font-extrabold text-slate-900">
              Koi bhi mushkil chapter 1 minute mein samjhein!
            </h4>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
              Upar apna sawal likhein ya popular topic chunein. Teacher whiteboard par visual diagram bana kar aasan Hindi, English ya Hinglish mein samjhayengi.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
            <div className="rounded-2xl bg-slate-50 border border-slate-200/70 p-5 space-y-1.5">
              <div className="text-xs font-extrabold text-blue-700">Step 1</div>
              <div className="text-sm font-extrabold text-slate-900">Animated Whiteboard</div>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Har concept ke liye 5–6 clean visual diagrams aur formulas.
              </p>
            </div>
            <div className="rounded-2xl bg-slate-50 border border-slate-200/70 p-5 space-y-1.5">
              <div className="text-xs font-extrabold text-emerald-700">Step 2</div>
              <div className="text-sm font-extrabold text-slate-900">Natural Teacher Voice</div>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Real classroom jaisi aasan aur clear Hindi, English ya Hinglish voice.
              </p>
            </div>
            <div className="rounded-2xl bg-slate-50 border border-slate-200/70 p-5 space-y-1.5">
              <div className="text-xs font-extrabold text-amber-700">Step 3</div>
              <div className="text-sm font-extrabold text-slate-900">Easy Revision Points</div>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Har scene ke 3 quick exam points aur synchronized captions.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Watch-Ad-Only Freemium Unlock Modal */}
      {showUnlockModal && (
        <div
          className="fixed inset-0 z-[10050] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-5"
          onClick={() => adCountdown === null && setShowUnlockModal(false)}
        >
          <div
            className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-2xl p-6 sm:p-8 space-y-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-4">
              <div className="w-13 h-13 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <Lock className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h4 className="text-lg font-extrabold text-slate-900 leading-snug">
                  Aaj ke 3 Free Videos Poore Ho Gaye!
                </h4>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Chhota sa ad dekh kar +3 aur Doubt Solver videos turant free unlock karein.
                </p>
              </div>
            </div>

            {unlockFeedback ? (
              <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-5 text-sm sm:text-base font-bold text-emerald-800 text-center">
                {unlockFeedback}
              </div>
            ) : (
              <div className="space-y-4">
                <button
                  type="button"
                  disabled={adCountdown !== null}
                  onClick={handleRewardedAdUnlock}
                  className="w-full flex items-center justify-center gap-2.5 px-5 py-4 min-h-[54px] rounded-2xl bg-gradient-to-r from-[#1e1b4b] to-[#2563eb] hover:opacity-95 disabled:opacity-75 text-white text-sm sm:text-base font-extrabold shadow-md transition-all"
                >
                  <Gift className="w-5 h-5 shrink-0" />
                  <span>
                    {adCountdown !== null
                      ? `Unlocking +3 Videos in ${adCountdown}s…`
                      : 'Watch Ad & Unlock +3 Free Videos'}
                  </span>
                </button>

                <p className="text-xs sm:text-sm text-slate-500 text-center leading-relaxed">
                  Har naye din 3 free videos apne aap reset ho jaate hain.
                </p>
              </div>
            )}

            <div className="flex justify-end pt-4 border-t border-slate-100">
              <button
                type="button"
                disabled={adCountdown !== null}
                onClick={() => setShowUnlockModal(false)}
                className="px-5 py-2.5 min-h-[42px] rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-sm font-bold text-slate-700 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default WhiteboardVideoExplainer;
