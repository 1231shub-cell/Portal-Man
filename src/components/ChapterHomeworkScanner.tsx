import React, { useState, useRef, useEffect } from 'react';
import {
  Camera,
  ImagePlus,
  Sparkles,
  Trash2,
  CheckCircle2,
  KeyRound,
  FileText,
  Send,
  Copy,
  Check,
  Loader2,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  X,
} from 'lucide-react';

type ScannerLanguage = 'Both' | 'English' | 'Hindi';

interface UploadedPage {
  id: string;
  name: string;
  previewUrl: string;
  mimeType: string;
  base64: string;
}

interface ScannedMcq {
  id: string;
  included: boolean;
  question: string;
  options: string[];
  correctOptionIndex: number;
  explanation: string;
}

interface ScannedFillBlank {
  id: string;
  included: boolean;
  statement: string;
  answer: string;
}

interface ScannedShortQ {
  id: string;
  included: boolean;
  question: string;
  modelAnswer: string;
}

interface ScannedLongQ {
  id: string;
  included: boolean;
  question: string;
  keyPoints: string;
}

interface ScannedHomeworkDraft {
  chapterTitle: string;
  chapterSummary: string;
  language: ScannerLanguage;
  pagesScanned: number;
  mcqs: ScannedMcq[];
  fillInTheBlanks: ScannedFillBlank[];
  shortQuestions: ScannedShortQ[];
  longQuestions: ScannedLongQ[];
}

interface TeacherHwContext {
  hwClass: string;
  section: string;
  subject: string;
  assignedDate: string;
  dueDate: string;
}

declare global {
  interface Window {
    __svisGetTeacherHwContext?: () => TeacherHwContext;
    __svisFillTeacherHomework?: (title: string, textInstructions: string, autoSubmit?: boolean) => boolean;
  }
}

const MAX_PAGES = 6;
const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

/**
 * Compresses mobile camera photos (often 5-12 MB) down to crisp ~1400px JPEG (~130-180 KB)
 * so printed Hindi & English textbook pages stay sharp while uploading fast on mobile data.
 */
function compressBookPhoto(file: File): Promise<UploadedPage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error(`Invalid image: ${file.name}`));
      img.onload = () => {
        try {
          const maxDim = 1400;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            const rawBase64 = dataUrl.replace(/^data:[^;]+;base64,/, '');
            resolve({
              id: `pg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              name: file.name || 'Page.jpg',
              previewUrl: dataUrl,
              mimeType: file.type || 'image/jpeg',
              base64: rawBase64,
            });
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          const compressedUrl = canvas.toDataURL('image/jpeg', 0.78);
          const base64 = compressedUrl.replace(/^data:[^;]+;base64,/, '');
          resolve({
            id: `pg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            name: file.name || 'Book_Page.jpg',
            previewUrl: compressedUrl,
            mimeType: 'image/jpeg',
            base64,
          });
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Failed to process photo'));
        }
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function formatHomeworkText(draft: ScannedHomeworkDraft, includeAnswerKey: boolean): string {
  const blocks: string[] = [];
  const isHindiOnly = draft.language === 'Hindi';
  const isBoth = draft.language === 'Both';

  const activeMcqs = draft.mcqs.filter((q) => q.included && q.question.trim());
  const activeBlanks = draft.fillInTheBlanks.filter((q) => q.included && q.statement.trim());
  const activeShort = draft.shortQuestions.filter((q) => q.included && q.question.trim());
  const activeLong = draft.longQuestions.filter((q) => q.included && q.question.trim());

  if (activeMcqs.length > 0) {
    const heading = isHindiOnly
      ? '📌 खंड A: बहुविकल्पीय प्रश्न (MCQs — सही विकल्प चुनें)'
      : isBoth
        ? '📌 Section A: Multiple Choice Questions / बहुविकल्पीय प्रश्न (MCQs)'
        : '📌 Section A: Multiple Choice Questions (MCQs)';
    const lines = activeMcqs.map((m, idx) => {
      const opts = m.options
        .slice(0, 4)
        .map((opt, oIdx) => `   (${OPTION_LETTERS[oIdx] || oIdx + 1}) ${opt}`)
        .join('\n');
      return `Q${idx + 1}. ${m.question.trim()}\n${opts}`;
    });
    blocks.push(`${heading}\n${lines.join('\n\n')}`);
  }

  if (activeBlanks.length > 0) {
    const heading = isHindiOnly
      ? '📌 खंड B: रिक्त स्थान भरें (Fill in the Blanks)'
      : isBoth
        ? '📌 Section B: Fill in the Blanks / रिक्त स्थान भरें'
        : '📌 Section B: Fill in the Blanks';
    const lines = activeBlanks.map((b, idx) => `${idx + 1}. ${b.statement.trim()}`);
    blocks.push(`${heading}\n${lines.join('\n')}`);
  }

  if (activeShort.length > 0) {
    const heading = isHindiOnly
      ? '📌 खंड C: लघु उत्तरीय प्रश्न (कॉपी में लिखें)'
      : isBoth
        ? '📌 Section C: Short Answer Questions / लघु उत्तरीय प्रश्न (Write in Notebook)'
        : '📌 Section C: Short Answer Questions (Write in Notebook)';
    const lines = activeShort.map((s, idx) => `Q${idx + 1}. ${s.question.trim()}`);
    blocks.push(`${heading}\n${lines.join('\n')}`);
  }

  if (activeLong.length > 0) {
    const heading = isHindiOnly
      ? '📌 खंड D: दीर्घ उत्तरीय प्रश्न (विस्तार से लिखें)'
      : isBoth
        ? '📌 Section D: Long Answer Questions / दीर्घ उत्तरीय प्रश्न'
        : '📌 Section D: Long Answer / Think & Write Questions';
    const lines = activeLong.map((l, idx) => `Q${idx + 1}. ${l.question.trim()}`);
    blocks.push(`${heading}\n${lines.join('\n')}`);
  }

  if (includeAnswerKey) {
    blocks.push(formatAnswerKeyText(draft));
  }

  return blocks.join('\n\n────────────────────────\n\n');
}

function formatAnswerKeyText(draft: ScannedHomeworkDraft): string {
  const lines: string[] = ['🔑 ANSWER KEY / उत्तर कुंजी'];

  const activeMcqs = draft.mcqs.filter((q) => q.included && q.question.trim());
  if (activeMcqs.length > 0) {
    lines.push('\n[MCQs]');
    activeMcqs.forEach((m, idx) => {
      const letter = OPTION_LETTERS[m.correctOptionIndex] || 'A';
      const optText = m.options[m.correctOptionIndex] || '';
      lines.push(`Q${idx + 1}: (${letter}) ${optText}${m.explanation ? ` — ${m.explanation}` : ''}`);
    });
  }

  const activeBlanks = draft.fillInTheBlanks.filter((q) => q.included && q.statement.trim());
  if (activeBlanks.length > 0) {
    lines.push('\n[Fill in the Blanks]');
    activeBlanks.forEach((b, idx) => {
      lines.push(`${idx + 1}: ${b.answer}`);
    });
  }

  const activeShort = draft.shortQuestions.filter((q) => q.included && q.question.trim());
  if (activeShort.length > 0) {
    lines.push('\n[Short Answers]');
    activeShort.forEach((s, idx) => {
      lines.push(`Q${idx + 1}: ${s.modelAnswer}`);
    });
  }

  const activeLong = draft.longQuestions.filter((q) => q.included && q.question.trim());
  if (activeLong.length > 0) {
    lines.push('\n[Long Answer Key Points]');
    activeLong.forEach((l, idx) => {
      lines.push(`Q${idx + 1}: ${l.keyPoints}`);
    });
  }

  return lines.join('\n');
}

export const ChapterHomeworkScanner: React.FC = () => {
  const [expanded, setExpanded] = useState(true);
  const [pages, setPages] = useState<UploadedPage[]>([]);
  const [language, setLanguage] = useState<ScannerLanguage>('Both');
  const [includeMcqs, setIncludeMcqs] = useState(true);
  const [includeFillBlanks, setIncludeFillBlanks] = useState(true);
  const [includeShortAnswers, setIncludeShortAnswers] = useState(true);
  const [includeLongAnswers, setIncludeLongAnswers] = useState(true);
  const [customInstruction, setCustomInstruction] = useState('');

  const [processingPhotos, setProcessingPhotos] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [draft, setDraft] = useState<ScannedHomeworkDraft | null>(null);
  const [previewTab, setPreviewTab] = useState<'student' | 'answer-key'>('student');
  const [includeKeyInHomework, setIncludeKeyInHomework] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg('');
    setStatusMsg('');

    const remainingSlots = MAX_PAGES - pages.length;
    if (remainingSlots <= 0) {
      setErrorMsg(`Maximum ${MAX_PAGES} book pages can be scanned together. Remove a photo to add another.`);
      return;
    }

    const files = Array.from(fileList).slice(0, remainingSlots);
    setProcessingPhotos(true);
    try {
      const processed: UploadedPage[] = [];
      for (const f of files) {
        if (!f.type.startsWith('image/')) continue;
        const page = await compressBookPhoto(f);
        processed.push(page);
      }
      if (processed.length > 0) {
        setPages((prev) => [...prev, ...processed].slice(0, MAX_PAGES));
      }
      if (fileList.length > remainingSlots) {
        setErrorMsg(`Added first ${remainingSlots} page(s). Maximum ${MAX_PAGES} pages per scan.`);
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not read selected photo(s).');
    } finally {
      setProcessingPhotos(false);
      if (cameraInputRef.current) cameraInputRef.current.value = '';
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  const handleRemovePage = (id: string) => {
    setPages((prev) => prev.filter((p) => p.id !== id));
  };

  const handleScanChapter = async () => {
    setErrorMsg('');
    setStatusMsg('');

    if (pages.length === 0) {
      setErrorMsg('Pehle chapter ke 1 se 6 page ki photo camera ya gallery se upload karein.');
      return;
    }
    if (!includeMcqs && !includeFillBlanks && !includeShortAnswers && !includeLongAnswers) {
      setErrorMsg('Please select at least 1 question type (MCQs, Blanks, Short, or Long).');
      return;
    }

    const ctx = window.__svisGetTeacherHwContext?.() || {
      hwClass: 'Class 5',
      section: 'Section A',
      subject: 'General',
      assignedDate: '',
      dueDate: '',
    };

    setScanning(true);
    try {
      let data: { homework?: Record<string, unknown>; pagesScanned?: number; error?: string; retryable?: boolean } | null = null;
      let lastErrMsg = '';

      for (let attempt = 1; attempt <= 2; attempt++) {
        if (attempt === 2) {
          setStatusMsg('AI server par thoda load hai — auto-retry ho raha hai, bas 2 second rukiye…');
          await new Promise((r) => setTimeout(r, 1500));
        }
        try {
          const res = await fetch('/api/gemini/scan-chapter-homework', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              images: pages.map((p) => ({ mimeType: p.mimeType, data: p.base64 })),
              language,
              className: ctx.hwClass || 'School Student',
              subject: ctx.subject || 'General',
              includeMcqs,
              includeFillBlanks,
              includeShortAnswers,
              includeLongAnswers,
              customInstruction: customInstruction.trim(),
            }),
          });
          const rawBody = await res.text();
          let parsed: { homework?: Record<string, unknown>; pagesScanned?: number; error?: string; retryable?: boolean } | null = null;
          try {
            parsed = rawBody
              ? (JSON.parse(rawBody) as {
                  homework?: Record<string, unknown>;
                  pagesScanned?: number;
                  error?: string;
                  retryable?: boolean;
                })
              : null;
          } catch {
            parsed = null;
          }

          if (res.ok && parsed?.homework) {
            data = parsed;
            break;
          }

          const isTransientStatus =
            res.status === 503 || res.status === 429 || res.status === 502 || res.status === 504 || res.status === 500;
          const errMsg =
            res.status === 404 || !parsed
              ? `Chapter Scanner server se connect nahi ho pa raha (HTTP ${res.status}). Kripya thodi der baad try karein.`
              : parsed?.error || 'Could not extract homework questions. Please retry with clearer photos.';
          lastErrMsg = errMsg;

          if (attempt >= 2 || (!isTransientStatus && parsed?.retryable !== true)) {
            throw new Error(errMsg);
          }
        } catch (attemptErr: unknown) {
          const msg = attemptErr instanceof Error ? attemptErr.message : String(attemptErr);
          lastErrMsg = msg;
          const lower = msg.toLowerCase();
          const retryableNet =
            lower.includes('fetch') || lower.includes('network') || lower.includes('503') || lower.includes('429');
          if (attempt >= 2 || !retryableNet) {
            throw attemptErr;
          }
        }
      }

      if (!data?.homework) {
        throw new Error(lastErrMsg || 'Could not extract homework questions. Please retry with clearer photos.');
      }

      setStatusMsg('');
      const hw = data.homework;
      const builtDraft: ScannedHomeworkDraft = {
        chapterTitle: String(hw.chapterTitle || `${ctx.subject} Chapter Homework`).trim(),
        chapterSummary: String(hw.chapterSummary || '').trim(),
        language,
        pagesScanned: data.pagesScanned || pages.length,
        mcqs: Array.isArray(hw.mcqs)
          ? hw.mcqs.map((m: Record<string, unknown>, idx: number) => ({
              id: `mcq_${idx}_${Date.now()}`,
              included: true,
              question: String(m.question || '').trim(),
              options: Array.isArray(m.options) ? m.options.map((o) => String(o || '').trim()) : [],
              correctOptionIndex: typeof m.correctOptionIndex === 'number' ? m.correctOptionIndex : 0,
              explanation: String(m.explanation || '').trim(),
            }))
          : [],
        fillInTheBlanks: Array.isArray(hw.fillInTheBlanks)
          ? hw.fillInTheBlanks.map((b: Record<string, unknown>, idx: number) => ({
              id: `fib_${idx}_${Date.now()}`,
              included: true,
              statement: String(b.statement || '').trim(),
              answer: String(b.answer || '').trim(),
            }))
          : [],
        shortQuestions: Array.isArray(hw.shortQuestions)
          ? hw.shortQuestions.map((s: Record<string, unknown>, idx: number) => ({
              id: `sq_${idx}_${Date.now()}`,
              included: true,
              question: String(s.question || '').trim(),
              modelAnswer: String(s.modelAnswer || '').trim(),
            }))
          : [],
        longQuestions: Array.isArray(hw.longQuestions)
          ? hw.longQuestions.map((l: Record<string, unknown>, idx: number) => ({
              id: `lq_${idx}_${Date.now()}`,
              included: true,
              question: String(l.question || '').trim(),
              keyPoints: String(l.keyPoints || '').trim(),
            }))
          : [],
      };

      setDraft(builtDraft);
      setPreviewTab('student');
    } catch (err: unknown) {
      const raw = err instanceof Error ? err.message : 'Something went wrong while scanning chapter pages.';
      const lower = raw.toLowerCase();
      if (lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand') || raw.startsWith('{')) {
        setErrorMsg('AI server par abhi thoda zyada load hai. 5 second baad dobara "Generate Questions" dabayein.');
      } else if (lower.includes('429') || lower.includes('resource_exhausted')) {
        setErrorMsg('AI limit abhi busy hai. Kripya 10 second ruk kar dobara try karein.');
      } else {
        setErrorMsg(raw);
      }
    } finally {
      setScanning(false);
    }
  };

  const totalSelectedQuestions = draft
    ? draft.mcqs.filter((q) => q.included).length +
      draft.fillInTheBlanks.filter((q) => q.included).length +
      draft.shortQuestions.filter((q) => q.included).length +
      draft.longQuestions.filter((q) => q.included).length
    : 0;

  const handleApplyToHomeworkForm = (autoSubmit: boolean) => {
    if (!draft) return;
    if (totalSelectedQuestions === 0) {
      setErrorMsg('Please keep at least 1 question selected before sending homework.');
      return;
    }
    const formatted = formatHomeworkText(draft, includeKeyInHomework);
    const ok = window.__svisFillTeacherHomework?.(draft.chapterTitle.trim(), formatted, autoSubmit);
    if (ok) {
      setStatusMsg(
        autoSubmit
          ? '🚀 Homework selected class ko bhej diya gaya hai!'
          : '✅ Niche Homework Form mein saare questions bhar diye gaye hain — aap review karke Post kar sakte hain!'
      );
      if (autoSubmit) {
        setTimeout(() => setStatusMsg(''), 4500);
      }
    } else {
      setErrorMsg('Could not access Teacher Homework form. Please make sure you are logged into Teacher Portal.');
    }
  };

  const handleCopyAnswerKey = async () => {
    if (!draft) return;
    const text = formatAnswerKeyText(draft);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 2000);
    } catch {
      // Fallback ignored on restricted webviews
    }
  };

  const [liveContext, setLiveContext] = useState<TeacherHwContext | undefined>(() =>
    typeof window !== 'undefined' ? window.__svisGetTeacherHwContext?.() : undefined
  );

  useEffect(() => {
    const syncCtx = () => {
      const next = window.__svisGetTeacherHwContext?.();
      if (!next) return;
      setLiveContext((prev) => {
        if (
          prev &&
          prev.hwClass === next.hwClass &&
          prev.section === next.section &&
          prev.subject === next.subject
        ) {
          return prev;
        }
        return next;
      });
    };
    syncCtx();
    const ids = ['hwClassSelect', 'hwSectionSelect', 'hwSubjectSelect'];
    const els = ids.map((id) => document.getElementById(id)).filter(Boolean) as HTMLElement[];
    els.forEach((el) => el.addEventListener('change', syncCtx));
    const timer = setInterval(syncCtx, 1500);
    return () => {
      els.forEach((el) => el.removeEventListener('change', syncCtx));
      clearInterval(timer);
    };
  }, []);

  return (
    <div className="svis-edu-module w-full text-slate-900">
      <div className="rounded-3xl border border-indigo-200/90 bg-white shadow-md overflow-hidden">
        {/* Top Institutional Banner Header */}
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="w-full flex items-center justify-between gap-4 px-6 py-5 sm:px-7 sm:py-6 bg-gradient-to-r from-[#1e1b4b] via-[#2b3087] to-[#2563eb] text-white text-left transition-opacity hover:opacity-98"
        >
          <div className="flex items-start sm:items-center gap-4 min-w-0">
            <div className="w-12 h-12 sm:w-13 sm:h-13 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0 shadow-xs">
              <Sparkles className="w-6 h-6 text-amber-300" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="text-xs font-semibold text-sky-200 tracking-wide">
                Teacher AI Assistant · Hindi, English &amp; Both · 1–6 Book Pages
              </div>
              <h4 className="text-base sm:text-xl font-extrabold tracking-tight text-white leading-snug">
                AI Chapter Photo Scanner (ऑटो होमवर्क मेकर)
              </h4>
              <p className="text-xs sm:text-sm text-blue-100/95 leading-relaxed">
                किताब के 1–6 पेज की फोटो डालें — AI खुद मुख्य MCQs, Blanks और लिखने वाले सवाल निकालकर होमवर्क बना देगा!
              </p>
            </div>
          </div>
          <div className="shrink-0 w-10 h-10 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center">
            {expanded ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
          </div>
        </button>

        {expanded && (
          <div className="p-5 sm:p-7 space-y-6 bg-slate-50/75">
            {/* Step 1: Upload Book Pages */}
            <div className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-xs space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h5 className="text-base font-extrabold text-slate-900">
                      01. Chapter Pages Upload Karein
                    </h5>
                    <span className="text-xs font-bold text-blue-700 tabular-nums">
                      · {pages.length} of {MAX_PAGES} pages added
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
                    Camera se photo khinche ya gallery se ek saath 1 se 6 textbook pages chunein.
                  </p>
                </div>
                {pages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setPages([]);
                      setDraft(null);
                      setErrorMsg('');
                      setStatusMsg('');
                    }}
                    className="text-xs sm:text-sm font-bold text-rose-600 hover:text-rose-700 px-3.5 py-2 min-h-[38px] rounded-xl bg-rose-50 border border-rose-200/80 transition-colors whitespace-nowrap"
                  >
                    Clear All
                  </button>
                )}
              </div>

              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => void handleFilesSelected(e.target.files)}
              />
              <input
                ref={galleryInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => void handleFilesSelected(e.target.files)}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <button
                  type="button"
                  disabled={processingPhotos || scanning || pages.length >= MAX_PAGES}
                  onClick={() => cameraInputRef.current?.click()}
                  className="flex items-center gap-4 p-4 sm:p-5 min-h-[76px] rounded-2xl bg-gradient-to-r from-[#1e1b4b] to-[#2563eb] hover:opacity-95 disabled:opacity-50 text-white text-left shadow-sm transition-all"
                >
                  <div className="w-11 h-11 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
                    <Camera className="w-5 h-5 text-white" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm sm:text-base font-extrabold leading-snug">
                      Camera se Photo Khinche
                    </div>
                    <div className="text-xs text-blue-100 mt-0.5">
                      Seedha book page scan karein
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={processingPhotos || scanning || pages.length >= MAX_PAGES}
                  onClick={() => galleryInputRef.current?.click()}
                  className="flex items-center gap-4 p-4 sm:p-5 min-h-[76px] rounded-2xl border-2 border-dashed border-indigo-300 bg-indigo-50/60 hover:bg-indigo-100/70 disabled:opacity-50 text-indigo-950 text-left transition-all"
                >
                  <div className="w-11 h-11 rounded-xl bg-white border border-indigo-200 flex items-center justify-center shrink-0 shadow-xs">
                    <ImagePlus className="w-5 h-5 text-indigo-700" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm sm:text-base font-extrabold leading-snug">
                      Gallery se 1–6 Pages Chunein
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      Multiple book photos ek saath select karein
                    </div>
                  </div>
                </button>
              </div>

              {processingPhotos && (
                <div className="flex items-center gap-2.5 px-4 py-3 rounded-xl bg-blue-50 border border-blue-200 text-xs sm:text-sm font-bold text-blue-800">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>Photos optimize ho rahi hain…</span>
                </div>
              )}

              {/* Uploaded Page Thumbnails */}
              {pages.length > 0 && (
                <div className="pt-2 space-y-2.5">
                  <div className="text-xs font-bold text-slate-500">
                    Uploaded Pages Preview
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-3.5">
                    {pages.map((p, idx) => (
                      <div
                        key={p.id}
                        className="relative group rounded-2xl overflow-hidden border-2 border-indigo-200 bg-slate-100 aspect-[3/4] shadow-xs"
                      >
                        <img
                          src={p.previewUrl}
                          alt={`Chapter Page ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute bottom-1.5 left-1.5 bg-slate-900/85 text-white text-[11px] font-bold px-2 py-0.5 rounded-lg">
                          Page {idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemovePage(p.id)}
                          aria-label={`Remove Page ${idx + 1}`}
                          className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center shadow-md transition-colors"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Step 2: Language & Question Type Controls */}
            <div className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 shadow-xs space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <h5 className="text-base font-extrabold text-slate-900">
                    02. Language &amp; Question Format Chunein
                  </h5>
                  <p className="text-xs sm:text-sm text-slate-500">
                    Homework kis bhasha aur kin question types mein banana hai select karein.
                  </p>
                </div>
                {liveContext?.hwClass && (
                  <div className="text-xs sm:text-sm font-bold text-slate-600">
                    Target: <span className="text-slate-900">{liveContext.hwClass} ({liveContext.section})</span> ·{' '}
                    <span className="text-blue-700">{liveContext.subject}</span>
                  </div>
                )}
              </div>

              {/* Language Switcher: Both / English / Hindi */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-600">Output Language</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {(
                    [
                      { id: 'Both', label: '🌐 Eng + हिंदी', sub: 'Dono language saath mein' },
                      { id: 'English', label: '🇬🇧 English', sub: 'Only English medium' },
                      { id: 'Hindi', label: '🇮🇳 हिंदी', sub: 'केवल शुद्ध हिंदी में' },
                    ] as const
                  ).map((item) => {
                    const active = language === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setLanguage(item.id)}
                        className={`px-4 py-3.5 min-h-[64px] rounded-2xl border-2 text-left transition-all flex items-center justify-between gap-2 ${
                          active
                            ? 'border-[#1e1b4b] bg-[#1e1b4b] text-white shadow-sm'
                            : 'border-slate-200 bg-slate-50/70 text-slate-800 hover:bg-slate-100'
                        }`}
                      >
                        <div>
                          <div className="text-sm font-extrabold leading-snug">{item.label}</div>
                          <div className={`text-xs mt-0.5 ${active ? 'text-blue-200' : 'text-slate-500'}`}>
                            {item.sub}
                          </div>
                        </div>
                        {active && <Check className="w-5 h-5 text-amber-300 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Question Types */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-600">Include Question Types</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    { label: 'MCQs (5–6)', checked: includeMcqs, toggle: () => setIncludeMcqs((v) => !v) },
                    { label: 'Fill in Blanks', checked: includeFillBlanks, toggle: () => setIncludeFillBlanks((v) => !v) },
                    { label: 'Short Q&A', checked: includeShortAnswers, toggle: () => setIncludeShortAnswers((v) => !v) },
                    { label: 'Long Questions', checked: includeLongAnswers, toggle: () => setIncludeLongAnswers((v) => !v) },
                  ].map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={opt.toggle}
                      className={`px-4 py-3.5 min-h-[50px] rounded-2xl border-2 text-xs sm:text-sm font-bold transition-all text-left flex items-center justify-between gap-2 ${
                        opt.checked
                          ? 'border-emerald-400 bg-emerald-50/80 text-emerald-950'
                          : 'border-slate-200 bg-white text-slate-400 line-through'
                      }`}
                    >
                      <span className="truncate">{opt.label}</span>
                      <span
                        className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${
                          opt.checked ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-300'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Optional Teacher Note + Generate Button */}
              <div className="pt-4 border-t border-slate-100 flex flex-col md:flex-row gap-3.5">
                <input
                  type="text"
                  value={customInstruction}
                  onChange={(e) => setCustomInstruction(e.target.value)}
                  placeholder="Optional teacher note (e.g. Important definitions + diagram question zaroor rakhna)"
                  className="flex-1 rounded-2xl border-2 border-slate-200 bg-slate-50/80 px-4 py-3.5 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:bg-white transition-colors"
                />
                <button
                  type="button"
                  disabled={scanning || pages.length === 0}
                  onClick={() => void handleScanChapter()}
                  className="flex items-center justify-center gap-2.5 px-7 py-3.5 min-h-[54px] rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 disabled:opacity-50 text-white text-sm sm:text-base font-extrabold shadow-md transition-all whitespace-nowrap shrink-0"
                >
                  {scanning ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                      <span>AI Pages Padh Raha Hai…</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-5 h-5 shrink-0" />
                      <span>Scan &amp; Create Homework</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Error or Success Banner */}
            {errorMsg && (
              <div className="flex items-start gap-3 p-4 sm:p-5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-sm font-semibold">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-rose-600" />
                <span>{errorMsg}</span>
              </div>
            )}
            {statusMsg && (
              <div className="flex items-start gap-3 p-4 sm:p-5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm font-bold">
                <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-600" />
                <span>{statusMsg}</span>
              </div>
            )}

            {/* Step 3: Generated Homework Preview, Edit & Teacher Answer Key */}
            {draft && (
              <div className="bg-white rounded-2xl border-2 border-emerald-200 shadow-sm overflow-hidden">
                {/* Chapter Header */}
                <div className="p-5 sm:p-6 bg-gradient-to-r from-emerald-50/90 to-teal-50/80 border-b border-emerald-100 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h5 className="text-base font-extrabold text-emerald-950">
                        03. Review, Edit &amp; Send Homework
                      </h5>
                      <p className="text-xs sm:text-sm font-medium text-emerald-800 mt-0.5 tabular-nums">
                        {totalSelectedQuestions} questions selected · {draft.pagesScanned} pages scanned
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 bg-white p-1.5 rounded-2xl border border-emerald-200 shadow-xs">
                      <button
                        type="button"
                        onClick={() => setPreviewTab('student')}
                        className={`px-4 py-2 min-h-[40px] rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-2 transition-colors whitespace-nowrap ${
                          previewTab === 'student'
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <FileText className="w-4 h-4 shrink-0" />
                        <span>Homework Questions</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewTab('answer-key')}
                        className={`px-4 py-2 min-h-[40px] rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-2 transition-colors whitespace-nowrap ${
                          previewTab === 'answer-key'
                            ? 'bg-amber-600 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <KeyRound className="w-4 h-4 shrink-0" />
                        <span>Teacher Answer Key</span>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-slate-700">
                      Homework Title (Editable)
                    </label>
                    <input
                      type="text"
                      value={draft.chapterTitle}
                      onChange={(e) => setDraft({ ...draft, chapterTitle: e.target.value })}
                      className="w-full rounded-xl border border-emerald-300 bg-white px-4 py-3 text-sm sm:text-base font-bold text-slate-900 focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                  {draft.chapterSummary && (
                    <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                      <strong className="text-slate-900">Chapter Overview:</strong> {draft.chapterSummary}
                    </p>
                  )}
                </div>

                {/* Tab Body */}
                <div className="p-5 sm:p-6 space-y-6 max-h-[520px] overflow-y-auto">
                  {previewTab === 'student' ? (
                    <>
                      {/* MCQs */}
                      {draft.mcqs.length > 0 && (
                        <div className="space-y-3">
                          <h6 className="text-sm font-extrabold text-indigo-950">
                            Section A · Multiple Choice Questions ({draft.mcqs.filter((m) => m.included).length}/{draft.mcqs.length})
                          </h6>
                          {draft.mcqs.map((m) => (
                            <div
                              key={m.id}
                              className={`p-4 rounded-2xl border transition-all ${
                                m.included
                                  ? 'border-slate-200 bg-slate-50/70'
                                  : 'border-slate-200 bg-slate-100/50 opacity-50'
                              }`}
                            >
                              <div className="flex items-start gap-3">
                                <input
                                  type="checkbox"
                                  checked={m.included}
                                  onChange={() =>
                                    setDraft({
                                      ...draft,
                                      mcqs: draft.mcqs.map((item) =>
                                        item.id === m.id ? { ...item, included: !item.included } : item
                                      ),
                                    })
                                  }
                                  className="mt-2.5 w-4 h-4 accent-emerald-600 shrink-0"
                                />
                                <div className="flex-1 min-w-0 space-y-3">
                                  <input
                                    type="text"
                                    value={m.question}
                                    onChange={(e) =>
                                      setDraft({
                                        ...draft,
                                        mcqs: draft.mcqs.map((item) =>
                                          item.id === m.id ? { ...item, question: e.target.value } : item
                                        ),
                                      })
                                    }
                                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-900"
                                  />
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    {m.options.slice(0, 4).map((opt, oIdx) => (
                                      <div
                                        key={`${m.id}_opt_${oIdx}`}
                                        className={`text-xs sm:text-sm px-3.5 py-2 rounded-xl border ${
                                          oIdx === m.correctOptionIndex
                                            ? 'border-emerald-300 bg-emerald-50 text-emerald-950 font-bold'
                                            : 'border-slate-200 bg-white text-slate-700'
                                        }`}
                                      >
                                        ({OPTION_LETTERS[oIdx]}) {opt}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDraft({
                                      ...draft,
                                      mcqs: draft.mcqs.filter((item) => item.id !== m.id),
                                    })
                                  }
                                  title="Delete MCQ"
                                  className="p-2 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 shrink-0 transition-colors"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Fill in the Blanks */}
                      {draft.fillInTheBlanks.length > 0 && (
                        <div className="space-y-3">
                          <h6 className="text-sm font-extrabold text-amber-950">
                            Section B · Fill in the Blanks ({draft.fillInTheBlanks.filter((b) => b.included).length}/{draft.fillInTheBlanks.length})
                          </h6>
                          {draft.fillInTheBlanks.map((b) => (
                            <div
                              key={b.id}
                              className={`flex items-center gap-3 p-3.5 rounded-2xl border ${
                                b.included ? 'border-slate-200 bg-amber-50/40' : 'border-slate-200 bg-slate-100 opacity-50'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={b.included}
                                onChange={() =>
                                  setDraft({
                                    ...draft,
                                    fillInTheBlanks: draft.fillInTheBlanks.map((item) =>
                                      item.id === b.id ? { ...item, included: !item.included } : item
                                    ),
                                  })
                                }
                                className="w-4 h-4 accent-emerald-600 shrink-0"
                              />
                              <input
                                type="text"
                                value={b.statement}
                                onChange={(e) =>
                                  setDraft({
                                    ...draft,
                                    fillInTheBlanks: draft.fillInTheBlanks.map((item) =>
                                      item.id === b.id ? { ...item, statement: e.target.value } : item
                                    ),
                                  })
                                }
                                className="flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-800"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setDraft({
                                    ...draft,
                                    fillInTheBlanks: draft.fillInTheBlanks.filter((item) => item.id !== b.id),
                                  })
                                }
                                className="p-2 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 shrink-0 transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Short Answer Questions */}
                      {draft.shortQuestions.length > 0 && (
                        <div className="space-y-3">
                          <h6 className="text-sm font-extrabold text-sky-950">
                            Section C · Short Answer Questions ({draft.shortQuestions.filter((s) => s.included).length}/{draft.shortQuestions.length})
                          </h6>
                          {draft.shortQuestions.map((s) => (
                            <div
                              key={s.id}
                              className={`flex items-center gap-3 p-3.5 rounded-2xl border ${
                                s.included ? 'border-slate-200 bg-sky-50/40' : 'border-slate-200 bg-slate-100 opacity-50'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={s.included}
                                onChange={() =>
                                  setDraft({
                                    ...draft,
                                    shortQuestions: draft.shortQuestions.map((item) =>
                                      item.id === s.id ? { ...item, included: !item.included } : item
                                    ),
                                  })
                                }
                                className="w-4 h-4 accent-emerald-600 shrink-0"
                              />
                              <input
                                type="text"
                                value={s.question}
                                onChange={(e) =>
                                  setDraft({
                                    ...draft,
                                    shortQuestions: draft.shortQuestions.map((item) =>
                                      item.id === s.id ? { ...item, question: e.target.value } : item
                                    ),
                                  })
                                }
                                className="flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-800"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setDraft({
                                    ...draft,
                                    shortQuestions: draft.shortQuestions.filter((item) => item.id !== s.id),
                                  })
                                }
                                className="p-2 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 shrink-0 transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Long Answer Questions */}
                      {draft.longQuestions.length > 0 && (
                        <div className="space-y-3">
                          <h6 className="text-sm font-extrabold text-purple-950">
                            Section D · Long / Conceptual Questions ({draft.longQuestions.filter((l) => l.included).length}/{draft.longQuestions.length})
                          </h6>
                          {draft.longQuestions.map((l) => (
                            <div
                              key={l.id}
                              className={`flex items-center gap-3 p-3.5 rounded-2xl border ${
                                l.included ? 'border-slate-200 bg-purple-50/40' : 'border-slate-200 bg-slate-100 opacity-50'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={l.included}
                                onChange={() =>
                                  setDraft({
                                    ...draft,
                                    longQuestions: draft.longQuestions.map((item) =>
                                      item.id === l.id ? { ...item, included: !item.included } : item
                                    ),
                                  })
                                }
                                className="w-4 h-4 accent-emerald-600 shrink-0"
                              />
                              <input
                                type="text"
                                value={l.question}
                                onChange={(e) =>
                                  setDraft({
                                    ...draft,
                                    longQuestions: draft.longQuestions.map((item) =>
                                      item.id === l.id ? { ...item, question: e.target.value } : item
                                    ),
                                  })
                                }
                                className="flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-800"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setDraft({
                                    ...draft,
                                    longQuestions: draft.longQuestions.filter((item) => item.id !== l.id),
                                  })
                                }
                                className="p-2 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 shrink-0 transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    /* Teacher Answer Key View */
                    <div className="space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <p className="text-xs sm:text-sm font-semibold text-amber-900 bg-amber-50 border border-amber-200 px-4 py-3 rounded-2xl">
                          Yeh Answer Key sirf Teacher ke reference ke liye hai — students ko nahi bheji jaati jab tak aap niche checkbox on na karein.
                        </p>
                        <button
                          type="button"
                          onClick={() => void handleCopyAnswerKey()}
                          className="shrink-0 flex items-center justify-center gap-2 px-4 py-3 min-h-[44px] rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-bold whitespace-nowrap"
                        >
                          {copiedKey ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                          <span>{copiedKey ? 'Copied!' : 'Copy Answer Key'}</span>
                        </button>
                      </div>
                      <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-800 bg-slate-50 border border-slate-200 rounded-2xl p-5">
                        {formatAnswerKeyText(draft)}
                      </pre>
                    </div>
                  )}
                </div>

                {/* Action Footer */}
                <div className="p-5 sm:p-6 bg-slate-50 border-t border-slate-200 space-y-4">
                  <label className="flex items-center gap-3 text-sm font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeKeyInHomework}
                      onChange={(e) => setIncludeKeyInHomework(e.target.checked)}
                      className="w-4 h-4 accent-[#1e1b4b] shrink-0"
                    />
                    <span>Answer Key bhi student homework ke saath bhejna hai (revision ke liye)</span>
                  </label>

                  <div className="flex flex-col sm:flex-row gap-3.5">
                    <button
                      type="button"
                      onClick={() => handleApplyToHomeworkForm(false)}
                      className="flex-1 flex items-center justify-center gap-2.5 px-5 py-3.5 min-h-[52px] rounded-2xl border-2 border-indigo-300 bg-white hover:bg-indigo-50 text-indigo-950 text-sm font-extrabold transition-colors"
                    >
                      <FileText className="w-4 h-4 shrink-0" />
                      <span>Niche Form Mein Bharo (Edit More)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyToHomeworkForm(true)}
                      className="flex-1 flex items-center justify-center gap-2.5 px-5 py-3.5 min-h-[52px] rounded-2xl bg-gradient-to-r from-[#1e1b4b] to-[#2563eb] hover:opacity-95 text-white text-sm font-extrabold shadow-md transition-all"
                    >
                      <Send className="w-4 h-4 shrink-0" />
                      <span>Seedha Class Ko Homework Bhejo</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
