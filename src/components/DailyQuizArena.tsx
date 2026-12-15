import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Trophy,
  Clock,
  CalendarDays,
  Play,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Award,
  Sparkles,
  ChevronRight,
  ChevronLeft,
  Lock,
  BookOpen,
  Lightbulb,
} from 'lucide-react';
import type { DailyQuizDoc, DailyQuizAttemptDoc } from '../firebase-sync';
import {
  getIstClockInfo,
  formatCountdownHms,
  formatStopwatchSec,
  formatDateKeyReadable,
  getClassSyllabusProfile,
  type IstClockInfo,
} from '../utils/dailyQuizBank';

interface StudentSessionInfo {
  id: string;
  roll?: string;
  name: string;
  studentClass: string;
  section?: string;
}

interface RankedAttempt extends DailyQuizAttemptDoc {
  rank: number;
}

interface StudentDateHistoryRow {
  dateKey: string;
  rank: number;
  totalParticipants: number;
  score: number;
  total: number;
  timeTakenSec: number;
  submittedAt: string;
  isFinal: boolean;
}

interface SavedDraftState {
  dateKey: string;
  studentId: string;
  answers: number[];
  startMs: number;
}

const SECTIONED_CLASSES = new Set(['Nursery', 'LKG', 'UKG', 'Class 1', 'Class 2']);
const DRAFT_STORAGE_KEY = 'svis_daily_quiz_draft_v1';

function readStudentSession(): StudentSessionInfo | null {
  try {
    const key = window.__SVIS_BRIDGE?.DB_KEYS?.STUDENT_SESSION || 'svis_student_session_v4';
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StudentSessionInfo;
    if (!parsed || !parsed.id || !parsed.studentClass) return null;
    return parsed;
  } catch {
    return null;
  }
}

function toSafeStudentId(rawId: string): string {
  return String(rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 128);
}

function formatClassScopeLabel(studentClass: string, section?: string): string {
  const cls = getClassSyllabusProfile(studentClass).classLabel;
  if (SECTIONED_CLASSES.has(cls)) {
    const sec = section && ['Section A', 'Section B', 'Section C', 'Section D'].includes(section) ? section : 'Section A';
    return `${cls} • ${sec}`;
  }
  return cls;
}

function rankAttempts(list: DailyQuizAttemptDoc[]): RankedAttempt[] {
  const deduped = new Map<string, DailyQuizAttemptDoc>();
  for (const item of list) {
    if (item && item.id) deduped.set(item.id, item);
  }
  const sorted = Array.from(deduped.values()).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.timeTakenSec !== b.timeTakenSec) return a.timeTakenSec - b.timeTakenSec;
    return String(a.submittedAt || '').localeCompare(String(b.submittedAt || ''));
  });
  return sorted.map((item, idx) => ({ ...item, rank: idx + 1 }));
}

function formatRankBadge(rank: number): { emoji: string; label: string; bgClass: string; textClass: string } {
  if (rank === 1) {
    return { emoji: '🥇', label: '1st Rank', bgClass: 'bg-amber-100 border-amber-300', textClass: 'text-amber-900' };
  }
  if (rank === 2) {
    return { emoji: '🥈', label: '2nd Rank', bgClass: 'bg-slate-100 border-slate-300', textClass: 'text-slate-800' };
  }
  if (rank === 3) {
    return { emoji: '🥉', label: '3rd Rank', bgClass: 'bg-orange-100 border-orange-300', textClass: 'text-orange-900' };
  }
  return { emoji: '🏅', label: `Rank #${rank}`, bgClass: 'bg-blue-50 border-blue-200', textClass: 'text-blue-900' };
}

function formatSubmittedClockIst(isoStr: string): string {
  if (!isoStr) return '—';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(dt);
}

async function waitForDailyQuizApi(maxWaitMs = 6000) {
  if (window.__svisDailyQuiz) return window.__svisDailyQuiz;
  const start = Date.now();
  while (!window.__svisDailyQuiz && Date.now() - start < maxWaitMs) {
    await new Promise((r) => window.setTimeout(r, 120));
  }
  return window.__svisDailyQuiz || null;
}

function readQuizDraft(dateKey: string, studentId: string): SavedDraftState | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedDraftState;
    if (
      parsed &&
      parsed.dateKey === dateKey &&
      parsed.studentId === studentId &&
      Array.isArray(parsed.answers) &&
      parsed.answers.length === 10 &&
      typeof parsed.startMs === 'number' &&
      parsed.startMs > 0
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function saveQuizDraft(draft: SavedDraftState): void {
  try {
    sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Ignore restricted WebView storage errors
  }
}

function clearQuizDraft(): void {
  try {
    sessionStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

interface DailyQuizArenaProps {
  isActive: boolean;
}

const DailyQuizArenaInner: React.FC<DailyQuizArenaProps> = ({ isActive }) => {
  const [student, setStudent] = useState<StudentSessionInfo | null>(() => readStudentSession());
  const [clock, setClock] = useState<IstClockInfo>(() => getIstClockInfo());
  const [subTab, setSubTab] = useState<'today' | 'leaderboard' | 'history'>('today');

  // Cloud data state (keyed cleanly by dateKey so multi-day records never truncate!)
  const [attemptsByDate, setAttemptsByDate] = useState<Record<string, DailyQuizAttemptDoc[]>>({});
  const [myOwnAttempts, setMyOwnAttempts] = useState<DailyQuizAttemptDoc[]>([]);
  const [loadingCloud, setLoadingCloud] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [submitWarning, setSubmitWarning] = useState<string | null>(null);

  // Today's quiz state
  const [todayQuiz, setTodayQuiz] = useState<DailyQuizDoc | null>(null);
  const [todayAttempt, setTodayAttempt] = useState<DailyQuizAttemptDoc | null>(null);
  const [startingQuiz, setStartingQuiz] = useState(false);
  const [submittingQuiz, setSubmittingQuiz] = useState(false);
  const [showAnswerReview, setShowAnswerReview] = useState(false);

  // Active quiz runner state
  const [quizRunning, setQuizRunning] = useState(false);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [selectedAnswers, setSelectedAnswers] = useState<number[]>(() => Array(10).fill(-1));
  const [elapsedSec, setElapsedSec] = useState(0);
  const quizStartMsRef = useRef<number | null>(null);
  const quizCardTopRef = useRef<HTMLDivElement | null>(null);
  const lastStudentKeyRef = useRef<string>('');

  // Leaderboard date filter
  const [selectedBoardDate, setSelectedBoardDate] = useState<string>('');

  // Keep IST clock ticking every second
  useEffect(() => {
    setClock(getIstClockInfo());
    const id = window.setInterval(() => {
      setClock(getIstClockInfo());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Refresh student session whenever tab becomes active or storage/session updates
  useEffect(() => {
    const syncSession = () => {
      setStudent(readStudentSession());
    };
    syncSession();
    window.addEventListener('svisStudentSessionUpdated', syncSession);
    window.addEventListener('storage', syncSession);
    return () => {
      window.removeEventListener('svisStudentSessionUpdated', syncSession);
      window.removeEventListener('storage', syncSession);
    };
  }, [isActive]);

  // Reset all arena state cleanly when switching students / logging out (sibling safety)
  const studentKey = student ? `${student.id}|${student.studentClass}|${student.section || 'Section A'}` : '';
  useEffect(() => {
    if (lastStudentKeyRef.current !== studentKey) {
      lastStudentKeyRef.current = studentKey;
      setAttemptsByDate({});
      setMyOwnAttempts([]);
      setTodayQuiz(null);
      setTodayAttempt(null);
      setQuizRunning(false);
      setCurrentIdx(0);
      setSelectedAnswers(Array(10).fill(-1));
      setElapsedSec(0);
      setShowAnswerReview(false);
      setCloudError(null);
      setSubmitWarning(null);
      setSelectedBoardDate('');
      quizStartMsRef.current = null;
    }
  }, [studentKey]);

  // Live stopwatch while quiz is running
  useEffect(() => {
    if (!quizRunning) return;
    const id = window.setInterval(() => {
      if (quizStartMsRef.current !== null) {
        const diff = Math.max(1, Math.floor((Date.now() - quizStartMsRef.current) / 1000));
        setElapsedSec(diff);
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [quizRunning]);

  const loadArenaData = useCallback(async () => {
    const s = readStudentSession();
    setStudent(s);
    if (!s) return;

    setLoadingCloud(true);
    setCloudError(null);
    try {
      const api = await waitForDailyQuizApi(6000);
      if (!api) {
        setCloudError('Cloud connection is still starting. Please tap Refresh in a moment.');
        return;
      }

      const nowClock = getIstClockInfo();
      const targetSec = s.section || 'Section A';

      const [myAttempts, todayClassAttempts, prevClassAttempts, myToday, existingTodayQuiz] = await Promise.all([
        api.fetchStudentOwnQuizAttempts(s.id),
        api.fetchClassQuizAttemptsForDate(nowClock.dateKey, s.studentClass, targetSec),
        api.fetchClassQuizAttemptsForDate(nowClock.prevDateKey, s.studentClass, targetSec),
        api.getStudentAttempt(nowClock.dateKey, s.id),
        api.getDailyQuizIfExists(nowClock.dateKey, s.studentClass),
      ]);

      // Fetch class boards for all other dates this student personally played (in parallel batches of 5)
      const nextByDate: Record<string, DailyQuizAttemptDoc[]> = {
        [nowClock.dateKey]: todayClassAttempts,
        [nowClock.prevDateKey]: prevClassAttempts,
      };

      const extraDates = Array.from(
        new Set(
          myAttempts
            .map((a) => a.dateKey)
            .filter((dk) => dk && dk !== nowClock.dateKey && dk !== nowClock.prevDateKey)
        )
      )
        .sort((a, b) => b.localeCompare(a))
        .slice(0, 3);

      for (let i = 0; i < extraDates.length; i += 5) {
        const chunk = extraDates.slice(i, i + 5);
        const results = await Promise.all(
          chunk.map((dk) =>
            api.fetchClassQuizAttemptsForDate(dk, s.studentClass, targetSec).catch(() => [] as DailyQuizAttemptDoc[])
          )
        );
        chunk.forEach((dk, idx) => {
          nextByDate[dk] = results[idx];
        });
      }

      setMyOwnAttempts(myAttempts);
      setAttemptsByDate(nextByDate);
      setTodayAttempt(myToday);
      if (existingTodayQuiz) {
        setTodayQuiz(existingTodayQuiz);
      }
    } catch (err) {
      console.error('DailyQuizArena load error:', err);
      setCloudError('Network thoda slow hai — kripya Refresh button dabayein.');
    } finally {
      setLoadingCloud(false);
    }
  }, []);

  // Load whenever tab opens OR when a logged-in student mounts/changes
  useEffect(() => {
    if (studentKey && isActive) {
      void loadArenaData();
    }
  }, [isActive, studentKey, loadArenaData]);

  // Build ranked map for every fetched date
  const rankedByDate = useMemo(() => {
    const rankedMap = new Map<string, RankedAttempt[]>();
    for (const [dk, list] of Object.entries(attemptsByDate)) {
      if (list.length > 0) {
        rankedMap.set(dk, rankAttempts(list));
      }
    }
    return rankedMap;
  }, [attemptsByDate]);

  // All available dates sorted newest -> oldest
  const availableDates = useMemo(() => {
    const set = new Set<string>();
    for (const [dk, list] of Object.entries(attemptsByDate)) {
      if (list.length > 0) set.add(dk);
    }
    for (const att of myOwnAttempts) {
      if (att.dateKey) set.add(att.dateKey);
    }
    if (clock.phase !== 'before') {
      set.add(clock.dateKey);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [attemptsByDate, myOwnAttempts, clock.dateKey, clock.phase]);

  // Keep selectedBoardDate sensible
  useEffect(() => {
    if (selectedBoardDate && availableDates.includes(selectedBoardDate)) return;
    if (availableDates.length > 0) {
      setSelectedBoardDate(availableDates[0]);
    } else {
      setSelectedBoardDate(clock.dateKey);
    }
  }, [availableDates, selectedBoardDate, clock.dateKey]);

  // If user switches board date to a date whose class attempts aren't fetched yet, fetch on demand (only when tab is active!)
  useEffect(() => {
    if (!isActive || !student || !selectedBoardDate || attemptsByDate[selectedBoardDate]) return;
    void (async () => {
      const api = await waitForDailyQuizApi(3000);
      if (!api) return;
      try {
        const list = await api.fetchClassQuizAttemptsForDate(
          selectedBoardDate,
          student.studentClass,
          student.section || 'Section A'
        );
        setAttemptsByDate((prev) => ({ ...prev, [selectedBoardDate]: list }));
      } catch {
        // Ignore transient on-demand load failure
      }
    })();
  }, [isActive, student, selectedBoardDate, attemptsByDate]);

  // Student's personal Date-wise Result History
  const myHistoryRows = useMemo<StudentDateHistoryRow[]>(() => {
    if (!student) return [];
    const safeStudId = toSafeStudentId(student.id);
    const seenDates = new Set<string>();
    const rows: StudentDateHistoryRow[] = [];

    for (const att of myOwnAttempts) {
      if (!att.dateKey || seenDates.has(att.dateKey)) continue;
      seenDates.add(att.dateKey);
      const rankedList = rankedByDate.get(att.dateKey) || rankAttempts([att]);
      const mine = rankedList.find((r) => r.studentId === student.id || r.studentId === safeStudId) || {
        ...att,
        rank: 1,
      };
      const isFinal = att.dateKey < clock.dateKey || (att.dateKey === clock.dateKey && clock.phase === 'closed');
      rows.push({
        dateKey: att.dateKey,
        rank: mine.rank,
        totalParticipants: Math.max(1, rankedList.length),
        score: att.score,
        total: att.total,
        timeTakenSec: att.timeTakenSec,
        submittedAt: att.submittedAt,
        isFinal,
      });
    }

    // Ensure todayAttempt is always reflected immediately even before reload finishes
    if (todayAttempt && !seenDates.has(todayAttempt.dateKey)) {
      const rankedList = rankedByDate.get(todayAttempt.dateKey) || rankAttempts([todayAttempt]);
      const mine = rankedList.find((r) => r.studentId === student.id || r.studentId === safeStudId) || {
        ...todayAttempt,
        rank: 1,
      };
      const isFinal =
        todayAttempt.dateKey < clock.dateKey || (todayAttempt.dateKey === clock.dateKey && clock.phase === 'closed');
      rows.push({
        dateKey: todayAttempt.dateKey,
        rank: mine.rank,
        totalParticipants: Math.max(1, rankedList.length),
        score: todayAttempt.score,
        total: todayAttempt.total,
        timeTakenSec: todayAttempt.timeTakenSec,
        submittedAt: todayAttempt.submittedAt,
        isFinal,
      });
    }

    return rows.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  }, [student, myOwnAttempts, todayAttempt, rankedByDate, clock.dateKey, clock.phase]);

  const myStats = useMemo(() => {
    if (myHistoryRows.length === 0) {
      return { played: 0, bestRank: null as number | null, avgScore: '0.0', fastestSec: null as number | null };
    }
    let bestRank = Infinity;
    let totalScore = 0;
    let fastest = Infinity;
    for (const r of myHistoryRows) {
      if (r.rank < bestRank) bestRank = r.rank;
      totalScore += r.score;
      if (r.timeTakenSec < fastest) fastest = r.timeTakenSec;
    }
    return {
      played: myHistoryRows.length,
      bestRank: Number.isFinite(bestRank) ? bestRank : null,
      avgScore: (totalScore / myHistoryRows.length).toFixed(1),
      fastestSec: Number.isFinite(fastest) ? fastest : null,
    };
  }, [myHistoryRows]);

  const todayRankedList = useMemo(() => rankedByDate.get(clock.dateKey) || [], [rankedByDate, clock.dateKey]);
  const myTodayRanked = useMemo(() => {
    if (!student) return null;
    const safeStudId = toSafeStudentId(student.id);
    return todayRankedList.find((r) => r.studentId === student.id || r.studentId === safeStudId) || null;
  }, [student, todayRankedList]);

  // Latest completed/final date for the pre-7PM / post-11PM spotlight card
  const latestFinalSpotlight = useMemo(() => {
    const finalDates = Array.from(rankedByDate.keys())
      .filter((dk) => dk < clock.dateKey || (dk === clock.dateKey && clock.phase === 'closed'))
      .sort((a, b) => b.localeCompare(a));
    if (finalDates.length === 0) return null;
    const dk = finalDates[0];
    return { dateKey: dk, top3: (rankedByDate.get(dk) || []).slice(0, 3) };
  }, [rankedByDate, clock.dateKey, clock.phase]);

  const handleStartTodayQuiz = async () => {
    if (!student || startingQuiz) return;
    const nowClock = getIstClockInfo();
    if (nowClock.phase !== 'live') {
      setCloudError('Quiz window is strictly 7:00 PM – 11:00 PM IST.');
      return;
    }

    setStartingQuiz(true);
    setCloudError(null);
    setSubmitWarning(null);
    try {
      const api = await waitForDailyQuizApi(6000);
      if (!api) {
        setCloudError('Cloud service connect ho rahi hai — 3 second baad dobara Start button dabayein.');
        return;
      }

      // Double-check if already attempted today
      const existingAtt = await api.getStudentAttempt(nowClock.dateKey, student.id);
      if (existingAtt) {
        clearQuizDraft();
        setTodayAttempt(existingAtt);
        const existingQuiz = await api.getDailyQuizIfExists(nowClock.dateKey, student.studentClass);
        if (existingQuiz) setTodayQuiz(existingQuiz);
        return;
      }

      const quizDoc = await api.getOrCreateDailyQuiz(nowClock.dateKey, student.studentClass);
      setTodayQuiz(quizDoc);

      // Restore in-progress draft if student refreshed mid-quiz today
      const draft = readQuizDraft(nowClock.dateKey, student.id);
      if (draft) {
        setSelectedAnswers(draft.answers);
        const firstUnanswered = draft.answers.findIndex((a) => a === -1);
        setCurrentIdx(firstUnanswered === -1 ? 9 : firstUnanswered);
        quizStartMsRef.current = draft.startMs;
        setElapsedSec(Math.max(1, Math.floor((Date.now() - draft.startMs) / 1000)));
      } else {
        const initialAnswers = Array(10).fill(-1);
        const nowMs = Date.now();
        setSelectedAnswers(initialAnswers);
        setCurrentIdx(0);
        quizStartMsRef.current = nowMs;
        setElapsedSec(1);
        saveQuizDraft({
          dateKey: nowClock.dateKey,
          studentId: student.id,
          answers: initialAnswers,
          startMs: nowMs,
        });
      }
      setQuizRunning(true);
    } catch (err) {
      console.error('Start quiz error:', err);
      setCloudError('Aaj ka quiz load karne me dikkat aayi — kripya dobara Start Quiz dabayein.');
    } finally {
      setStartingQuiz(false);
    }
  };

  const handleSelectOption = (qIndex: number, optIndex: number) => {
    setSubmitWarning(null);
    setSelectedAnswers((prev) => {
      const next = [...prev];
      next[qIndex] = optIndex;
      if (todayQuiz && student && quizStartMsRef.current !== null) {
        saveQuizDraft({
          dateKey: todayQuiz.dateKey,
          studentId: student.id,
          answers: next,
          startMs: quizStartMsRef.current,
        });
      }
      return next;
    });
  };

  const handleSubmitQuiz = async () => {
    if (!student || !todayQuiz || submittingQuiz) return;

    const unanswered = selectedAnswers.findIndex((a) => a === -1);
    if (unanswered !== -1) {
      setCurrentIdx(unanswered);
      setSubmitWarning(`Question ${unanswered + 1} ka answer abhi select nahi hua hai — kripya choose karein!`);
      quizCardTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    setSubmittingQuiz(true);
    setCloudError(null);
    setSubmitWarning(null);
    const totalSec = quizStartMsRef.current
      ? Math.max(1, Math.min(14400, Math.round((Date.now() - quizStartMsRef.current) / 1000)))
      : Math.max(1, Math.min(14400, elapsedSec));

    let score = 0;
    todayQuiz.questions.forEach((q, idx) => {
      if (selectedAnswers[idx] === q.answerIndex) score += 1;
    });

    try {
      const api = await waitForDailyQuizApi(6000);
      if (!api) {
        setSubmitWarning('Internet connection slow hai — aapke saare 10 answers safe hain, dobara Submit button dabayein.');
        return;
      }

      const saved = await api.submitDailyQuizAttempt({
        dateKey: todayQuiz.dateKey,
        studentId: student.id,
        studentName: student.name,
        studentRoll: student.roll || '',
        studentClass: student.studentClass,
        section: student.section || 'Section A',
        score,
        timeTakenSec: totalSec,
        answers: selectedAnswers,
      });

      clearQuizDraft();
      setQuizRunning(false);
      quizStartMsRef.current = null;
      setTodayAttempt(saved);
      setShowAnswerReview(false);
      setSelectedBoardDate(todayQuiz.dateKey);

      // Update local state immediately + fetch live class leaderboard
      setMyOwnAttempts((prev) => {
        const filtered = prev.filter((a) => a.id !== saved.id);
        return [saved, ...filtered];
      });
      const refreshedToday = await api
        .fetchClassQuizAttemptsForDate(todayQuiz.dateKey, student.studentClass, student.section || 'Section A')
        .catch(() => [saved]);
      const mergedToday = refreshedToday.some((a) => a.id === saved.id) ? refreshedToday : [...refreshedToday, saved];
      setAttemptsByDate((prev) => ({ ...prev, [todayQuiz.dateKey]: mergedToday }));
    } catch (err) {
      console.error('Submit quiz error:', err);
      setSubmitWarning('Score save karne me network error aaya — aapke saare 10 answers safe hain, kripya dobara Submit dabayein.');
    } finally {
      setSubmittingQuiz(false);
    }
  };

  if (!student) {
    return (
      <div className="svis-edu-module rounded-2xl border border-blue-200 bg-white p-6 text-center shadow-sm">
        <p className="text-sm font-semibold text-slate-600">
          Please sign in to the Student Portal to enter your Class Daily Quiz Arena.
        </p>
      </div>
    );
  }

  const classScopeLabel = formatClassScopeLabel(student.studentClass, student.section);
  const syllabusProfile = getClassSyllabusProfile(student.studentClass);
  const answeredCount = selectedAnswers.filter((a) => a !== -1).length;
  const firstUnansweredIdx = selectedAnswers.findIndex((a) => a === -1);

  const activeBoardList = rankedByDate.get(selectedBoardDate) || [];
  const isBoardDateFinal =
    selectedBoardDate < clock.dateKey || (selectedBoardDate === clock.dateKey && clock.phase === 'closed');
  const safeStudentId = toSafeStudentId(student.id);

  return (
    <div className="svis-edu-module space-y-4">
      {/* HERO HEADER */}
      <div className="rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-900 via-blue-900 to-sky-900 p-5 text-white shadow-md">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-2 rounded-lg border border-amber-300/40 bg-amber-400/15 px-2.5 py-1 text-xs font-extrabold tracking-wide text-amber-200">
              <Trophy className="h-3.5 w-3.5" />
              <span>{classScopeLabel} • STRICT CLASS-ONLY ARENA</span>
            </div>
            <h3 className="mt-2 text-xl font-extrabold tracking-tight text-white sm:text-2xl">
              🏆 Daily Quiz Arena (रोज़ाना क्विज़ प्रतियोगिता)
            </h3>
            <p className="mt-1 text-xs text-blue-100 sm:text-sm">
              Daily 10 NCERT/CBSE &amp; GK Questions tailored strictly for <strong>{syllabusProfile.classLabel}</strong> • 7:00 PM – 11:00 PM IST
            </p>
          </div>

          <div className="flex flex-col items-start gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3.5 py-2.5 backdrop-blur-sm sm:items-end">
            <div className="flex items-center gap-1.5 text-xs font-bold text-blue-100">
              <Clock className="h-3.5 w-3.5 text-amber-300" />
              <span>
                {formatDateKeyReadable(clock.dateKey)} • {clock.formattedTimeIst}
              </span>
            </div>
            {clock.phase === 'live' ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-400/40 bg-emerald-500/25 px-2.5 py-1 text-xs font-extrabold text-emerald-200">
                <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                LIVE NOW • Closes in {formatCountdownHms(clock.secondsUntilClose)}
              </span>
            ) : clock.phase === 'before' ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-400/40 bg-amber-500/25 px-2.5 py-1 text-xs font-extrabold text-amber-200">
                ⏳ Opens at 7:00 PM IST ({formatCountdownHms(clock.secondsUntilOpen)})
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-rose-300/40 bg-rose-500/25 px-2.5 py-1 text-xs font-extrabold text-rose-100">
                🔒 Today’s Window Closed • Final Ranks Locked
              </span>
            )}
          </div>
        </div>

        {/* 3 SUB-TABS */}
        <div className="mt-4 grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => setSubTab('today')}
            className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-extrabold transition sm:text-sm ${
              subTab === 'today'
                ? 'bg-white text-indigo-950 shadow-sm'
                : 'border border-white/15 bg-white/10 text-blue-100 hover:bg-white/20'
            }`}
          >
            <Sparkles className="h-4 w-4 shrink-0" />
            <span className="truncate">Today’s Quiz</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('leaderboard');
              void loadArenaData();
            }}
            className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-extrabold transition sm:text-sm ${
              subTab === 'leaderboard'
                ? 'bg-white text-indigo-950 shadow-sm'
                : 'border border-white/15 bg-white/10 text-blue-100 hover:bg-white/20'
            }`}
          >
            <Trophy className="h-4 w-4 shrink-0" />
            <span className="truncate">Class Rank Board</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('history');
              void loadArenaData();
            }}
            className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-extrabold transition sm:text-sm ${
              subTab === 'history'
                ? 'bg-white text-indigo-950 shadow-sm'
                : 'border border-white/15 bg-white/10 text-blue-100 hover:bg-white/20'
            }`}
          >
            <CalendarDays className="h-4 w-4 shrink-0" />
            <span className="truncate">My Results ({myHistoryRows.length})</span>
          </button>
        </div>
      </div>

      {cloudError && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800">
          <span>⚠️ {cloudError}</span>
          <button
            type="button"
            onClick={() => setCloudError(null)}
            className="rounded-md bg-rose-100 px-2 py-1 text-rose-900 hover:bg-rose-200"
          >
            OK
          </button>
        </div>
      )}

      {/* =====================================================================
          SUB-TAB 1: TODAY'S 7 PM – 11 PM QUIZ
          ===================================================================== */}
      {subTab === 'today' && (
        <div className="space-y-4">
          {/* ACTIVE QUIZ RUNNER */}
          {quizRunning && todayQuiz ? (
            <div ref={quizCardTopRef} className="rounded-2xl border-2 border-indigo-200 bg-white p-4 shadow-md sm:p-6">
              {/* Top Progress + Live Stopwatch */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3.5">
                <div className="flex items-center gap-2">
                  <span className="rounded-lg bg-indigo-100 px-2.5 py-1 text-xs font-extrabold text-indigo-900">
                    Question {currentIdx + 1} / 10
                  </span>
                  <span className="rounded-lg bg-sky-100 px-2.5 py-1 text-xs font-bold text-sky-900">
                    📘 {todayQuiz.questions[currentIdx]?.subject || 'General'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1 font-mono text-sm font-extrabold text-amber-900">
                    ⏱️ {formatStopwatchSec(elapsedSec)}
                  </span>
                  <span className="text-xs font-bold text-slate-500">{answeredCount}/10 Answered</span>
                </div>
              </div>

              {/* Progress Bar */}
              <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-indigo-600 to-sky-500 transition-all duration-300"
                  style={{ width: `${(answeredCount / 10) * 100}%` }}
                />
              </div>

              {/* Question Navigation Dots */}
              <div className="mt-3 flex flex-wrap gap-1.5">
                {todayQuiz.questions.map((_, idx) => {
                  const isAnswered = selectedAnswers[idx] !== -1;
                  const isCurrent = idx === currentIdx;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setCurrentIdx(idx);
                        setSubmitWarning(null);
                      }}
                      className={`h-8 w-8 rounded-lg border text-xs font-extrabold transition ${
                        isCurrent
                          ? 'border-indigo-700 bg-indigo-700 text-white shadow-sm'
                          : isAnswered
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                            : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>

              {submitWarning && (
                <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-extrabold text-amber-900">
                  ⚠️ {submitWarning}
                </div>
              )}

              {/* Active Question Card */}
              <div className="mt-5">
                <h4 className="text-base font-extrabold leading-snug text-slate-900 sm:text-lg">
                  Q{currentIdx + 1}. {todayQuiz.questions[currentIdx]?.q}
                </h4>

                <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {todayQuiz.questions[currentIdx]?.options.map((opt, optIdx) => {
                    const isSelected = selectedAnswers[currentIdx] === optIdx;
                    const optLetter = ['A', 'B', 'C', 'D'][optIdx];
                    return (
                      <button
                        key={optIdx}
                        type="button"
                        onClick={() => handleSelectOption(currentIdx, optIdx)}
                        className={`flex items-center gap-3 rounded-xl border-2 px-4 py-3.5 text-left text-sm font-bold transition ${
                          isSelected
                            ? 'border-indigo-600 bg-indigo-50 text-indigo-950 shadow-sm'
                            : 'border-slate-200 bg-white text-slate-800 hover:border-indigo-300 hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-extrabold ${
                            isSelected ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {optLetter}
                        </span>
                        <span className="leading-snug">{opt}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Bottom Navigation */}
              <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  disabled={currentIdx === 0}
                  onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-extrabold text-slate-700 hover:bg-slate-50 disabled:opacity-40 sm:text-sm"
                >
                  <ChevronLeft className="h-4 w-4" /> Previous
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  {currentIdx === 9 && firstUnansweredIdx !== -1 && (
                    <button
                      type="button"
                      onClick={() => setCurrentIdx(firstUnansweredIdx)}
                      className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-extrabold text-amber-900 hover:bg-amber-100"
                    >
                      Jump to Q{firstUnansweredIdx + 1} ({10 - answeredCount} left)
                    </button>
                  )}

                  {currentIdx < 9 ? (
                    <button
                      type="button"
                      onClick={() => setCurrentIdx((i) => Math.min(9, i + 1))}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-700 px-5 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-indigo-800 sm:text-sm"
                    >
                      Next Question <ChevronRight className="h-4 w-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={submittingQuiz}
                      onClick={() => void handleSubmitQuiz()}
                      className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-6 py-2.5 text-xs font-extrabold text-white shadow-md hover:bg-emerald-700 disabled:opacity-60 sm:text-sm"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {submittingQuiz ? 'Submitting Score...' : 'Submit Quiz & Lock Rank 🏆'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : todayAttempt ? (
            /* ALREADY ATTEMPTED TODAY -> SHOW RESULT CARD + REVIEW */
            <div className="space-y-4">
              <div className="rounded-2xl border-2 border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-blue-50 p-5 shadow-sm sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-900">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {clock.phase === 'closed'
                        ? 'Final Official Result Declared'
                        : 'Today’s Attempt Submitted • Live Provisional Rank'}
                    </span>
                    <h4 className="mt-2 text-xl font-extrabold text-slate-900">Great Job, {student.name}! 🎉</h4>
                    <p className="mt-0.5 text-xs text-slate-600">
                      {clock.phase === 'closed'
                        ? `Your ${formatDateKeyReadable(clock.dateKey)} rank is officially finalized and saved in My Results.`
                        : 'Your score & stopwatch time are locked! Final official rank locks automatically at 11:00 PM IST.'}
                    </p>
                  </div>

                  {myTodayRanked && (
                    <div
                      className={`flex flex-col items-center rounded-2xl border-2 px-5 py-3 text-center ${
                        formatRankBadge(myTodayRanked.rank).bgClass
                      }`}
                    >
                      <span className="text-2xl">{formatRankBadge(myTodayRanked.rank).emoji}</span>
                      <span className={`text-sm font-extrabold ${formatRankBadge(myTodayRanked.rank).textClass}`}>
                        {formatRankBadge(myTodayRanked.rank).label}
                      </span>
                      <span className="text-[11px] font-bold text-slate-600">
                        of {todayRankedList.length} in {classScopeLabel}
                      </span>
                    </div>
                  )}
                </div>

                {/* Score & Time Metrics */}
                <div className="mt-4 grid grid-cols-3 gap-2.5">
                  <div className="rounded-xl border border-slate-200 bg-white p-3 text-center">
                    <div className="text-[11px] font-bold uppercase text-slate-500">Your Score</div>
                    <div className="mt-1 text-xl font-extrabold text-indigo-900">
                      {todayAttempt.score} <span className="text-sm text-slate-400">/ 10</span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-3 text-center">
                    <div className="text-[11px] font-bold uppercase text-slate-500">Stopwatch</div>
                    <div className="mt-1 text-xl font-extrabold text-amber-700">
                      ⏱️ {formatStopwatchSec(todayAttempt.timeTakenSec)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-3 text-center">
                    <div className="text-[11px] font-bold uppercase text-slate-500">Accuracy</div>
                    <div className="mt-1 text-xl font-extrabold text-emerald-700">
                      {Math.round((todayAttempt.score / 10) * 100)}%
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBoardDate(clock.dateKey);
                      setSubTab('leaderboard');
                      void loadArenaData();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-700 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-indigo-800 sm:text-sm"
                  >
                    <Trophy className="h-4 w-4" /> View Full Class Rank Board
                  </button>
                  {todayQuiz && (
                    <button
                      type="button"
                      onClick={() => setShowAnswerReview((v) => !v)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-white px-4 py-2.5 text-xs font-extrabold text-indigo-900 hover:bg-indigo-50 sm:text-sm"
                    >
                      <BookOpen className="h-4 w-4" />
                      {showAnswerReview ? 'Hide Answer Review' : 'Review All 10 Answers & Explanations'}
                    </button>
                  )}
                </div>
              </div>

              {/* EXPANDABLE ANSWER REVIEW */}
              {showAnswerReview && todayQuiz && (
                <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                  <h5 className="text-sm font-extrabold text-slate-900">
                    📖 Today’s 10 Questions — Correct Answers &amp; Explanations
                  </h5>
                  {todayQuiz.questions.map((q, idx) => {
                    const userChoice = todayAttempt.answers[idx];
                    const isRight = userChoice === q.answerIndex;
                    return (
                      <div
                        key={idx}
                        className={`rounded-xl border p-3.5 ${
                          isRight ? 'border-emerald-200 bg-emerald-50/50' : 'border-rose-200 bg-rose-50/50'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-sm font-bold text-slate-900">
                            <span className="mr-1.5 font-extrabold text-indigo-800">Q{idx + 1}.</span>
                            {q.q}
                          </div>
                          {isRight ? (
                            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                          ) : (
                            <XCircle className="h-5 w-5 shrink-0 text-rose-600" />
                          )}
                        </div>
                        <div className="mt-2 flex flex-wrap gap-2 text-xs font-bold">
                          <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-slate-700">
                            Your Answer: {userChoice >= 0 && q.options[userChoice] ? q.options[userChoice] : 'Skipped'}
                          </span>
                          <span className="rounded-md border border-emerald-200 bg-emerald-100 px-2.5 py-1 text-emerald-900">
                            Correct: {q.options[q.answerIndex]}
                          </span>
                        </div>
                        {q.explanation && (
                          <p className="mt-2 text-xs text-slate-700">
                            <strong>Explanation:</strong> {q.explanation}
                          </p>
                        )}
                        {!isRight && typeof window.__svisOpenDoubtSolverWithTopic === 'function' && (
                          <button
                            type="button"
                            onClick={() =>
                              window.__svisOpenDoubtSolverWithTopic?.(
                                `${syllabusProfile.classLabel} ${q.subject}: ${q.q} (Answer: ${q.options[q.answerIndex]})`,
                                'Hinglish'
                              )
                            }
                            className="mt-2 inline-flex items-center gap-1 rounded-lg bg-indigo-100 px-2.5 py-1 text-[11px] font-extrabold text-indigo-900 hover:bg-indigo-200"
                          >
                            <Lightbulb className="h-3.5 w-3.5" /> Understand on Whiteboard
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : clock.phase === 'live' ? (
            /* LIVE 7 PM – 11 PM START CARD */
            <div className="rounded-2xl border-2 border-emerald-300 bg-gradient-to-br from-white via-emerald-50/40 to-sky-50/50 p-5 shadow-md sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1 text-xs font-extrabold text-white">
                    <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
                    TODAY’S QUIZ IS LIVE NOW! (7:00 PM – 11:00 PM IST)
                  </span>
                  <h4 className="mt-2.5 text-xl font-extrabold text-slate-900">
                    Ready for Today’s 10 Questions, {student.name}? 🚀
                  </h4>
                  <p className="mt-1 text-xs text-slate-600 sm:text-sm">
                    All students of <strong>{classScopeLabel}</strong> get the exact same 10 {syllabusProfile.classLabel} NCERT/CBSE + GK questions today.
                  </p>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-xs font-extrabold text-indigo-900">📘 10 Class-Level MCQs</div>
                  <p className="mt-1 text-xs text-slate-600">Strictly matched to {syllabusProfile.classLabel} books &amp; GK.</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-xs font-extrabold text-amber-800">⏱️ Stopwatch Ranking</div>
                  <p className="mt-1 text-xs text-slate-600">Highest score wins; faster stopwatch time breaks ties!</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-xs font-extrabold text-emerald-800">🎯 1 Official Attempt</div>
                  <p className="mt-1 text-xs text-slate-600">Final class ranks lock automatically at 11:00 PM IST.</p>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={startingQuiz}
                  onClick={() => void handleStartTodayQuiz()}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-700 to-blue-600 px-6 py-3.5 text-sm font-extrabold text-white shadow-md hover:from-indigo-800 hover:to-blue-700 disabled:opacity-60"
                >
                  <Play className="h-4 w-4 fill-current" />
                  {startingQuiz ? 'Preparing Class Quiz...' : 'Start Today’s Quiz Now 🚀'}
                </button>
                <span className="text-xs font-bold text-slate-500">
                  Window closes in <strong>{formatCountdownHms(clock.secondsUntilClose)}</strong>
                </span>
              </div>
            </div>
          ) : (
            /* BEFORE 7 PM OR AFTER 11 PM COUNTDOWN CARD */
            <div className="space-y-4">
              <div className="rounded-2xl border border-blue-200 bg-white p-5 text-center shadow-sm sm:p-7">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-100 text-indigo-800">
                  {clock.phase === 'before' ? <Clock className="h-7 w-7" /> : <Lock className="h-7 w-7" />}
                </div>
                <h4 className="mt-3 text-lg font-extrabold text-slate-900 sm:text-xl">
                  {clock.phase === 'before'
                    ? 'Today’s Daily Quiz Opens at 7:00 PM IST! ⏰'
                    : 'Today’s Quiz Window (7–11 PM) Has Closed 🔒'}
                </h4>
                <p className="mx-auto mt-1.5 max-w-lg text-xs text-slate-600 sm:text-sm">
                  {clock.phase === 'before'
                    ? `Come back between 7:00 PM and 11:00 PM IST to play today’s 10 automatic ${syllabusProfile.classLabel} NCERT/CBSE & GK questions and compete strictly with your ${classScopeLabel} classmates!`
                    : `Today’s final official class ranks have been locked! Come back tomorrow at 7:00 PM IST for a brand-new set of 10 ${syllabusProfile.classLabel} questions.`}
                </p>

                <div className="mx-auto mt-4 inline-flex flex-col items-center rounded-2xl border-2 border-indigo-200 bg-indigo-50 px-6 py-3">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-700">
                    {clock.phase === 'before' ? 'Starts Today In' : 'Next Quiz Opens In'}
                  </span>
                  <span className="mt-1 font-mono text-2xl font-extrabold text-indigo-950">
                    {formatCountdownHms(clock.secondsUntilOpen)}
                  </span>
                </div>

                <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setSubTab('leaderboard')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-700 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-indigo-800"
                  >
                    <Trophy className="h-4 w-4" /> See Class Rank Board
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubTab('history')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-extrabold text-slate-800 hover:bg-slate-50"
                  >
                    <CalendarDays className="h-4 w-4" /> My Date-wise Results
                  </button>
                </div>
              </div>

              {/* Latest Final Class Top-3 Spotlight */}
              {latestFinalSpotlight && latestFinalSpotlight.top3.length > 0 && (
                <div className="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50 via-white to-orange-50/40 p-5 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h5 className="text-sm font-extrabold text-amber-950">
                      🏆 Latest Final Class Toppers ({formatDateKeyReadable(latestFinalSpotlight.dateKey)})
                    </h5>
                    <span className="text-xs font-bold text-amber-800">{classScopeLabel}</span>
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    {latestFinalSpotlight.top3.map((winner) => {
                      const badge = formatRankBadge(winner.rank);
                      return (
                        <div key={winner.id} className={`rounded-xl border p-3.5 ${badge.bgClass}`}>
                          <div className="flex items-center justify-between">
                            <span className="text-xl">{badge.emoji}</span>
                            <span className={`text-xs font-extrabold ${badge.textClass}`}>{badge.label}</span>
                          </div>
                          <div className="mt-2 truncate text-sm font-extrabold text-slate-900">{winner.studentName}</div>
                          <div className="mt-1 flex items-center justify-between text-xs font-bold text-slate-700">
                            <span>Score: {winner.score}/10</span>
                            <span>⏱️ {formatStopwatchSec(winner.timeTakenSec)}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          SUB-TAB 2: CLASS LEADERBOARD (STRICTLY OWN CLASS / SECTION)
          ===================================================================== */}
      {subTab === 'leaderboard' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
            <div>
              <h4 className="text-base font-extrabold text-slate-900 sm:text-lg">🏆 {classScopeLabel} — Rank Board</h4>
              <p className="text-xs text-slate-500">
                Ranked by highest score first, then fastest stopwatch time. Only your classmates appear here.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedBoardDate}
                onChange={(e) => setSelectedBoardDate(e.target.value)}
                className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-extrabold text-slate-800"
              >
                {availableDates.length === 0 ? (
                  <option value={clock.dateKey}>{formatDateKeyReadable(clock.dateKey)}</option>
                ) : (
                  availableDates.map((dk) => (
                    <option key={dk} value={dk}>
                      {formatDateKeyReadable(dk)}
                      {dk === clock.dateKey ? ' (Today)' : ''}
                    </option>
                  ))
                )}
              </select>
              <button
                type="button"
                disabled={loadingCloud}
                onClick={() => void loadArenaData()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-extrabold text-indigo-900 hover:bg-indigo-100 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingCloud ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </div>

          {/* Status Strip */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            {isBoardDateFinal ? (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-900">
                ✅ Final Official Result — {formatDateKeyReadable(selectedBoardDate)}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-100 px-3 py-1 text-xs font-extrabold text-amber-900">
                ⚡ Live Provisional Rank — Finalizes at 11:00 PM IST
              </span>
            )}
            <span className="text-xs font-bold text-slate-500">
              {activeBoardList.length} {activeBoardList.length === 1 ? 'Student' : 'Students'} Participated
            </span>
          </div>

          {activeBoardList.length === 0 ? (
            <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
              <Award className="mx-auto h-9 w-9 text-slate-400" />
              <p className="mt-2 text-sm font-extrabold text-slate-700">
                No quiz attempts recorded for {formatDateKeyReadable(selectedBoardDate)} yet.
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Be the first in {classScopeLabel} to complete today’s 7:00 PM – 11:00 PM quiz and grab 🥇 Rank #1!
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              {/* Top 3 Podium */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {activeBoardList.slice(0, 3).map((item) => {
                  const badge = formatRankBadge(item.rank);
                  const isMe = item.studentId === student.id || item.studentId === safeStudentId;
                  return (
                    <div
                      key={item.id}
                      className={`rounded-2xl border-2 p-4 ${badge.bgClass} ${isMe ? 'ring-2 ring-indigo-600' : ''}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-2xl">{badge.emoji}</span>
                        <span className={`rounded-md bg-white/80 px-2 py-0.5 text-xs font-extrabold ${badge.textClass}`}>
                          {badge.label}
                        </span>
                      </div>
                      <div className="mt-2 flex items-center gap-1.5">
                        <span className="truncate text-sm font-extrabold text-slate-900">{item.studentName}</span>
                        {isMe && (
                          <span className="shrink-0 rounded bg-indigo-700 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                            YOU
                          </span>
                        )}
                      </div>
                      <div className="mt-2 flex items-center justify-between text-xs font-extrabold text-slate-800">
                        <span>🎯 {item.score} / 10</span>
                        <span>⏱️ {formatStopwatchSec(item.timeTakenSec)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Complete Ranked Table */}
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead className="bg-slate-100 text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
                    <tr>
                      <th className="px-3 py-2.5">Rank</th>
                      <th className="px-3 py-2.5">Student Name</th>
                      <th className="px-3 py-2.5 text-center">Score</th>
                      <th className="px-3 py-2.5 text-center">Time</th>
                      <th className="hidden px-3 py-2.5 text-right sm:table-cell">Submitted</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeBoardList.map((item) => {
                      const badge = formatRankBadge(item.rank);
                      const isMe = item.studentId === student.id || item.studentId === safeStudentId;
                      return (
                        <tr
                          key={item.id}
                          className={isMe ? 'bg-indigo-50/90 font-extrabold' : 'bg-white hover:bg-slate-50'}
                        >
                          <td className="whitespace-nowrap px-3 py-2.5">
                            <span className="inline-flex items-center gap-1 font-extrabold text-slate-900">
                              <span>{badge.emoji}</span>
                              <span>#{item.rank}</span>
                            </span>
                          </td>
                          <td className="px-3 py-2.5 font-bold text-slate-900">
                            <div className="flex items-center gap-1.5">
                              <span>{item.studentName}</span>
                              {isMe && (
                                <span className="rounded bg-indigo-700 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                                  YOU
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-center font-extrabold text-indigo-900">{item.score}/10</td>
                          <td className="px-3 py-2.5 text-center font-mono font-bold text-amber-800">
                            {formatStopwatchSec(item.timeTakenSec)}
                          </td>
                          <td className="hidden px-3 py-2.5 text-right text-xs text-slate-500 sm:table-cell">
                            {formatSubmittedClockIst(item.submittedAt)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          SUB-TAB 3: MY DATE-WISE RESULT HISTORY (EVERY DATE'S RANK LOG)
          ===================================================================== */}
      {subTab === 'history' && (
        <div className="space-y-4">
          {/* Personal Stats Strip */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-indigo-200 bg-white p-3.5 text-center shadow-sm">
              <div className="text-[11px] font-bold uppercase text-slate-500">Quizzes Played</div>
              <div className="mt-1 text-xl font-extrabold text-indigo-900">{myStats.played}</div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-white p-3.5 text-center shadow-sm">
              <div className="text-[11px] font-bold uppercase text-slate-500">Best Rank</div>
              <div className="mt-1 text-xl font-extrabold text-amber-700">
                {myStats.bestRank ? `${formatRankBadge(myStats.bestRank).emoji} #${myStats.bestRank}` : '—'}
              </div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-white p-3.5 text-center shadow-sm">
              <div className="text-[11px] font-bold uppercase text-slate-500">Avg Score</div>
              <div className="mt-1 text-xl font-extrabold text-emerald-700">{myStats.avgScore} / 10</div>
            </div>
            <div className="rounded-xl border border-sky-200 bg-white p-3.5 text-center shadow-sm">
              <div className="text-[11px] font-bold uppercase text-slate-500">Fastest Time</div>
              <div className="mt-1 text-xl font-extrabold text-sky-800">
                {myStats.fastestSec ? formatStopwatchSec(myStats.fastestSec) : '—'}
              </div>
            </div>
          </div>

          {/* Date-wise Result Log */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h4 className="text-base font-extrabold text-slate-900">📅 My Date-wise Daily Quiz Result Record</h4>
                <p className="text-xs text-slate-500">
                  Every day you play is automatically added here with your Date, Class Rank, Score, and Stopwatch Time.
                </p>
              </div>
              <button
                type="button"
                disabled={loadingCloud}
                onClick={() => void loadArenaData()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-extrabold text-indigo-900 hover:bg-indigo-100"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingCloud ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>

            {myHistoryRows.length === 0 ? (
              <div className="mt-5 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
                <CalendarDays className="mx-auto h-9 w-9 text-slate-400" />
                <p className="mt-2 text-sm font-extrabold text-slate-700">No quiz results recorded yet!</p>
                <p className="mt-1 text-xs text-slate-500">
                  Play today’s 7:00 PM – 11:00 PM quiz and your Date-wise Rank History will start building automatically every day.
                </p>
              </div>
            ) : (
              <div className="mt-4 space-y-2.5">
                {myHistoryRows.map((row) => {
                  const badge = formatRankBadge(row.rank);
                  return (
                    <div
                      key={row.dateKey}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 transition hover:border-indigo-200 hover:bg-indigo-50/30"
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border text-xl ${badge.bgClass}`}
                        >
                          {badge.emoji}
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-extrabold text-slate-900">
                              {formatDateKeyReadable(row.dateKey)}
                            </span>
                            <span
                              className={`rounded-md border px-2 py-0.5 text-xs font-extrabold ${badge.bgClass} ${badge.textClass}`}
                            >
                              {badge.label}
                            </span>
                            <span
                              className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold ${
                                row.isFinal ? 'bg-emerald-100 text-emerald-900' : 'bg-amber-100 text-amber-900'
                              }`}
                            >
                              {row.isFinal ? 'Final Result' : 'Live Rank'}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs font-bold text-slate-600">
                            <span>
                              Score: <strong className="text-indigo-900">{row.score}/{row.total}</strong>
                            </span>
                            <span>⏱️ {formatStopwatchSec(row.timeTakenSec)}</span>
                            <span>Classmates: {row.totalParticipants}</span>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setSelectedBoardDate(row.dateKey);
                          setSubTab('leaderboard');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-extrabold text-indigo-800 hover:bg-indigo-50"
                      >
                        Class Board <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

class DailyQuizErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(err: unknown) {
    console.error('DailyQuizArena ErrorBoundary caught:', err);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="svis-edu-module rounded-2xl border border-amber-200 bg-white p-6 text-center shadow-sm">
          <p className="text-sm font-extrabold text-slate-800">Daily Quiz Arena reload ho raha hai...</p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false })}
            className="mt-3 rounded-xl bg-indigo-700 px-4 py-2 text-xs font-extrabold text-white hover:bg-indigo-800"
          >
            🔄 Reload Quiz Arena
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export const DailyQuizArena: React.FC<DailyQuizArenaProps> = ({ isActive }) => (
  <DailyQuizErrorBoundary>
    <DailyQuizArenaInner isActive={isActive} />
  </DailyQuizErrorBoundary>
);
