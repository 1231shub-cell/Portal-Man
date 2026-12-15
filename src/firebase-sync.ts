import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  getDocs,
  getDocsFromCache,
  setDoc,
  deleteDoc,
  writeBatch,
  query,
  where,
  limit,
  type DocumentReference,
  type Query,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import {
  getFallbackDailyQuizQuestions,
  getClassSyllabusProfile,
  type DailyQuizQuestion,
} from './utils/dailyQuizBank';

const app = initializeApp(firebaseConfig);

function createCachedFirestore(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createCachedFirestore();
export const auth = getAuth(app);

const SCHOOL_ID = 'svis_main';
const BOOTSTRAP_ADMIN_EMAIL = '1231shub@gmail.com';
const CLOUD_FILE_CHUNK_SIZE = 400000; // 400KB per chunk (safely below Firestore 1MB doc limit)
const MAX_CLOUD_FILE_CHUNKS = 25;     // Up to ~10MB base64 (~7MB raw binary file)
const SCHOOL_CONFIG_CACHE_KEY = 'svis_school_config_cache_v2';
const LEGACY_SCHOOL_CONFIG_CACHE_KEY = 'svis_school_config_cache_v1';
const SCHOOL_CONFIG_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours IndexedDB cache-first window (cleared immediately on Management edit)

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

let quotaExhausted = false;
let quotaExhaustedUntil = 0;
let quotaExhaustedNotified = false;

function isQuotaPaused(): boolean {
  if (!quotaExhausted) return false;
  if (Date.now() > quotaExhaustedUntil) {
    quotaExhausted = false;
    quotaExhaustedNotified = false;
    return false;
  }
  return true;
}

export function isQuotaExceededError(error: unknown): boolean {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  return (
    code.includes('resource-exhausted') ||
    msg.includes('quota limit exceeded') ||
    msg.includes('quota exceeded') ||
    msg.includes('resource_exhausted') ||
    msg.includes('free daily read units') ||
    msg.includes('free daily write units')
  );
}

const SCOPE_SYNC_TS_KEY = 'svis_scope_sync_ts_v2';
const LEGACY_SCOPE_SYNC_TS_KEY = 'svis_scope_sync_ts_v1';
const STUDENT_TEACHER_CACHE_TTL_MS = 5 * 60 * 1000; // 5 min cache-first window for Student/Teacher reloads
let preferLocalCacheForActiveLoad = false;

function getScopeLastSyncTs(sig: string): number {
  try {
    const raw = localStorage.getItem(SCOPE_SYNC_TS_KEY);
    if (!raw) return 0;
    const map = JSON.parse(raw) as Record<string, number>;
    return Number(map?.[sig] || 0);
  } catch {
    return 0;
  }
}

function markScopeSyncedNow(sig: string): void {
  try {
    const raw = localStorage.getItem(SCOPE_SYNC_TS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    map[sig] = Date.now();
    localStorage.setItem(SCOPE_SYNC_TS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

function invalidateAllScopeSyncTimestamps(): void {
  try {
    localStorage.removeItem(SCOPE_SYNC_TS_KEY);
    localStorage.removeItem(LEGACY_SCOPE_SYNC_TS_KEY);
  } catch {
    // Ignore storage errors
  }
}

function notifyQuotaExhaustedOnce(): void {
  quotaExhausted = true;
  quotaExhaustedUntil = Date.now() + 60_000;
  if (quotaExhaustedNotified) return;
  quotaExhaustedNotified = true;
  console.warn(
    'Firestore daily free-tier quota exceeded. Pausing further cloud reads until quota resets (midnight Pacific) or database is upgraded.'
  );
  window.__SVIS_BRIDGE?.onSyncStatusChange?.('quota_exceeded');
}

async function getDocsQuotaSafe<T>(q: Query<T>) {
  if (isQuotaPaused()) {
    try {
      return await getDocsFromCache(q);
    } catch {
      throw new Error('Quota limit exceeded (not in local cache)');
    }
  }
  if (preferLocalCacheForActiveLoad) {
    try {
      const cached = await getDocsFromCache(q);
      if (!cached.empty) {
        return cached;
      }
    } catch {
      // Cache miss — fall through to server read
    }
  }
  try {
    return await getDocs(q);
  } catch (err) {
    if (isQuotaExceededError(err)) {
      notifyQuotaExhaustedOnce();
      try {
        return await getDocsFromCache(q);
      } catch {
        throw err;
      }
    }
    throw err;
  }
}

async function getDocQuotaSafe<T>(ref: DocumentReference<T>) {
  if (isQuotaPaused()) {
    try {
      return await getDocFromCache(ref);
    } catch {
      throw new Error('Quota limit exceeded (not in local cache)');
    }
  }
  if (preferLocalCacheForActiveLoad) {
    try {
      const cached = await getDocFromCache(ref);
      if (cached.exists()) {
        return cached;
      }
    } catch {
      // Cache miss — fall through to server read
    }
  }
  try {
    return await getDoc(ref);
  } catch (err) {
    if (isQuotaExceededError(err)) {
      notifyQuotaExhaustedOnce();
      try {
        return await getDocFromCache(ref);
      } catch {
        throw err;
      }
    }
    throw err;
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  if (isQuotaExceededError(error)) {
    notifyQuotaExhaustedOnce();
  }
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function handleCloudReadError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): void {
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  if (isQuotaExceededError(error) || (isQuotaPaused() && msg.includes('from cache'))) {
    notifyQuotaExhaustedOnce();
    return;
  }
  try {
    handleFirestoreError(error, operationType, path);
  } catch {
    window.__SVIS_BRIDGE?.onSyncStatusChange?.('error');
  }
}

const VALID_SECTIONS = ['Section A', 'Section B', 'Section C', 'Section D'] as const;
const SECTIONED_CLASSES = new Set(['Nursery', 'LKG', 'UKG', 'Class 1', 'Class 2']);

function toSafeId(raw: unknown, fallbackPrefix = 'item'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 128);
  return cleaned || `${fallbackPrefix}_${Date.now()}`;
}

function clampStr(val: unknown, maxLen: number, fallback = ''): string {
  if (val === undefined || val === null) return fallback;
  return String(val).slice(0, maxLen);
}

function clampReqStr(val: unknown, minLen: number, maxLen: number, fallback: string): string {
  const s = clampStr(val, maxLen).trim();
  return s.length >= minLen ? s : fallback;
}

function normSection(sec: unknown): string {
  const s = String(sec || '').trim();
  return (VALID_SECTIONS as readonly string[]).includes(s) ? s : 'Section A';
}

function normDob(dob: unknown): string {
  const digits = String(dob || '').replace(/\D/g, '');
  if (digits.length === 8) return digits;
  return digits.padEnd(8, '0').slice(0, 8);
}

// Deterministic canonical JSON (key-order independent) to prevent unnecessary re-writes
function canonicalizeValue(val: unknown): unknown {
  if (Array.isArray(val)) {
    return val.map(canonicalizeValue);
  }
  if (val && typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      sorted[key] = canonicalizeValue(obj[key]);
    }
    return sorted;
  }
  return val;
}

function canonicalJson(val: unknown): string {
  return JSON.stringify(canonicalizeValue(val));
}

function cleanPhoneStr(val: unknown): string {
  return clampStr(val, 20).replace(/[^0-9+\-\s()]/g, '').slice(0, 20);
}

function sanitizeStudent(raw: Record<string, unknown>, idx = 0) {
  const id = toSafeId(raw.id || `stud_${idx}`, 'stud');
  return {
    id,
    schoolId: SCHOOL_ID,
    roll: clampReqStr(raw.roll, 1, 40, '101'),
    name: clampReqStr(raw.name, 1, 120, 'Student'),
    studentClass: clampReqStr(raw.studentClass, 1, 30, 'Class 5'),
    section: normSection(raw.section),
    dob: normDob(raw.dob),
    parentName: clampStr(raw.parentName, 120),
    motherName: clampStr(raw.motherName, 120),
    parentPhone: cleanPhoneStr(raw.parentPhone),
    parentPhone2: cleanPhoneStr(raw.parentPhone2),
  };
}

function sanitizeTeacher(raw: Record<string, unknown>, idx = 0) {
  const id = toSafeId(raw.id || `TCH_${idx}`, 'TCH');
  const assignedClasses = Array.isArray(raw.assignedClasses)
    ? raw.assignedClasses.slice(0, 30).map((c) => clampStr(c, 40)).filter(Boolean)
    : [];
  const assignedClassSections = Array.isArray(raw.assignedClassSections)
    ? raw.assignedClassSections.slice(0, 80).map((c) => clampStr(c, 60)).filter(Boolean)
    : [];
  const classTeacherOf = clampStr(raw.classTeacherOf, 60).trim();
  const status = raw.status === 'deleted' ? 'deleted' : 'active';
  const deletedAt = status === 'deleted' ? clampStr(raw.deletedAt, 40) : '';
  return {
    id,
    schoolId: SCHOOL_ID,
    name: clampReqStr(raw.name, 1, 120, 'Faculty Teacher'),
    subject: clampReqStr(raw.subject, 1, 100, 'General'),
    password: clampReqStr(raw.password, 1, 100, 'teacher123'),
    assignedClasses,
    assignedClassSections,
    classTeacherOf,
    status,
    deletedAt,
  };
}

function sanitizeHomework(raw: Record<string, unknown>, idx = 0) {
  const id = toSafeId(raw.id || `hw_${idx}`, 'hw');
  const photoUrl = clampStr(raw.photoUrl, 650000);
  const pdfUrl = clampStr(raw.pdfUrl, 650000);
  return {
    id,
    schoolId: SCHOOL_ID,
    teacherId: clampReqStr(raw.teacherId, 1, 128, 'TCH-101'),
    teacherName: clampReqStr(raw.teacherName, 1, 120, 'Faculty'),
    hwClass: clampReqStr(raw.hwClass, 1, 30, 'Class 5'),
    section: normSection(raw.section),
    subject: clampReqStr(raw.subject, 1, 100, 'General'),
    title: clampReqStr(raw.title, 1, 250, 'Daily Homework'),
    textInstructions: clampStr(raw.textInstructions, 10000),
    photoUrl: photoUrl.length <= 650000 ? photoUrl : '',
    photoFileId: clampStr(raw.photoFileId, 128),
    photoName: clampStr(raw.photoName, 200),
    pdfUrl: pdfUrl.length <= 650000 ? pdfUrl : '',
    pdfFileId: clampStr(raw.pdfFileId, 128),
    pdfName: clampStr(raw.pdfName, 200),
    assignedDate: clampReqStr(raw.assignedDate, 8, 20, new Date().toISOString().split('T')[0]),
    dueDate: clampStr(raw.dueDate, 20),
    timestamp: clampStr(raw.timestamp, 80),
  };
}

function sanitizeLessonPlan(raw: Record<string, unknown>, idx = 0) {
  const id = toSafeId(raw.id || `plan_${idx}`, 'plan');
  return {
    id,
    schoolId: SCHOOL_ID,
    teacherId: clampReqStr(raw.teacherId, 1, 128, 'TCH-101'),
    teacherName: clampReqStr(raw.teacherName, 1, 120, 'Faculty'),
    planClass: clampReqStr(raw.planClass, 1, 30, 'Class 5'),
    section: normSection(raw.section),
    subject: clampReqStr(raw.subject, 1, 100, 'General'),
    planDate: clampReqStr(raw.planDate, 8, 20, new Date().toISOString().split('T')[0]),
    topic: clampReqStr(raw.topic, 1, 250, 'Lesson Topic'),
    desc: clampStr(raw.desc, 5000),
    studentPrep: clampStr(raw.studentPrep, 1000),
    createdTimestamp: clampStr(raw.createdTimestamp, 80),
  };
}

function sanitizeSyllabus(raw: Record<string, unknown>, idx = 0) {
  const id = toSafeId(raw.id || `syl_${idx}`, 'syl');
  const statusRaw = String(raw.status || 'Pending');
  const status = ['Pending', 'In Progress', 'Completed'].includes(statusRaw) ? statusRaw : 'Pending';
  return {
    id,
    schoolId: SCHOOL_ID,
    session: clampStr(raw.session, 80),
    targetClass: clampReqStr(raw.targetClass, 1, 30, 'Class 5'),
    section: normSection(raw.section),
    month: clampReqStr(raw.month, 1, 40, 'November 2026'),
    subject: clampReqStr(raw.subject, 1, 100, 'General'),
    chapterNo: clampStr(raw.chapterNo, 40),
    chapterTitle: clampReqStr(raw.chapterTitle, 1, 250, 'Chapter'),
    durationDays: clampStr(raw.durationDays, 40),
    targetDate: clampStr(raw.targetDate, 20),
    scope: clampStr(raw.scope, 2000),
    status,
    completedDate: clampStr(raw.completedDate, 40),
    teacherId: clampStr(raw.teacherId, 128),
    teacherName: clampStr(raw.teacherName, 120),
  };
}

function sanitizeCallLog(raw: Record<string, unknown>, idx = 0) {
  const id = toSafeId(raw.id || `call_${idx}`, 'call');
  const durRaw = Number(raw.durationSec);
  const durationSec = Number.isFinite(durRaw) ? Math.max(0, Math.min(86400, Math.round(durRaw))) : 0;
  return {
    id,
    schoolId: SCHOOL_ID,
    teacherId: clampReqStr(raw.teacherId, 1, 128, 'TCH-101'),
    teacherName: clampReqStr(raw.teacherName, 1, 120, 'Faculty'),
    studentId: clampReqStr(raw.studentId, 1, 128, 's1'),
    studentName: clampReqStr(raw.studentName, 1, 120, 'Student'),
    studentClass: clampReqStr(raw.studentClass, 1, 30, 'Class 5'),
    section: normSection(raw.section),
    parentName: clampStr(raw.parentName, 120),
    parentPhone: clampStr(raw.parentPhone, 20),
    timestamp: clampStr(raw.timestamp, 80),
    date: clampReqStr(raw.date, 1, 20, new Date().toISOString().split('T')[0]),
    durationSec,
    durationFormatted: clampStr(raw.durationFormatted, 60),
    outcome: clampReqStr(raw.outcome, 1, 80, 'Connected'),
    remarks: clampStr(raw.remarks, 3000),
  };
}

function sanitizeParentTeacherNote(raw: Record<string, unknown>, idx = 0) {
  const id = toSafeId(raw.id || `ptn_${idx}`, 'ptn');
  const initiatedBy = raw.initiatedBy === 'parent' ? 'parent' : 'teacher';
  const priorityRaw = String(raw.priority || 'General');
  const priority = ['Urgent', 'General', 'Good'].includes(priorityRaw) ? priorityRaw : 'General';
  const statusRaw = String(raw.status || 'Open');
  const status = ['Open', 'Replied', 'Resolved'].includes(statusRaw) ? statusRaw : 'Open';
  const rawReplies = Array.isArray(raw.replies) ? raw.replies.slice(0, 30) : [];
  const replies = rawReplies
    .filter((r) => r && typeof r === 'object')
    .map((r, rIdx) => {
      const rec = r as Record<string, unknown>;
      const roleRaw = String(rec.senderRole || 'parent');
      const senderRole = ['teacher', 'parent', 'management'].includes(roleRaw) ? roleRaw : 'parent';
      return {
        id: toSafeId(rec.id || `rep_${rIdx}`, 'rep'),
        senderRole,
        senderName: clampReqStr(rec.senderName, 1, 120, 'User'),
        text: clampReqStr(rec.text, 1, 1500, '-'),
        timestamp: clampStr(rec.timestamp, 80),
      };
    });
  const nowIso = new Date().toISOString();
  return {
    id,
    schoolId: SCHOOL_ID,
    studentId: clampReqStr(raw.studentId, 1, 128, 's1'),
    studentName: clampReqStr(raw.studentName, 1, 120, 'Student'),
    studentRoll: clampStr(raw.studentRoll, 40),
    studentClass: clampReqStr(raw.studentClass, 1, 30, 'Class 5'),
    section: normSection(raw.section),
    parentName: clampStr(raw.parentName, 120),
    parentPhone: clampStr(raw.parentPhone, 20),
    teacherId: clampReqStr(raw.teacherId, 1, 128, 'TCH-101'),
    teacherName: clampReqStr(raw.teacherName, 1, 120, 'Faculty'),
    initiatedBy,
    category: clampReqStr(raw.category, 1, 80, 'General Note'),
    priority,
    subjectTitle: clampReqStr(raw.subjectTitle, 1, 200, 'Student Update'),
    message: clampReqStr(raw.message, 1, 3000, '-'),
    status,
    unreadForParent: Boolean(raw.unreadForParent),
    unreadForTeacher: Boolean(raw.unreadForTeacher),
    createdDate: clampReqStr(raw.createdDate, 8, 20, nowIso.split('T')[0]),
    createdAt: clampStr(raw.createdAt, 80),
    updatedAt: clampReqStr(raw.updatedAt, 1, 80, nowIso),
    replies,
  };
}

function sanitizeAttendanceDay(key: string, raw: Record<string, unknown>) {
  const safeRecords: Record<string, string> = {};
  if (raw.records && typeof raw.records === 'object') {
    const entries = Object.entries(raw.records as Record<string, unknown>).slice(0, 200);
    for (const [studId, status] of entries) {
      const s = String(status || 'P');
      if (['P', 'A', 'L'].includes(s)) {
        safeRecords[clampStr(studId, 128)] = s;
      }
    }
  }
  return {
    key: clampReqStr(raw.key || key, 1, 128, key),
    schoolId: SCHOOL_ID,
    date: clampReqStr(raw.date, 8, 20, new Date().toISOString().split('T')[0]),
    targetClass: clampReqStr(raw.targetClass, 1, 30, 'Class 5'),
    section: normSection(raw.section),
    teacherId: clampStr(raw.teacherId, 128),
    teacherName: clampStr(raw.teacherName, 120),
    updatedAt: clampStr(raw.updatedAt, 40),
    records: safeRecords,
  };
}

function sortSnapshotItems(bridgeKey: string, items: Record<string, unknown>[]): Record<string, unknown>[] {
  if (bridgeKey === 'HOMEWORK') {
    return items.sort((a, b) => {
      const da = String(a.assignedDate || '');
      const dbStr = String(b.assignedDate || '');
      if (dbStr !== da) return dbStr.localeCompare(da);
      return String(b.id || '').localeCompare(String(a.id || ''));
    });
  }
  if (bridgeKey === 'LESSON_PLANS') {
    return items.sort((a, b) => {
      const da = String(a.planDate || '');
      const dbStr = String(b.planDate || '');
      if (dbStr !== da) return dbStr.localeCompare(da);
      return String(b.id || '').localeCompare(String(a.id || ''));
    });
  }
  if (bridgeKey === 'CALL_LOGS') {
    return items.sort((a, b) => {
      const da = String(a.date || '');
      const dbStr = String(b.date || '');
      if (dbStr !== da) return dbStr.localeCompare(da);
      return String(b.id || '').localeCompare(String(a.id || ''));
    });
  }
  if (bridgeKey === 'TEACHERS') {
    return items.sort((a, b) => String(a.id || '').localeCompare(String(b.id || '')));
  }
  if (bridgeKey === 'PT_NOTES') {
    return items.sort((a, b) => {
      const ua = String(a.updatedAt || '');
      const ub = String(b.updatedAt || '');
      if (ub !== ua) return ub.localeCompare(ua);
      return String(b.id || '').localeCompare(String(a.id || ''));
    });
  }
  return items;
}

interface CloudFileUploadResult {
  fileId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

interface CloudFileLoadResult {
  fileId: string;
  dataUrl: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export type SvisSyncScope =
  | { role: 'none' }
  | { role: 'student'; studentId: string; studentClass: string; section: string }
  | { role: 'teacher'; teacherId: string; assignedClasses: string[] }
  | { role: 'management' };

interface SvisCloudBridge {
  DB_KEYS: Record<string, string>;
  defaults: Record<string, unknown>;
  applyCloudSnapshot?: (storageKey: string, value: unknown) => void;
  clearSensitiveSnapshots?: () => void;
  onCloudUpdate?: (updatedKeys: string[]) => void;
  onSyncStatusChange?: (status: 'connecting' | 'synced' | 'error' | 'quota_exceeded') => void;
}

declare global {
  interface Window {
    __SVIS_BRIDGE?: SvisCloudBridge;
    __SVIS_GET_CLOUD_DATA?: (key: string, fallback: unknown) => unknown;
    __svisSyncToCloud?: (key: string, val: unknown) => Promise<void>;
    __svisForceRefreshFromCloud?: () => Promise<void>;
    __svisSetSyncScope?: (scope: SvisSyncScope) => void;
    __svisMissingStudentId?: string;
    __svisMissingTeacherId?: string;
    __svisVerifyStudentLogin?: (
      studentClass: string,
      section: string,
      dob: string
    ) => Promise<Record<string, unknown> | null>;
    __svisVerifyTeacherLogin?: (
      teacherId: string,
      password: string
    ) => Promise<
      | { ok: true; teacher: Record<string, unknown> }
      | { ok: false; deleted?: boolean; name?: string; deletedAt?: string }
    >;
    __svisUploadCloudFile?: (
      dataUrl: string,
      fileName: string,
      mimeType: string,
      uploadedBy?: string
    ) => Promise<CloudFileUploadResult>;
    __svisLoadCloudFile?: (fileId: string) => Promise<CloudFileLoadResult | null>;
    __svisDownloadCloudFile?: (fileId: string, fallbackName?: string) => Promise<boolean>;
    __svisDeleteCloudFile?: (fileId: string) => Promise<void>;
    __svisDeleteCloudDoc?: (colName: string, docId: string, storageKey?: string) => Promise<void>;
    __svisCloudAuth?: {
      signInAdminWithGoogle: () => Promise<{ ok: boolean; email: string; displayName: string }>;
      signOutAdmin: () => Promise<void>;
      getCurrentEmail: () => string | null;
      isAdminVerified: () => boolean;
      isAuthReady: () => boolean;
      onAuthChange: (cb: (state: { ready: boolean; isAdmin: boolean; email: string | null }) => void) => () => void;
    };
    AndroidAdBridge?: {
      onPortalAction?: (eventName: string) => void;
      saveBase64File?: (dataUrl: string, fileName: string, mimeType: string) => void;
    };
    __svisDailyQuiz?: {
      getOrCreateDailyQuiz: (dateKey: string, studentClass: string) => Promise<DailyQuizDoc>;
      getDailyQuizIfExists: (dateKey: string, studentClass: string) => Promise<DailyQuizDoc | null>;
      getStudentAttempt: (dateKey: string, studentId: string) => Promise<DailyQuizAttemptDoc | null>;
      submitDailyQuizAttempt: (payload: {
        dateKey: string;
        studentId: string;
        studentName: string;
        studentRoll: string;
        studentClass: string;
        section: string;
        score: number;
        timeTakenSec: number;
        answers: number[];
      }) => Promise<DailyQuizAttemptDoc>;
      fetchClassQuizAttempts: (studentClass: string, section: string) => Promise<DailyQuizAttemptDoc[]>;
      fetchClassQuizAttemptsForDate: (
        dateKey: string,
        studentClass: string,
        section: string
      ) => Promise<DailyQuizAttemptDoc[]>;
      fetchStudentOwnQuizAttempts: (studentId: string) => Promise<DailyQuizAttemptDoc[]>;
    };
  }
}

export interface DailyQuizDoc {
  id: string;
  schoolId: string;
  dateKey: string;
  studentClass: string;
  questions: DailyQuizQuestion[];
  generatedBy: 'ai' | 'bank';
  createdAt: string;
}

export interface DailyQuizAttemptDoc {
  id: string;
  schoolId: string;
  dateKey: string;
  studentId: string;
  studentName: string;
  studentRoll: string;
  studentClass: string;
  section: string;
  score: number;
  total: number;
  timeTakenSec: number;
  answers: number[];
  submittedAt: string;
}

const ARRAY_COLLECTION_MAP: Array<{
  bridgeKey: string;
  colName: string;
  classField?: string;
  perClassLimit: number;
  mgmtLimit: number;
  sanitize: (item: Record<string, unknown>, idx: number) => Record<string, unknown>;
}> = [
  { bridgeKey: 'STUDENTS', colName: 'students', classField: 'studentClass', perClassLimit: 120, mgmtLimit: 1500, sanitize: sanitizeStudent },
  { bridgeKey: 'TEACHERS', colName: 'teachers', perClassLimit: 80, mgmtLimit: 250, sanitize: sanitizeTeacher },
  { bridgeKey: 'HOMEWORK', colName: 'homework', classField: 'hwClass', perClassLimit: 30, mgmtLimit: 160, sanitize: sanitizeHomework },
  { bridgeKey: 'LESSON_PLANS', colName: 'lesson_plans', classField: 'planClass', perClassLimit: 25, mgmtLimit: 140, sanitize: sanitizeLessonPlan },
  { bridgeKey: 'SYLLABUS', colName: 'syllabus', classField: 'targetClass', perClassLimit: 45, mgmtLimit: 200, sanitize: sanitizeSyllabus },
  { bridgeKey: 'CALL_LOGS', colName: 'call_logs', classField: 'studentClass', perClassLimit: 30, mgmtLimit: 150, sanitize: sanitizeCallLog },
  { bridgeKey: 'PT_NOTES', colName: 'parent_teacher_notes', classField: 'studentClass', perClassLimit: 25, mgmtLimit: 120, sanitize: sanitizeParentTeacherNote },
];

const lastSyncedArrayDocs = new Map<string, Map<string, string>>();
const lastSyncedAttDocs = new Map<string, string>();
const pendingWritesByKey = new Map<string, number>();
const syncQueuesByKey = new Map<string, Promise<void>>();
const recentlyBatchDeletedByKey = new Map<string, Set<string>>();
// Bounded LRU RAM cache for downloaded cloud attachments (max 8 files to protect low-RAM Android devices)
const MAX_RAM_CACHED_FILES = 8;
const cloudFileRamCache = new Map<string, CloudFileLoadResult>();
let isBootstrapped = false;
let lastHiddenAt = 0;
let lastForceRefreshAt = 0;
let activeRefreshPromise: Promise<void> | null = null;
let resolveBootstrapReady: (() => void) | null = null;
const bootstrapReadyPromise = new Promise<void>((resolve) => {
  resolveBootstrapReady = resolve;
});
let scopeLoadGeneration = 0;
const dataUnsubscribers: Unsubscribe[] = [];
let currentSyncScope: SvisSyncScope = { role: 'none' };
let currentScopeSignature = 'none';
let lastLoadedScopeSignature = '';
let inFlightScopeSignature = '';

function purgeLegacyLocalSchoolData(bridge: SvisCloudBridge): void {
  // Keep ONLY lightweight login sessions & v2 metadata in localStorage; purge any legacy school data/files and poisoned v1 caches.
  const keepKeys = new Set([
    bridge.DB_KEYS.STUDENT_SESSION,
    bridge.DB_KEYS.TEACHER_SESSION,
    bridge.DB_KEYS.MGMT_SESSION,
    bridge.DB_KEYS.ACTIVE_PORTAL,
    SCHOOL_CONFIG_CACHE_KEY,
    SCOPE_SYNC_TS_KEY,
  ]);
  try {
    localStorage.removeItem(LEGACY_SCHOOL_CONFIG_CACHE_KEY);
    localStorage.removeItem(LEGACY_SCOPE_SYNC_TS_KEY);
    for (const key of Object.values(bridge.DB_KEYS)) {
      if (key && !keepKeys.has(key)) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage access errors in restricted WebViews
  }
}

function schoolQuery(colName: string, maxDocs = 200) {
  return query(collection(db, colName), where('schoolId', '==', SCHOOL_ID), limit(maxDocs));
}

function clearCachedSchoolConfig(): void {
  try {
    localStorage.removeItem(SCHOOL_CONFIG_CACHE_KEY);
    localStorage.removeItem(LEGACY_SCHOOL_CONFIG_CACHE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

function beginPendingWrite(key: string): void {
  pendingWritesByKey.set(key, (pendingWritesByKey.get(key) || 0) + 1);
}

function endPendingWrite(key: string): void {
  const next = Math.max(0, (pendingWritesByKey.get(key) || 1) - 1);
  if (next === 0) {
    pendingWritesByKey.delete(key);
  } else {
    pendingWritesByKey.set(key, next);
  }
}

function hasPendingWrite(key: string): boolean {
  return (pendingWritesByKey.get(key) || 0) > 0;
}

// =============================================================================
// CHUNKED CLOUD FILE ENGINE (100% Firestore Cloud — Zero Mobile Local Storage)
// =============================================================================
const ALLOWED_UPLOAD_MIME_RE = /^(image\/(jpeg|jpg|png|webp|gif)|application\/pdf)$/i;

async function uploadCloudFile(
  dataUrl: string,
  fileName: string,
  mimeType: string,
  uploadedBy = 'Faculty'
): Promise<CloudFileUploadResult> {
  const cleanName = clampReqStr(fileName, 1, 200, 'attachment');
  const rawMime = clampReqStr(mimeType, 1, 100, 'application/pdf').toLowerCase();
  if (!ALLOWED_UPLOAD_MIME_RE.test(rawMime)) {
    throw new Error('Only image (JPG, PNG, WEBP, GIF) and PDF files are allowed.');
  }
  const cleanMime = rawMime;
  const cleanUploader = clampStr(uploadedBy, 120);

  if (!dataUrl || typeof dataUrl !== 'string' || !/^data:(image\/(jpeg|jpg|png|webp|gif)|application\/pdf);base64,/i.test(dataUrl)) {
    throw new Error('Invalid file payload for cloud upload.');
  }

  const totalChunks = Math.ceil(dataUrl.length / CLOUD_FILE_CHUNK_SIZE);
  if (totalChunks < 1 || totalChunks > MAX_CLOUD_FILE_CHUNKS) {
    throw new Error('File is too large. Maximum allowed cloud upload size is 5 MB.');
  }

  const fileId = `cf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const sizeBytes = Math.min(8500000, Math.max(1, dataUrl.length));
  const createdAt = new Date().toISOString();

  // Upload chunks in small parallel batches of 3 for fast & reliable mobile network transfer
  const chunkPromises: Array<() => Promise<void>> = [];
  for (let i = 0; i < totalChunks; i++) {
    const chunkId = `${fileId}_chunk_${i}`;
    const slice = dataUrl.slice(i * CLOUD_FILE_CHUNK_SIZE, (i + 1) * CLOUD_FILE_CHUNK_SIZE);
    chunkPromises.push(async () => {
      try {
        await setDoc(doc(db, 'cloud_file_chunks', chunkId), {
          id: chunkId,
          schoolId: SCHOOL_ID,
          fileId,
          index: i,
          data: slice,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `cloud_file_chunks/${chunkId}`);
      }
    });
  }

  for (let i = 0; i < chunkPromises.length; i += 3) {
    await Promise.all(chunkPromises.slice(i, i + 3).map((fn) => fn()));
  }

  // Write manifest document once all chunks are safely persisted in the cloud
  try {
    await setDoc(doc(db, 'cloud_files', fileId), {
      id: fileId,
      schoolId: SCHOOL_ID,
      fileName: cleanName,
      mimeType: cleanMime,
      totalChunks,
      sizeBytes,
      uploadedBy: cleanUploader,
      createdAt,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `cloud_files/${fileId}`);
  }

  cloudFileRamCache.set(fileId, {
    fileId,
    dataUrl,
    fileName: cleanName,
    mimeType: cleanMime,
    sizeBytes,
  });

  return { fileId, fileName: cleanName, mimeType: cleanMime, sizeBytes };
}

async function loadCloudFile(fileId: string): Promise<CloudFileLoadResult | null> {
  if (!fileId) return null;
  const cached = cloudFileRamCache.get(fileId);
  if (cached) return cached;

  let metaSnap;
  try {
    metaSnap = await getDoc(doc(db, 'cloud_files', fileId));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `cloud_files/${fileId}`);
  }

  if (!metaSnap.exists()) return null;
  const meta = metaSnap.data() as Record<string, unknown>;
  const totalChunks = Number(meta.totalChunks || 0);
  if (totalChunks < 1 || totalChunks > MAX_CLOUD_FILE_CHUNKS) return null;

  const chunkSnaps = await Promise.all(
    Array.from({ length: totalChunks }, (_, idx) => {
      const chunkId = `${fileId}_chunk_${idx}`;
      return getDoc(doc(db, 'cloud_file_chunks', chunkId)).catch((err) => {
        handleFirestoreError(err, OperationType.GET, `cloud_file_chunks/${chunkId}`);
      });
    })
  );

  let assembled = '';
  for (const snap of chunkSnaps) {
    if (!snap || !snap.exists()) return null;
    assembled += String(snap.data().data || '');
  }

  const result: CloudFileLoadResult = {
    fileId,
    dataUrl: assembled,
    fileName: String(meta.fileName || 'attachment'),
    mimeType: String(meta.mimeType || 'application/octet-stream'),
    sizeBytes: Number(meta.sizeBytes || assembled.length),
  };

  if (cloudFileRamCache.size >= MAX_RAM_CACHED_FILES) {
    const oldestKey = cloudFileRamCache.keys().next().value;
    if (oldestKey) cloudFileRamCache.delete(oldestKey);
  }
  cloudFileRamCache.set(fileId, result);
  return result;
}

function dataUrlToBlob(dataUrl: string, fallbackMime: string): Blob {
  const parts = dataUrl.split(',');
  if (parts.length < 2) {
    return new Blob([dataUrl], { type: fallbackMime });
  }
  const mimeMatch = parts[0].match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : fallbackMime;
  const binary = atob(parts[1]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

async function downloadCloudFile(fileId: string, fallbackName = 'document'): Promise<boolean> {
  const file = await loadCloudFile(fileId);
  if (!file || !file.dataUrl) return false;

  const downloadName = file.fileName || fallbackName;
  if (window.AndroidAdBridge && typeof window.AndroidAdBridge.saveBase64File === 'function') {
    window.AndroidAdBridge.saveBase64File(
      file.dataUrl,
      downloadName,
      file.mimeType || 'application/octet-stream'
    );
    return true;
  }

  const isAndroidWebView = /;\s*wv\)/i.test(navigator.userAgent || '');

  const link = document.createElement('a');
  link.download = downloadName;
  link.style.display = 'none';

  if (isAndroidWebView) {
    link.href = file.dataUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  }

  const blob = dataUrlToBlob(file.dataUrl, file.mimeType);
  const blobUrl = URL.createObjectURL(blob);
  link.href = blobUrl;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  setTimeout(() => {
    URL.revokeObjectURL(blobUrl);
  }, 60000);

  return true;
}

async function deleteCloudFile(fileId: string): Promise<void> {
  if (!fileId) return;
  cloudFileRamCache.delete(fileId);

  try {
    const metaSnap = await getDoc(doc(db, 'cloud_files', fileId));
    if (metaSnap.exists()) {
      const totalChunks = Number(metaSnap.data().totalChunks || 0);
      const deletes: Promise<void>[] = [];
      for (let i = 0; i < totalChunks; i++) {
        deletes.push(deleteDoc(doc(db, 'cloud_file_chunks', `${fileId}_chunk_${i}`)));
      }
      deletes.push(deleteDoc(doc(db, 'cloud_files', fileId)));
      await Promise.all(deletes);
    }
  } catch (err) {
    console.warn('Cloud file cleanup warning:', fileId, err);
  }
}

// =============================================================================
// INITIAL CLOUD SEED & REALTIME LISTENERS
// =============================================================================
async function seedDefaultsIfFresh(bridge: SvisCloudBridge): Promise<void> {
  const metaRef = doc(db, 'school_config', 'meta');
  let metaSnap;
  try {
    metaSnap = await getDoc(metaRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'school_config/meta');
  }

  if (metaSnap.exists()) {
    return;
  }

  // Idempotent guard using query-provable schoolId filter
  try {
    const existingStuds = await getDocs(
      query(collection(db, 'students'), where('schoolId', '==', SCHOOL_ID), limit(1))
    );
    if (!existingStuds.empty) {
      await setDoc(metaRef, {
        configKey: 'meta',
        schoolId: SCHOOL_ID,
        initialized: true,
        updatedAt: new Date().toISOString(),
      });
      return;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'students');
  }

  // Batch seed defaults in chunks under 350 ops per batch
  const ops: Array<{ col: string; id: string; data: Record<string, unknown> }> = [];

  for (const cfg of ARRAY_COLLECTION_MAP) {
    const rawList = (bridge.defaults[cfg.bridgeKey] as Array<Record<string, unknown>>) || [];
    rawList.forEach((raw, idx) => {
      const clean = cfg.sanitize(raw, idx);
      ops.push({ col: cfg.colName, id: String(clean.id), data: clean });
    });
  }

  const rawAtt = (bridge.defaults.ATTENDANCE as Record<string, Record<string, unknown>>) || {};
  for (const [k, rawDay] of Object.entries(rawAtt)) {
    const docId = toSafeId(k, 'att');
    const clean = sanitizeAttendanceDay(k, rawDay);
    ops.push({ col: 'attendance_days', id: docId, data: clean });
  }

  const defaultSubjects = Array.isArray(bridge.defaults.SUBJECTS)
    ? (bridge.defaults.SUBJECTS as string[]).slice(0, 100).map((s) => clampStr(s, 100))
    : [];
  ops.push({
    col: 'school_config',
    id: 'subjects',
    data: {
      configKey: 'subjects',
      schoolId: SCHOOL_ID,
      subjects: defaultSubjects,
      updatedAt: new Date().toISOString(),
    },
  });

  const defaultWaGroups =
    bridge.defaults.WA_GROUPS && typeof bridge.defaults.WA_GROUPS === 'object'
      ? (bridge.defaults.WA_GROUPS as Record<string, string>)
      : {};
  ops.push({
    col: 'school_config',
    id: 'wa_groups',
    data: {
      configKey: 'wa_groups',
      schoolId: SCHOOL_ID,
      waGroups: defaultWaGroups,
      updatedAt: new Date().toISOString(),
    },
  });

  // Preserve any previously uploaded school logo while ensuring schoolId is populated
  let existingLogoUrl = '';
  let existingLogoFileId = '';
  try {
    const existingLogoSnap = await getDoc(doc(db, 'school_config', 'logo'));
    if (existingLogoSnap.exists()) {
      const logoData = existingLogoSnap.data() as Record<string, unknown>;
      existingLogoUrl = clampStr(logoData.logoUrl, 700000);
      existingLogoFileId = clampStr(logoData.logoFileId, 128);
    }
  } catch {
    // Ignore read error and proceed with empty logo fallback
  }

  ops.push({
    col: 'school_config',
    id: 'logo',
    data: {
      configKey: 'logo',
      schoolId: SCHOOL_ID,
      logoUrl: existingLogoUrl,
      logoFileId: existingLogoFileId,
      updatedAt: new Date().toISOString(),
    },
  });

  ops.push({
    col: 'school_config',
    id: 'meta',
    data: {
      configKey: 'meta',
      schoolId: SCHOOL_ID,
      initialized: true,
      updatedAt: new Date().toISOString(),
    },
  });

  for (let i = 0; i < ops.length; i += 350) {
    const chunk = ops.slice(i, i + 350);
    const batch = writeBatch(db);
    for (const op of chunk) {
      batch.set(doc(db, op.col, op.id), op.data);
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'initial_seed_batch');
    }
  }
}

function mapsEqual(a: Map<string, string> | undefined, b: Map<string, string>): boolean {
  if (!a || a.size !== b.size) return false;
  for (const [k, v] of b.entries()) {
    if (a.get(k) !== v) return false;
  }
  return true;
}

function scopeToSignature(scope: SvisSyncScope): string {
  if (scope.role === 'none') return 'none';
  if (scope.role === 'management') return 'management';
  if (scope.role === 'student') {
    return `student:${scope.studentId}|${scope.studentClass}|${normSection(scope.section)}`;
  }
  const clsSig = [...(scope.assignedClasses || [])].sort().join(',');
  return `teacher:${scope.teacherId}|${clsSig}`;
}

const HOMEWORK_RETENTION_DAYS = 30;
const HW_CLEANUP_BATCH_LIMIT = 25;
const cleanedHomeworkDocIds = new Set<string>();
let hwAutoCleanupRunning = false;
let hwAutoCleanupTimer: ReturnType<typeof setTimeout> | null = null;

function parseHomeworkDateMs(item: Record<string, unknown>): number | null {
  const assigned = String(item.assignedDate || '').trim();
  const ymdMatch = assigned.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    const day = Number(ymdMatch[3]);
    if (year >= 2020 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return new Date(year, month - 1, day).getTime();
    }
  }
  const idStr = String(item.id || '').trim();
  const idEpochMatch = idStr.match(/^hw_(\d{13})$/);
  if (idEpochMatch) {
    const ms = Number(idEpochMatch[1]);
    if (Number.isFinite(ms) && ms > 1577836800000) {
      const d = new Date(ms);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    }
  }
  return null;
}

function isHomeworkOlderThanRetention(item: Record<string, unknown>): boolean {
  const hwMs = parseHomeworkDateMs(item);
  if (hwMs === null) return false;
  const cutoff = new Date();
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - HOMEWORK_RETENTION_DAYS);
  // Safety: never flag future or today's homework as expired
  if (hwMs > Date.now()) return false;
  return hwMs < cutoff.getTime();
}

function scheduleRollingHomeworkAutoCleanup(
  expiredEntries: Array<{ docId: string; item: Record<string, unknown> }>,
  storageKey: string
): void {
  if (expiredEntries.length === 0) return;
  if (currentSyncScope.role !== 'teacher' && currentSyncScope.role !== 'management') return;

  const pending = expiredEntries.filter((e) => !cleanedHomeworkDocIds.has(e.docId));
  if (pending.length === 0) return;
  if (hwAutoCleanupRunning || hwAutoCleanupTimer) return;

  const batch = pending.slice(0, HW_CLEANUP_BATCH_LIMIT);
  // Schedule outside onSnapshot callback to respect Firestore write discipline
  hwAutoCleanupTimer = setTimeout(() => {
    hwAutoCleanupTimer = null;
    if (hwAutoCleanupRunning) return;
    hwAutoCleanupRunning = true;

    void (async () => {
      try {
        for (const entry of batch) {
          cleanedHomeworkDocIds.add(entry.docId);
          const photoFileId = String(entry.item.photoFileId || '').trim();
          const pdfFileId = String(entry.item.pdfFileId || '').trim();

          if (photoFileId) {
            await deleteCloudFile(photoFileId);
          }
          if (pdfFileId) {
            await deleteCloudFile(pdfFileId);
          }

          const safeId = toSafeId(entry.docId);
          try {
            await deleteDoc(doc(db, 'homework', safeId));
            if (safeId !== entry.docId) {
              await deleteDoc(doc(db, 'homework', entry.docId)).catch(() => undefined);
            }
            const prevMap = lastSyncedArrayDocs.get(storageKey);
            if (prevMap) {
              prevMap.delete(safeId);
              prevMap.delete(entry.docId);
            }
          } catch (err) {
            console.warn('30-day homework auto-cleanup skipped doc:', entry.docId, err);
          }
        }
      } finally {
        hwAutoCleanupRunning = false;
      }
    })();
  }, 2000);
}

function stripTeacherPassword(item: Record<string, unknown>): Record<string, unknown> {
  return { ...item, password: '' };
}

function applyArraySnapshot(
  bridge: SvisCloudBridge,
  cfg: (typeof ARRAY_COLLECTION_MAP)[number],
  storageKey: string,
  docs: Array<{ id: string; data: Record<string, unknown> }>,
  stripPasswords = false
): void {
  if (hasPendingWrite(storageKey)) return;
  const items: Record<string, unknown>[] = [];
  const docJsonMap = new Map<string, string>();
  const expiredHomework: Array<{ docId: string; item: Record<string, unknown> }> = [];

  docs.forEach((entry, idx) => {
    const clean = cfg.sanitize(entry.data, idx);
    if (cfg.bridgeKey === 'HOMEWORK' && isHomeworkOlderThanRetention(clean)) {
      expiredHomework.push({ docId: entry.id, item: clean });
      return;
    }
    const exposed = stripPasswords && cfg.bridgeKey === 'TEACHERS' ? stripTeacherPassword(clean) : clean;
    items.push(exposed);
    docJsonMap.set(entry.id, canonicalJson(exposed));
  });

  if (cfg.bridgeKey === 'HOMEWORK' && expiredHomework.length > 0) {
    scheduleRollingHomeworkAutoCleanup(expiredHomework, storageKey);
  }

  const prevMap = lastSyncedArrayDocs.get(storageKey);
  if (mapsEqual(prevMap, docJsonMap)) {
    return;
  }
  const sortedItems = sortSnapshotItems(cfg.bridgeKey, items);
  lastSyncedArrayDocs.set(storageKey, docJsonMap);
  bridge.applyCloudSnapshot?.(storageKey, sortedItems);
  bridge.onCloudUpdate?.([storageKey]);
  if (cfg.bridgeKey === 'TEACHERS' || cfg.bridgeKey === 'CALL_LOGS') {
    window.dispatchEvent(new Event('refreshCallingChart'));
  }
}

interface CachedSchoolConfigPayload {
  savedAt: number;
  hasLogoDoc?: boolean;
  subjects?: unknown[];
  classSubjects?: Record<string, unknown>;
  waGroups?: Record<string, unknown>;
  logoUrl?: string;
  logoFileId?: string;
  mgmtPassHash?: string;
}

interface SchoolConfigCacheMeta {
  savedAt: number;
  hasLogo: boolean;
  docCount: number;
}

function extractSchoolConfigPayload(
  snapshot: { forEach: (cb: (docSnap: { id: string; data: () => unknown }) => void) => void }
): CachedSchoolConfigPayload {
  const payload: CachedSchoolConfigPayload = { savedAt: Date.now() };
  snapshot.forEach((docSnap) => {
    const data = docSnap.data() as Record<string, unknown>;
    if (docSnap.id === 'subjects') {
      if (Array.isArray(data.subjects)) payload.subjects = data.subjects;
      if (data.classSubjects && typeof data.classSubjects === 'object' && !Array.isArray(data.classSubjects)) {
        payload.classSubjects = data.classSubjects as Record<string, unknown>;
      }
    } else if (docSnap.id === 'wa_groups' && data.waGroups && typeof data.waGroups === 'object') {
      payload.waGroups = data.waGroups as Record<string, unknown>;
    } else if (docSnap.id === 'logo') {
      payload.hasLogoDoc = true;
      payload.logoUrl = String(data.logoUrl || '');
      payload.logoFileId = String(data.logoFileId || '');
    } else if (docSnap.id === 'mgmt_auth' && typeof data.mgmtPassHash === 'string') {
      payload.mgmtPassHash = data.mgmtPassHash;
    }
  });
  return payload;
}

function applySchoolConfigPayload(
  bridge: SvisCloudBridge,
  payload: CachedSchoolConfigPayload
): void {
  const updatedKeys: string[] = [];
  if (Array.isArray(payload.subjects) && bridge.DB_KEYS.SUBJECTS && !hasPendingWrite(bridge.DB_KEYS.SUBJECTS)) {
    bridge.applyCloudSnapshot?.(bridge.DB_KEYS.SUBJECTS, payload.subjects);
    updatedKeys.push(bridge.DB_KEYS.SUBJECTS);
  }
  if (
    payload.classSubjects &&
    typeof payload.classSubjects === 'object' &&
    !Array.isArray(payload.classSubjects) &&
    bridge.DB_KEYS.CLASS_SUBJECTS &&
    !hasPendingWrite(bridge.DB_KEYS.CLASS_SUBJECTS)
  ) {
    bridge.applyCloudSnapshot?.(bridge.DB_KEYS.CLASS_SUBJECTS, payload.classSubjects);
    updatedKeys.push(bridge.DB_KEYS.CLASS_SUBJECTS);
  }
  if (payload.waGroups && bridge.DB_KEYS.WA_GROUPS && !hasPendingWrite(bridge.DB_KEYS.WA_GROUPS)) {
    bridge.applyCloudSnapshot?.(bridge.DB_KEYS.WA_GROUPS, payload.waGroups);
    updatedKeys.push(bridge.DB_KEYS.WA_GROUPS);
  }
  if (payload.hasLogoDoc && bridge.DB_KEYS.SCHOOL_LOGO && !hasPendingWrite(bridge.DB_KEYS.SCHOOL_LOGO)) {
    const logoUrl = String(payload.logoUrl || '');
    const logoFileId = String(payload.logoFileId || '');
    if (logoUrl) {
      bridge.applyCloudSnapshot?.(bridge.DB_KEYS.SCHOOL_LOGO, logoUrl);
      updatedKeys.push(bridge.DB_KEYS.SCHOOL_LOGO);
    } else if (logoFileId && !isQuotaPaused()) {
      void loadCloudFile(logoFileId)
        .then((loaded) => {
          if (loaded?.dataUrl) {
            bridge.applyCloudSnapshot?.(bridge.DB_KEYS.SCHOOL_LOGO, loaded.dataUrl);
            bridge.onCloudUpdate?.([bridge.DB_KEYS.SCHOOL_LOGO]);
          }
        })
        .catch(() => undefined);
    } else {
      bridge.applyCloudSnapshot?.(bridge.DB_KEYS.SCHOOL_LOGO, '');
      updatedKeys.push(bridge.DB_KEYS.SCHOOL_LOGO);
    }
  }
  if (typeof payload.mgmtPassHash === 'string' && payload.mgmtPassHash && bridge.DB_KEYS.MGMT_PASS_HASH) {
    if (!hasPendingWrite(bridge.DB_KEYS.MGMT_PASS_HASH)) {
      bridge.applyCloudSnapshot?.(bridge.DB_KEYS.MGMT_PASS_HASH, payload.mgmtPassHash);
      updatedKeys.push(bridge.DB_KEYS.MGMT_PASS_HASH);
    }
  }
  if (updatedKeys.length > 0) {
    bridge.onCloudUpdate?.(updatedKeys);
  }
}

async function loadSchoolConfigOnce(bridge: SvisCloudBridge, force = false): Promise<void> {
  const cfgQuery = schoolQuery('school_config', 10);

  // Use Firestore IndexedDB persistent cache during TTL window (stores large logos cleanly without localStorage truncation)
  if (!force) {
    try {
      const raw = localStorage.getItem(SCHOOL_CONFIG_CACHE_KEY);
      if (raw) {
        const meta = JSON.parse(raw) as SchoolConfigCacheMeta;
        if (
          meta &&
          typeof meta.savedAt === 'number' &&
          meta.docCount > 0 &&
          Date.now() - meta.savedAt < SCHOOL_CONFIG_TTL_MS
        ) {
          const cachedSnap = await getDocsFromCache(cfgQuery);
          if (!cachedSnap.empty) {
            const cachedPayload = extractSchoolConfigPayload(cachedSnap);
            const logoOk = !meta.hasLogo || Boolean(cachedPayload.logoUrl || cachedPayload.logoFileId);
            if (logoOk && (cachedPayload.hasLogoDoc || Array.isArray(cachedPayload.subjects))) {
              applySchoolConfigPayload(bridge, cachedPayload);
              return;
            }
          }
        }
      }
    } catch {
      // Fall through to live server fetch
    }
  }

  // If quota is currently paused, attempt read-only IndexedDB cache without stamping fresh TTL metadata
  if (isQuotaPaused()) {
    try {
      const cachedSnap = await getDocsFromCache(cfgQuery);
      if (!cachedSnap.empty) {
        applySchoolConfigPayload(bridge, extractSchoolConfigPayload(cachedSnap));
      }
    } catch {
      // Ignore cache miss during quota pause
    }
    return;
  }

  try {
    const snapshot = await getDocs(cfgQuery);
    if (snapshot.empty) {
      return;
    }
    const payload = extractSchoolConfigPayload(snapshot);
    applySchoolConfigPayload(bridge, payload);

    try {
      const meta: SchoolConfigCacheMeta = {
        savedAt: Date.now(),
        hasLogo: Boolean(payload.logoUrl || payload.logoFileId),
        docCount: snapshot.size,
      };
      localStorage.setItem(SCHOOL_CONFIG_CACHE_KEY, JSON.stringify(meta));
    } catch {
      // Ignore storage quota errors
    }
  } catch (error) {
    if (isQuotaExceededError(error)) {
      notifyQuotaExhaustedOnce();
      try {
        const cachedSnap = await getDocsFromCache(cfgQuery);
        if (!cachedSnap.empty) {
          applySchoolConfigPayload(bridge, extractSchoolConfigPayload(cachedSnap));
        }
      } catch {
        // Ignore cache miss
      }
      return;
    }
    handleCloudReadError(error, OperationType.LIST, 'school_config');
  }
}

function detachDataListeners(): void {
  scopeLoadGeneration++;
  while (dataUnsubscribers.length > 0) {
    const unsub = dataUnsubscribers.pop();
    if (unsub) unsub();
  }
}

async function loadMultiClassArrayOnce(
  bridge: SvisCloudBridge,
  cfg: (typeof ARRAY_COLLECTION_MAP)[number],
  storageKey: string,
  classes: string[],
  gen: number
): Promise<{ hadError: boolean; count: number }> {
  if (gen !== scopeLoadGeneration) return { hadError: false, count: 0 };

  const uniqueClasses = Array.from(new Set(classes.filter(Boolean)));
  if (!cfg.classField || uniqueClasses.length === 0 || uniqueClasses.length > 6) {
    try {
      const snapshot = await getDocsQuotaSafe(schoolQuery(cfg.colName, cfg.mgmtLimit));
      if (gen !== scopeLoadGeneration) return { hadError: false, count: 0 };
      const docs: Array<{ id: string; data: Record<string, unknown> }> = [];
      snapshot.forEach((docSnap) => {
        docs.push({ id: docSnap.id, data: docSnap.data() as Record<string, unknown> });
      });
      applyArraySnapshot(bridge, cfg, storageKey, docs);
      return { hadError: false, count: docs.length };
    } catch (error) {
      handleCloudReadError(error, OperationType.LIST, cfg.colName);
      return { hadError: true, count: 0 };
    }
  }

  let hadError = false;
  const mergedById = new Map<string, Record<string, unknown>>();
  for (const cls of uniqueClasses) {
    if (gen !== scopeLoadGeneration) return { hadError, count: mergedById.size };
    try {
      const q = query(
        collection(db, cfg.colName),
        where('schoolId', '==', SCHOOL_ID),
        where(cfg.classField, '==', cls),
        limit(cfg.perClassLimit)
      );
      const snapshot = await getDocsQuotaSafe(q);
      if (gen !== scopeLoadGeneration) return { hadError, count: mergedById.size };
      snapshot.forEach((docSnap) => {
        mergedById.set(docSnap.id, docSnap.data() as Record<string, unknown>);
      });
    } catch (error) {
      hadError = true;
      handleCloudReadError(error, OperationType.LIST, cfg.colName);
    }
  }

  if (gen !== scopeLoadGeneration) return { hadError, count: mergedById.size };
  const mergedDocs = Array.from(mergedById.entries()).map(([id, data]) => ({ id, data }));
  if (mergedDocs.length > 0 || !isQuotaPaused()) {
    applyArraySnapshot(bridge, cfg, storageKey, mergedDocs);
  }
  return { hadError, count: mergedDocs.length };
}

async function loadMultiClassAttendanceOnce(
  bridge: SvisCloudBridge,
  attStorageKey: string,
  classes: string[],
  gen: number
): Promise<{ hadError: boolean; count: number }> {
  if (gen !== scopeLoadGeneration) return { hadError: false, count: 0 };

  const uniqueClasses = Array.from(new Set(classes.filter(Boolean)));
  const attMap: Record<string, Record<string, unknown>> = {};
  const nextAttJson = new Map<string, string>();
  let hadError = false;

  if (uniqueClasses.length === 0 || uniqueClasses.length > 6) {
    try {
      const snapshot = await getDocsQuotaSafe(schoolQuery('attendance_days', 180));
      if (gen !== scopeLoadGeneration || hasPendingWrite(attStorageKey)) {
        return { hadError: false, count: 0 };
      }
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as Record<string, unknown>;
        const originalKey = String(data.key || docSnap.id);
        const clean = sanitizeAttendanceDay(originalKey, data);
        attMap[originalKey] = clean;
        nextAttJson.set(docSnap.id, canonicalJson(clean));
      });
    } catch (error) {
      handleCloudReadError(error, OperationType.LIST, 'attendance_days');
      return { hadError: true, count: 0 };
    }
  } else {
    for (const cls of uniqueClasses) {
      if (gen !== scopeLoadGeneration) return { hadError, count: nextAttJson.size };
      try {
        const q = query(
          collection(db, 'attendance_days'),
          where('schoolId', '==', SCHOOL_ID),
          where('targetClass', '==', cls),
          limit(60)
        );
        const snapshot = await getDocsQuotaSafe(q);
        if (gen !== scopeLoadGeneration) return { hadError, count: nextAttJson.size };
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as Record<string, unknown>;
          const originalKey = String(data.key || docSnap.id);
          const clean = sanitizeAttendanceDay(originalKey, data);
          attMap[originalKey] = clean;
          nextAttJson.set(docSnap.id, canonicalJson(clean));
        });
      } catch (error) {
        hadError = true;
        handleCloudReadError(error, OperationType.LIST, 'attendance_days');
      }
    }
  }

  if (gen !== scopeLoadGeneration || hasPendingWrite(attStorageKey)) {
    return { hadError, count: nextAttJson.size };
  }
  if (nextAttJson.size === 0 && isQuotaPaused()) {
    return { hadError: true, count: 0 };
  }
  if (mapsEqual(lastSyncedAttDocs, nextAttJson)) {
    return { hadError, count: nextAttJson.size };
  }
  lastSyncedAttDocs.clear();
  for (const [k, v] of nextAttJson.entries()) lastSyncedAttDocs.set(k, v);
  bridge.applyCloudSnapshot?.(attStorageKey, attMap);
  bridge.onCloudUpdate?.([attStorageKey]);
  return { hadError, count: nextAttJson.size };
}

async function attachListenersForScope(
  bridge: SvisCloudBridge,
  scope: SvisSyncScope,
  forceServer = false
): Promise<void> {
  const scopeSig = scopeToSignature(scope);
  // Management ALWAYS fetches fresh complete collections from Firestore server so admin never sees partial IndexedDB cache!
  const allowCacheFirst = scope.role === 'student' || scope.role === 'teacher';
  const lastTs = allowCacheFirst ? getScopeLastSyncTs(scopeSig) : 0;
  let useCacheFirst =
    !forceServer && allowCacheFirst && lastTs > 0 && Date.now() - lastTs < STUDENT_TEACHER_CACHE_TTL_MS;

  inFlightScopeSignature = scopeSig;
  preferLocalCacheForActiveLoad = useCacheFirst;
  try {
    let result = await runScopedDataLoad(bridge, scope);

    // If cache-first yielded empty or errored (e.g., partial/cleared cache), retry immediately against live server
    if (useCacheFirst && !isQuotaPaused() && (result.hadError || result.totalDocs === 0)) {
      useCacheFirst = false;
      preferLocalCacheForActiveLoad = false;
      result = await runScopedDataLoad(bridge, scope);
    }

    if (scope.role === 'none') {
      lastLoadedScopeSignature = 'none';
    } else if (!isQuotaPaused() && !result.hadError) {
      lastLoadedScopeSignature = scopeSig;
      if (!useCacheFirst && allowCacheFirst && result.totalDocs > 0) {
        markScopeSyncedNow(scopeSig);
      }
      bridge.onSyncStatusChange?.('synced');
    }
  } finally {
    preferLocalCacheForActiveLoad = false;
    if (inFlightScopeSignature === scopeSig) {
      inFlightScopeSignature = '';
    }
  }
}

async function runScopedDataLoad(
  bridge: SvisCloudBridge,
  scope: SvisSyncScope
): Promise<{ hadError: boolean; totalDocs: number }> {
  detachDataListeners();
  const gen = scopeLoadGeneration;
  lastSyncedArrayDocs.clear();
  lastSyncedAttDocs.clear();
  bridge.clearSensitiveSnapshots?.();

  if (scope.role === 'none') {
    return { hadError: false, totalDocs: 0 };
  }

  let hadError = false;
  let totalDocs = 0;
  const cfgByKey = new Map(ARRAY_COLLECTION_MAP.map((c) => [c.bridgeKey, c]));

  if (scope.role === 'student') {
    const studCfg = cfgByKey.get('STUDENTS')!;
    const studStorageKey = bridge.DB_KEYS.STUDENTS;
    if (studStorageKey && scope.studentId) {
      try {
        const docSnap = await getDocQuotaSafe(doc(db, 'students', toSafeId(scope.studentId)));
        if (gen !== scopeLoadGeneration) return { hadError, totalDocs };
        if (!preferLocalCacheForActiveLoad && !isQuotaPaused()) {
          window.__svisMissingStudentId = docSnap.exists() ? '' : scope.studentId;
        }
        const docs = docSnap.exists()
          ? [{ id: docSnap.id, data: docSnap.data() as Record<string, unknown> }]
          : [];
        totalDocs += docs.length;
        applyArraySnapshot(bridge, studCfg, studStorageKey, docs);
      } catch (error) {
        hadError = true;
        handleCloudReadError(error, OperationType.GET, `students/${scope.studentId}`);
      }
    }
    if (gen !== scopeLoadGeneration) return { hadError, totalDocs };

    const tasks: Array<Promise<{ hadError: boolean; count: number }>> = [];

    for (const bk of ['HOMEWORK', 'LESSON_PLANS', 'SYLLABUS']) {
      const cfg = cfgByKey.get(bk);
      const storageKey = bridge.DB_KEYS[bk];
      if (cfg && storageKey) {
        tasks.push(loadMultiClassArrayOnce(bridge, cfg, storageKey, [scope.studentClass], gen));
      }
    }

    if (bridge.DB_KEYS.ATTENDANCE) {
      tasks.push(loadMultiClassAttendanceOnce(bridge, bridge.DB_KEYS.ATTENDANCE, [scope.studentClass], gen));
    }

    const ptCfg = cfgByKey.get('PT_NOTES')!;
    const ptStorageKey = bridge.DB_KEYS.PT_NOTES;
    if (ptStorageKey && scope.studentId) {
      tasks.push(
        (async () => {
          if (gen !== scopeLoadGeneration) return { hadError: false, count: 0 };
          try {
            const snapshot = await getDocsQuotaSafe(
              query(
                collection(db, 'parent_teacher_notes'),
                where('schoolId', '==', SCHOOL_ID),
                where('studentId', '==', scope.studentId),
                limit(30)
              )
            );
            if (gen !== scopeLoadGeneration) return { hadError: false, count: 0 };
            const docs: Array<{ id: string; data: Record<string, unknown> }> = [];
            snapshot.forEach((docSnap) => {
              docs.push({ id: docSnap.id, data: docSnap.data() as Record<string, unknown> });
            });
            applyArraySnapshot(bridge, ptCfg, ptStorageKey, docs);
            return { hadError: false, count: docs.length };
          } catch (error) {
            handleCloudReadError(error, OperationType.LIST, 'parent_teacher_notes');
            return { hadError: true, count: 0 };
          }
        })()
      );
    }

    const tchCfg = cfgByKey.get('TEACHERS')!;
    const tchStorageKey = bridge.DB_KEYS.TEACHERS;
    if (tchStorageKey) {
      tasks.push(
        (async () => {
          if (gen !== scopeLoadGeneration) return { hadError: false, count: 0 };
          try {
            const snapshot = await getDocsQuotaSafe(
              query(collection(db, 'teachers'), where('schoolId', '==', SCHOOL_ID), limit(60))
            );
            if (gen !== scopeLoadGeneration) return { hadError: false, count: 0 };
            const docs: Array<{ id: string; data: Record<string, unknown> }> = [];
            snapshot.forEach((docSnap) => {
              const d = docSnap.data() as Record<string, unknown>;
              if (d.status !== 'deleted') {
                docs.push({ id: docSnap.id, data: { ...d, password: '' } });
              }
            });
            applyArraySnapshot(bridge, tchCfg, tchStorageKey, docs, true);
            return { hadError: false, count: docs.length };
          } catch (error) {
            handleCloudReadError(error, OperationType.LIST, 'teachers');
            return { hadError: true, count: 0 };
          }
        })()
      );
    }

    if (bridge.DB_KEYS.CALL_LOGS) {
      bridge.applyCloudSnapshot?.(bridge.DB_KEYS.CALL_LOGS, []);
    }

    const results = await Promise.all(tasks);
    for (const r of results) {
      if (r.hadError) hadError = true;
      totalDocs += r.count;
    }
    return { hadError, totalDocs };
  }

  if (scope.role === 'teacher') {
    const tchCfg = cfgByKey.get('TEACHERS')!;
    const tchStorageKey = bridge.DB_KEYS.TEACHERS;
    if (tchStorageKey && scope.teacherId) {
      try {
        const docSnap = await getDocQuotaSafe(doc(db, 'teachers', toSafeId(scope.teacherId)));
        if (gen !== scopeLoadGeneration) return { hadError, totalDocs };
        if (!preferLocalCacheForActiveLoad && !isQuotaPaused()) {
          window.__svisMissingTeacherId = docSnap.exists() ? '' : scope.teacherId;
        }
        const docs = docSnap.exists()
          ? [{ id: docSnap.id, data: { ...(docSnap.data() as Record<string, unknown>), password: '' } }]
          : [];
        totalDocs += docs.length;
        applyArraySnapshot(bridge, tchCfg, tchStorageKey, docs, true);
      } catch (error) {
        hadError = true;
        handleCloudReadError(error, OperationType.GET, `teachers/${scope.teacherId}`);
      }
    }
    if (gen !== scopeLoadGeneration) return { hadError, totalDocs };

    const classes = Array.isArray(scope.assignedClasses) ? scope.assignedClasses : [];
    const tasks: Array<Promise<{ hadError: boolean; count: number }>> = [];
    for (const bk of ['STUDENTS', 'HOMEWORK', 'LESSON_PLANS', 'SYLLABUS', 'CALL_LOGS', 'PT_NOTES']) {
      const cfg = cfgByKey.get(bk);
      const storageKey = bridge.DB_KEYS[bk];
      if (cfg && storageKey) {
        tasks.push(loadMultiClassArrayOnce(bridge, cfg, storageKey, classes, gen));
      }
    }
    if (bridge.DB_KEYS.ATTENDANCE) {
      tasks.push(loadMultiClassAttendanceOnce(bridge, bridge.DB_KEYS.ATTENDANCE, classes, gen));
    }
    const results = await Promise.all(tasks);
    for (const r of results) {
      if (r.hadError) hadError = true;
      totalDocs += r.count;
    }
    return { hadError, totalDocs };
  }

  // scope.role === 'management' (fresh server reads — complete teachers, students, homework, etc.)
  const mgmtTasks: Array<Promise<{ hadError: boolean; count: number }>> = [];
  for (const cfg of ARRAY_COLLECTION_MAP) {
    const storageKey = bridge.DB_KEYS[cfg.bridgeKey];
    if (!storageKey) continue;
    mgmtTasks.push(
      (async () => {
        if (gen !== scopeLoadGeneration) return { hadError: false, count: 0 };
        try {
          const snapshot = await getDocsQuotaSafe(schoolQuery(cfg.colName, cfg.mgmtLimit));
          if (gen !== scopeLoadGeneration) return { hadError: false, count: 0 };
          const docs: Array<{ id: string; data: Record<string, unknown> }> = [];
          snapshot.forEach((docSnap) => {
            docs.push({ id: docSnap.id, data: docSnap.data() as Record<string, unknown> });
          });
          applyArraySnapshot(bridge, cfg, storageKey, docs, false);
          return { hadError: false, count: docs.length };
        } catch (error) {
          handleCloudReadError(error, OperationType.LIST, cfg.colName);
          return { hadError: true, count: 0 };
        }
      })()
    );
  }

  const attStorageKey = bridge.DB_KEYS.ATTENDANCE;
  if (attStorageKey) {
    mgmtTasks.push(loadMultiClassAttendanceOnce(bridge, attStorageKey, [], gen));
  }

  const results = await Promise.all(mgmtTasks);
  for (const r of results) {
    if (r.hadError) hadError = true;
    totalDocs += r.count;
  }
  return { hadError, totalDocs };
}

function setSyncScope(scope: SvisSyncScope): void {
  const sig = scopeToSignature(scope);
  if (
    sig === currentScopeSignature &&
    isBootstrapped &&
    (sig === lastLoadedScopeSignature || sig === inFlightScopeSignature)
  ) {
    return;
  }
  currentSyncScope = scope;
  currentScopeSignature = sig;
  const bridge = window.__SVIS_BRIDGE;
  if (!bridge || !isBootstrapped) return;
  void attachListenersForScope(bridge, scope);
}

// Targeted Server-Side Login Verifiers (Never download bulk student/teacher lists before sign-in!)
async function verifyStudentLoginInCloud(
  studentClass: string,
  section: string,
  dob: string
): Promise<Record<string, unknown> | null> {
  const cleanClass = clampReqStr(studentClass, 1, 30, '');
  const hasSections = SECTIONED_CLASSES.has(cleanClass);
  const cleanSection = hasSections
    ? (normSection(section) === 'Section B' ? 'Section B' : 'Section A')
    : 'Section A';
  const cleanDob = String(dob || '').replace(/\D/g, '');
  if (!cleanClass || cleanDob.length !== 8) return null;

  try {
    const q = hasSections
      ? query(
          collection(db, 'students'),
          where('schoolId', '==', SCHOOL_ID),
          where('studentClass', '==', cleanClass),
          where('section', '==', cleanSection),
          where('dob', '==', cleanDob),
          limit(5)
        )
      : query(
          collection(db, 'students'),
          where('schoolId', '==', SCHOOL_ID),
          where('studentClass', '==', cleanClass),
          where('dob', '==', cleanDob),
          limit(5)
        );
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const first = snap.docs[0];
    const clean = sanitizeStudent({ id: first.id, ...(first.data() as Record<string, unknown>) }, 0);
    if (!hasSections) {
      clean.section = 'Section A';
    }
    return clean;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'students');
  }
}

async function verifyTeacherLoginInCloud(
  teacherId: string,
  password: string
): Promise<
  | { ok: true; teacher: Record<string, unknown> }
  | { ok: false; deleted?: boolean; name?: string; deletedAt?: string }
> {
  const rawId = String(teacherId || '').trim();
  const rawPwd = String(password || '').trim();
  if (!rawId || !rawPwd) return { ok: false };

  const candidates = Array.from(new Set([toSafeId(rawId.toUpperCase()), toSafeId(rawId)]));
  for (const docId of candidates) {
    try {
      const snap = await getDoc(doc(db, 'teachers', docId));
      if (!snap.exists()) continue;
      const data = snap.data() as Record<string, unknown>;
      if (String(data.schoolId || '') !== SCHOOL_ID) continue;
      if (String(data.password || '') !== rawPwd) {
        return { ok: false };
      }
      if (data.status === 'deleted') {
        return {
          ok: false,
          deleted: true,
          name: String(data.name || ''),
          deletedAt: String(data.deletedAt || ''),
        };
      }
      const clean = sanitizeTeacher({ id: snap.id, ...data }, 0);
      return { ok: true, teacher: stripTeacherPassword(clean) };
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `teachers/${docId}`);
    }
  }
  return { ok: false };
}

function resolveInitialScopeFromStorage(bridge: SvisCloudBridge): SvisSyncScope {
  try {
    // Always start in Student Portal scope on app launch (Teacher/Management activate only when unlocked)
    const studentRaw = localStorage.getItem(bridge.DB_KEYS.STUDENT_SESSION);
    if (!studentRaw) return { role: 'none' };
    const parsed = JSON.parse(studentRaw);
    if (parsed && typeof parsed.id === 'string' && parsed.id && parsed.studentClass) {
      return {
        role: 'student',
        studentId: parsed.id,
        studentClass: String(parsed.studentClass),
        section: normSection(parsed.section),
      };
    }
    return { role: 'none' };
  } catch {
    return { role: 'none' };
  }
}

// Refresh scoped data cleanly on explicit user refresh or long sleep (quota-safe)
async function forceRefreshFromCloud(force = false): Promise<void> {
  const bridge = window.__SVIS_BRIDGE;
  if (!bridge || !isBootstrapped) return;
  if (activeRefreshPromise) return activeRefreshPromise;
  if (isQuotaPaused() && !force) return;

  const now = Date.now();
  if (!force && lastForceRefreshAt > 0 && now - lastForceRefreshAt < 300_000) {
    return;
  }
  lastForceRefreshAt = now;
  if (force) {
    quotaExhausted = false;
    quotaExhaustedUntil = 0;
    quotaExhaustedNotified = false;
    lastLoadedScopeSignature = '';
    clearCachedSchoolConfig();
    invalidateAllScopeSyncTimestamps();
  }

  activeRefreshPromise = (async () => {
    try {
      await loadSchoolConfigOnce(bridge, force);
      await attachListenersForScope(bridge, currentSyncScope, force);
      if (!isQuotaPaused()) {
        bridge.onSyncStatusChange?.('synced');
      }
    } catch (err) {
      console.warn('Cloud foreground refresh warning:', err);
    } finally {
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}

function isWriteAllowedForScope(bridge: SvisCloudBridge, key: string): boolean {
  if (currentSyncScope.role === 'management') return true;
  if (currentSyncScope.role === 'none') return false;
  if (currentSyncScope.role === 'student') {
    return key === bridge.DB_KEYS.PT_NOTES;
  }
  // role === 'teacher'
  const blockedForTeacher = new Set([
    bridge.DB_KEYS.TEACHERS,
    bridge.DB_KEYS.SCHOOL_LOGO,
    bridge.DB_KEYS.MGMT_PASS_HASH,
  ]);
  return !blockedForTeacher.has(key);
}

async function performSyncKeyToCloud(key: string, val: unknown): Promise<void> {
  await bootstrapReadyPromise;
  const bridge = window.__SVIS_BRIDGE;
  if (!bridge) return;

  if (!isWriteAllowedForScope(bridge, key)) {
    console.warn('Blocked unauthorized write for current portal scope:', key);
    return;
  }

  beginPendingWrite(key);
  try {
    // Check array collections (atomic single batch diff!)
    for (const cfg of ARRAY_COLLECTION_MAP) {
      if (bridge.DB_KEYS[cfg.bridgeKey] === key) {
        let list = Array.isArray(val) ? (val as Array<Record<string, unknown>>) : [];
        if (currentSyncScope.role === 'student' && cfg.bridgeKey === 'PT_NOTES') {
          const ownId = currentSyncScope.studentId;
          list = list.filter((item) => String(item.studentId || '') === ownId);
        }
        const prevMap = lastSyncedArrayDocs.get(key) || new Map<string, string>();
        const nextMap = new Map<string, string>();
        const cleanById = new Map<string, Record<string, unknown>>();

        list.forEach((raw, idx) => {
          const clean = cfg.sanitize(raw, idx);
          const docId = String(clean.id);
          cleanById.set(docId, clean);
          nextMap.set(docId, canonicalJson(clean));
        });

        const batchOps: Array<{ type: 'set' | 'delete'; docId: string; data?: Record<string, unknown> }> = [];

        for (const [docId, clean] of cleanById.entries()) {
          const nextJson = nextMap.get(docId)!;
          if (prevMap.get(docId) !== nextJson) {
            batchOps.push({ type: 'set', docId, data: clean });
          }
        }

        const deletedInThisBatch = new Set<string>();
        if (isBootstrapped) {
          for (const oldId of prevMap.keys()) {
            if (!nextMap.has(oldId)) {
              batchOps.push({ type: 'delete', docId: oldId });
              deletedInThisBatch.add(oldId);
            }
          }
        }

        for (let i = 0; i < batchOps.length; i += 350) {
          const chunk = batchOps.slice(i, i + 350);
          const batch = writeBatch(db);
          for (const op of chunk) {
            const ref = doc(db, cfg.colName, op.docId);
            if (op.type === 'set' && op.data) {
              batch.set(ref, op.data);
            } else {
              batch.delete(ref);
            }
          }
          try {
            await batch.commit();
          } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, cfg.colName);
          }
        }

        if (deletedInThisBatch.size > 0) {
          const existingDeleted = recentlyBatchDeletedByKey.get(key) || new Set<string>();
          deletedInThisBatch.forEach((id) => existingDeleted.add(id));
          recentlyBatchDeletedByKey.set(key, existingDeleted);
        }

        lastSyncedArrayDocs.set(key, nextMap);
        return;
      }
    }

    // Attendance map sync (atomic batch diff!)
    if (bridge.DB_KEYS.ATTENDANCE === key) {
      const mapObj = val && typeof val === 'object' ? (val as Record<string, Record<string, unknown>>) : {};
      const nextMap = new Map<string, string>();
      const batchOps: Array<{ type: 'set' | 'delete'; docId: string; data?: Record<string, unknown> }> = [];

      for (const [origKey, rawDay] of Object.entries(mapObj)) {
        const docId = toSafeId(origKey, 'att');
        const clean = sanitizeAttendanceDay(origKey, rawDay);
        const nextJson = canonicalJson(clean);
        nextMap.set(docId, nextJson);
        if (lastSyncedAttDocs.get(docId) !== nextJson) {
          batchOps.push({ type: 'set', docId, data: clean });
        }
      }

      if (isBootstrapped) {
        for (const oldDocId of lastSyncedAttDocs.keys()) {
          if (!nextMap.has(oldDocId)) {
            batchOps.push({ type: 'delete', docId: oldDocId });
          }
        }
      }

      for (let i = 0; i < batchOps.length; i += 350) {
        const chunk = batchOps.slice(i, i + 350);
        const batch = writeBatch(db);
        for (const op of chunk) {
          const ref = doc(db, 'attendance_days', op.docId);
          if (op.type === 'set' && op.data) {
            batch.set(ref, op.data);
          } else {
            batch.delete(ref);
          }
        }
        try {
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, 'attendance_days');
        }
      }

      lastSyncedAttDocs.clear();
      for (const [k, v] of nextMap.entries()) lastSyncedAttDocs.set(k, v);
      return;
    }

    // School Config sync (Subjects, Per-Class Subjects, WA Groups, Logo)
    if (bridge.DB_KEYS.CLASS_SUBJECTS && bridge.DB_KEYS.CLASS_SUBJECTS === key) {
      const rawMap = val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : {};
      const cleanMap: Record<string, string[]> = {};
      const unionSet = new Set<string>();
      for (const [clsKey, listVal] of Object.entries(rawMap).slice(0, 30)) {
        const cleanCls = clampStr(clsKey, 60);
        if (!cleanCls) continue;
        const arr = Array.isArray(listVal)
          ? (listVal as unknown[])
              .map((s) => clampStr(s, 100))
              .filter(Boolean)
              .slice(0, 40)
          : [];
        cleanMap[cleanCls] = Array.from(new Set(arr));
        cleanMap[cleanCls].forEach((s) => unionSet.add(s));
      }
      const unionSubjects = Array.from(unionSet).slice(0, 100);
      try {
        await setDoc(doc(db, 'school_config', 'subjects'), {
          configKey: 'subjects',
          schoolId: SCHOOL_ID,
          subjects: unionSubjects,
          classSubjects: cleanMap,
          updatedAt: new Date().toISOString(),
        });
        clearCachedSchoolConfig();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'school_config/subjects');
      }
      return;
    }

    if (bridge.DB_KEYS.SUBJECTS === key) {
      const subjects = Array.isArray(val) ? (val as unknown[]).slice(0, 100).map((s) => clampStr(s, 100)) : [];
      try {
        await setDoc(
          doc(db, 'school_config', 'subjects'),
          {
            configKey: 'subjects',
            schoolId: SCHOOL_ID,
            subjects,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
        clearCachedSchoolConfig();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'school_config/subjects');
      }
      return;
    }

    if (bridge.DB_KEYS.WA_GROUPS === key) {
      const rawMap = val && typeof val === 'object' ? (val as Record<string, unknown>) : {};
      const cleanMap: Record<string, string> = {};
      for (const [k, v] of Object.entries(rawMap).slice(0, 100)) {
        cleanMap[clampStr(k, 80)] = clampStr(v, 300);
      }
      try {
        await setDoc(doc(db, 'school_config', 'wa_groups'), {
          configKey: 'wa_groups',
          schoolId: SCHOOL_ID,
          waGroups: cleanMap,
          updatedAt: new Date().toISOString(),
        });
        clearCachedSchoolConfig();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'school_config/wa_groups');
      }
      return;
    }

    if (bridge.DB_KEYS.SCHOOL_LOGO === key) {
      const rawLogo = String(val || '');
      try {
        if (!rawLogo) {
          await setDoc(doc(db, 'school_config', 'logo'), {
            configKey: 'logo',
            schoolId: SCHOOL_ID,
            logoUrl: '',
            logoFileId: '',
            updatedAt: new Date().toISOString(),
          });
        } else if (rawLogo.length <= 550000) {
          await setDoc(doc(db, 'school_config', 'logo'), {
            configKey: 'logo',
            schoolId: SCHOOL_ID,
            logoUrl: rawLogo,
            logoFileId: '',
            updatedAt: new Date().toISOString(),
          });
        } else {
          const uploaded = await uploadCloudFile(rawLogo, 'school-logo.png', 'image/png', 'Management');
          await setDoc(doc(db, 'school_config', 'logo'), {
            configKey: 'logo',
            schoolId: SCHOOL_ID,
            logoUrl: '',
            logoFileId: uploaded.fileId,
            updatedAt: new Date().toISOString(),
          });
        }
        clearCachedSchoolConfig();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'school_config/logo');
      }
      return;
    }

    if (bridge.DB_KEYS.MGMT_PASS_HASH === key) {
      const mgmtPassHash = clampReqStr(val, 32, 128, '');
      if (!mgmtPassHash) return;
      try {
        await setDoc(doc(db, 'school_config', 'mgmt_auth'), {
          configKey: 'mgmt_auth',
          schoolId: SCHOOL_ID,
          mgmtPassHash,
          updatedAt: new Date().toISOString(),
        });
        clearCachedSchoolConfig();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'school_config/mgmt_auth');
      }
    }
  } finally {
    endPendingWrite(key);
    invalidateAllScopeSyncTimestamps();
  }
}

function enqueueSyncKeyToCloud(key: string, val: unknown): Promise<void> {
  // Deep-clone payload at enqueue time so subsequent mutations cannot distort in-flight writes
  const snapshotVal =
    val && typeof val === 'object' ? JSON.parse(JSON.stringify(val)) : val;
  const prev = syncQueuesByKey.get(key) || Promise.resolve();
  const next = prev
    .catch(() => undefined)
    .then(() => performSyncKeyToCloud(key, snapshotVal))
    .catch((err) => {
      console.error('Cloud sync failed for key:', key, err);
      window.__SVIS_BRIDGE?.onSyncStatusChange?.('error');
    });
  syncQueuesByKey.set(key, next);
  return next;
}

async function performDeleteCloudDoc(colName: string, docId: string, storageKey?: string): Promise<void> {
  if (!colName || !docId) return;
  await bootstrapReadyPromise;
  const safeId = toSafeId(docId);

  if (storageKey) {
    const recentlyDeleted = recentlyBatchDeletedByKey.get(storageKey);
    if (recentlyDeleted && (recentlyDeleted.has(safeId) || recentlyDeleted.has(docId))) {
      recentlyDeleted.delete(safeId);
      recentlyDeleted.delete(docId);
      return;
    }
    beginPendingWrite(storageKey);
  }
  try {
    const ref = doc(db, colName, safeId);
    await deleteDoc(ref);
    if (safeId !== docId) {
      try {
        await deleteDoc(doc(db, colName, docId));
      } catch {
        // Ignore if raw docId did not exist
      }
    }
    if (storageKey) {
      const prevMap = lastSyncedArrayDocs.get(storageKey);
      if (prevMap) {
        prevMap.delete(safeId);
        prevMap.delete(docId);
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${colName}/${safeId}`);
  } finally {
    if (storageKey) {
      endPendingWrite(storageKey);
    }
  }
}

function deleteCloudDoc(colName: string, docId: string, storageKey?: string): Promise<void> {
  if (!storageKey) {
    return performDeleteCloudDoc(colName, docId);
  }
  const prev = syncQueuesByKey.get(storageKey) || Promise.resolve();
  const next = prev
    .catch(() => undefined)
    .then(() => performDeleteCloudDoc(colName, docId, storageKey))
    .catch((err) => {
      console.error('Cloud doc delete failed:', colName, docId, err);
    });
  syncQueuesByKey.set(storageKey, next);
  return next;
}

window.__svisSyncToCloud = enqueueSyncKeyToCloud;
window.__svisForceRefreshFromCloud = forceRefreshFromCloud;
window.__svisSetSyncScope = setSyncScope;
window.__svisVerifyStudentLogin = verifyStudentLoginInCloud;
window.__svisVerifyTeacherLogin = verifyTeacherLoginInCloud;
window.__svisUploadCloudFile = uploadCloudFile;
window.__svisLoadCloudFile = loadCloudFile;
window.__svisDownloadCloudFile = downloadCloudFile;
window.__svisDeleteCloudFile = deleteCloudFile;
window.__svisDeleteCloudDoc = deleteCloudDoc;

// =============================================================================
// DAILY QUIZ ARENA (7 PM – 11 PM IST) — CLASS-SCOPED FIRESTORE ENGINE
// =============================================================================
function makeDailyQuizDocId(dateKey: string, studentClass: string): string {
  const canonicalClass = getClassSyllabusProfile(studentClass).classLabel;
  return toSafeId(`${dateKey}_${canonicalClass}`, 'quiz');
}

function makeDailyQuizAttemptId(dateKey: string, studentId: string): string {
  return toSafeId(`${dateKey}_${studentId}`, 'attempt');
}

function parseDailyQuizDoc(raw: Record<string, unknown>, fallbackId: string): DailyQuizDoc | null {
  const rawQuestions = Array.isArray(raw.questions) ? raw.questions : [];
  if (rawQuestions.length !== 10) return null;
  const questions: DailyQuizQuestion[] = [];
  for (const item of rawQuestions) {
    if (!item || typeof item !== 'object') return null;
    const rec = item as Record<string, unknown>;
    const opts = Array.isArray(rec.options) ? rec.options.map((o) => String(o || '')) : [];
    const ans = Number(rec.answerIndex);
    if (!rec.q || opts.length !== 4 || !Number.isInteger(ans) || ans < 0 || ans > 3) return null;
    questions.push({
      q: String(rec.q),
      options: [opts[0], opts[1], opts[2], opts[3]],
      answerIndex: ans,
      subject: String(rec.subject || 'General'),
      explanation: String(rec.explanation || ''),
    });
  }
  return {
    id: String(raw.id || fallbackId),
    schoolId: SCHOOL_ID,
    dateKey: String(raw.dateKey || ''),
    studentClass: String(raw.studentClass || ''),
    questions,
    generatedBy: raw.generatedBy === 'ai' ? 'ai' : 'bank',
    createdAt: String(raw.createdAt || ''),
  };
}

function parseDailyQuizAttemptDoc(raw: Record<string, unknown>, fallbackId: string): DailyQuizAttemptDoc {
  const rawAns = Array.isArray(raw.answers) ? raw.answers : [];
  const answers = Array.from({ length: 10 }, (_, i) => {
    const n = Number(rawAns[i]);
    return Number.isInteger(n) && n >= -1 && n <= 3 ? n : -1;
  });
  return {
    id: String(raw.id || fallbackId),
    schoolId: SCHOOL_ID,
    dateKey: String(raw.dateKey || ''),
    studentId: String(raw.studentId || ''),
    studentName: String(raw.studentName || 'Student'),
    studentRoll: String(raw.studentRoll || ''),
    studentClass: String(raw.studentClass || ''),
    section: normSection(raw.section),
    score: Math.max(0, Math.min(10, Math.round(Number(raw.score || 0)))),
    total: 10,
    timeTakenSec: Math.max(1, Math.min(14400, Math.round(Number(raw.timeTakenSec || 1)))),
    answers,
    submittedAt: String(raw.submittedAt || ''),
  };
}

async function getDailyQuizIfExists(dateKey: string, studentClass: string): Promise<DailyQuizDoc | null> {
  await bootstrapReadyPromise;
  const quizId = makeDailyQuizDocId(dateKey, studentClass);
  try {
    const snap = await getDoc(doc(db, 'daily_quizzes', quizId));
    if (!snap.exists()) return null;
    return parseDailyQuizDoc(snap.data() as Record<string, unknown>, quizId);
  } catch (err) {
    console.warn('getDailyQuizIfExists warning:', err);
    return null;
  }
}

async function getOrCreateDailyQuiz(dateKey: string, studentClass: string): Promise<DailyQuizDoc> {
  await bootstrapReadyPromise;
  const canonicalClass = getClassSyllabusProfile(studentClass).classLabel;
  const quizId = makeDailyQuizDocId(dateKey, canonicalClass);
  const quizRef = doc(db, 'daily_quizzes', quizId);

  // 1. Check Firestore first so ALL students of this class get the exact same 10 questions (0 AI calls after 1st student)
  try {
    const existingSnap = await getDoc(quizRef);
    if (existingSnap.exists()) {
      const parsed = parseDailyQuizDoc(existingSnap.data() as Record<string, unknown>, quizId);
      if (parsed) return parsed;
    }
  } catch (err) {
    console.warn('Daily quiz initial read warning:', err);
  }

  // 2. Auto-generate fresh class-exact NCERT/CBSE + GK 10-question quiz via server Gemini API
  let questions: DailyQuizQuestion[] | null = null;
  let generatedBy: 'ai' | 'bank' = 'bank';

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 20000);
    try {
      const resp = await fetch('/api/gemini/daily-quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dateKey, studentClass: canonicalClass }),
        signal: controller.signal,
      });
      if (resp.ok) {
        const json = (await resp.json()) as { ok?: boolean; questions?: DailyQuizQuestion[] };
        if (json.ok && Array.isArray(json.questions) && json.questions.length === 10) {
          questions = json.questions;
          generatedBy = 'ai';
        }
      }
    } finally {
      window.clearTimeout(timer);
    }
  } catch (err) {
    console.warn('Daily quiz AI endpoint fallback triggered:', err);
  }

  if (!questions) {
    questions = getFallbackDailyQuizQuestions(dateKey, canonicalClass);
    generatedBy = 'bank';
  }

  const newDoc: DailyQuizDoc = {
    id: quizId,
    schoolId: SCHOOL_ID,
    dateKey,
    studentClass: canonicalClass,
    questions,
    generatedBy,
    createdAt: new Date().toISOString(),
  };

  // 3. Persist once to Firestore. Because updates are admin-only, if another student created it
  // milliseconds earlier, setDoc rejects cleanly and we re-read the canonical doc!
  try {
    await setDoc(quizRef, newDoc);
    return newDoc;
  } catch {
    try {
      const raceSnap = await getDoc(quizRef);
      if (raceSnap.exists()) {
        const parsed = parseDailyQuizDoc(raceSnap.data() as Record<string, unknown>, quizId);
        if (parsed) return parsed;
      }
    } catch {
      // Fallback to local copy if offline
    }
    return newDoc;
  }
}

async function getStudentAttempt(dateKey: string, studentId: string): Promise<DailyQuizAttemptDoc | null> {
  await bootstrapReadyPromise;
  if (!dateKey || !studentId) return null;
  const attemptId = makeDailyQuizAttemptId(dateKey, studentId);
  try {
    const snap = await getDoc(doc(db, 'daily_quiz_attempts', attemptId));
    if (!snap.exists()) return null;
    return parseDailyQuizAttemptDoc(snap.data() as Record<string, unknown>, attemptId);
  } catch (err) {
    console.warn('getStudentAttempt warning:', err);
    return null;
  }
}

async function submitDailyQuizAttempt(payload: {
  dateKey: string;
  studentId: string;
  studentName: string;
  studentRoll: string;
  studentClass: string;
  section: string;
  score: number;
  timeTakenSec: number;
  answers: number[];
}): Promise<DailyQuizAttemptDoc> {
  await bootstrapReadyPromise;
  const safeDateKey = /^\d{4}-\d{2}-\d{2}$/.test(String(payload.dateKey || '').trim())
    ? String(payload.dateKey).trim()
    : new Date().toISOString().slice(0, 10);
  const safeStudentId = toSafeId(payload.studentId, 'stud');
  const attemptId = makeDailyQuizAttemptId(safeDateKey, safeStudentId);
  const canonicalClass = getClassSyllabusProfile(payload.studentClass).classLabel;
  const normalizedSection = SECTIONED_CLASSES.has(canonicalClass) ? normSection(payload.section) : 'Section A';
  const cleanAnswers = Array.from({ length: 10 }, (_, i) => {
    const n = Number(payload.answers?.[i]);
    return Number.isInteger(n) && n >= -1 && n <= 3 ? n : -1;
  });

  const attemptDoc: DailyQuizAttemptDoc = {
    id: attemptId,
    schoolId: SCHOOL_ID,
    dateKey: safeDateKey,
    studentId: safeStudentId,
    studentName: clampReqStr(payload.studentName, 1, 120, 'Student'),
    studentRoll: clampStr(payload.studentRoll, 40),
    studentClass: canonicalClass,
    section: normalizedSection,
    score: Math.max(0, Math.min(10, Math.round(Number(payload.score || 0)))),
    total: 10,
    timeTakenSec: Math.max(1, Math.min(14400, Math.round(Number(payload.timeTakenSec || 1)))),
    answers: cleanAnswers,
    submittedAt: new Date().toISOString(),
  };

  const ref = doc(db, 'daily_quiz_attempts', attemptId);
  // Check if student already submitted today (1 official attempt per day)
  const existingSnap = await getDoc(ref);
  if (existingSnap.exists()) {
    return parseDailyQuizAttemptDoc(existingSnap.data() as Record<string, unknown>, attemptId);
  }

  try {
    await setDoc(ref, attemptDoc);
    return attemptDoc;
  } catch (err) {
    // Handle rare concurrent double-click race gracefully
    const raceSnap = await getDoc(ref).catch(() => null);
    if (raceSnap && raceSnap.exists()) {
      return parseDailyQuizAttemptDoc(raceSnap.data() as Record<string, unknown>, attemptId);
    }
    handleFirestoreError(err, OperationType.CREATE, `daily_quiz_attempts/${attemptId}`);
  }
}

async function fetchClassQuizAttemptsForDate(
  dateKey: string,
  studentClass: string,
  section: string
): Promise<DailyQuizAttemptDoc[]> {
  await bootstrapReadyPromise;
  if (quotaExhausted) return [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || '').trim())) return [];
  const canonicalClass = getClassSyllabusProfile(studentClass).classLabel;
  const isSectioned = SECTIONED_CLASSES.has(canonicalClass);
  const targetSection = normSection(section);

  try {
    const q = query(
      collection(db, 'daily_quiz_attempts'),
      where('schoolId', '==', SCHOOL_ID),
      where('studentClass', '==', canonicalClass),
      where('dateKey', '==', dateKey),
      limit(120)
    );
    const snap = await getDocs(q);
    const items: DailyQuizAttemptDoc[] = [];
    snap.forEach((docSnap) => {
      const parsed = parseDailyQuizAttemptDoc(docSnap.data() as Record<string, unknown>, docSnap.id);
      if (isSectioned && parsed.section !== targetSection) {
        return;
      }
      items.push(parsed);
    });
    return items;
  } catch (err) {
    if (isQuotaExceededError(err)) {
      notifyQuotaExhaustedOnce();
      return [];
    }
    handleFirestoreError(err, OperationType.LIST, 'daily_quiz_attempts');
  }
}

async function fetchStudentOwnQuizAttempts(studentId: string): Promise<DailyQuizAttemptDoc[]> {
  await bootstrapReadyPromise;
  if (quotaExhausted || !studentId) return [];
  const safeStudentId = toSafeId(studentId, 'stud');
  try {
    const q = query(
      collection(db, 'daily_quiz_attempts'),
      where('schoolId', '==', SCHOOL_ID),
      where('studentId', '==', safeStudentId),
      limit(90)
    );
    const snap = await getDocs(q);
    const items: DailyQuizAttemptDoc[] = [];
    snap.forEach((docSnap) => {
      items.push(parseDailyQuizAttemptDoc(docSnap.data() as Record<string, unknown>, docSnap.id));
    });
    return items;
  } catch (err) {
    if (isQuotaExceededError(err)) {
      notifyQuotaExhaustedOnce();
      return [];
    }
    handleFirestoreError(err, OperationType.LIST, 'daily_quiz_attempts');
  }
}

async function fetchClassQuizAttempts(studentClass: string, section: string): Promise<DailyQuizAttemptDoc[]> {
  await bootstrapReadyPromise;
  if (quotaExhausted) return [];
  const canonicalClass = getClassSyllabusProfile(studentClass).classLabel;
  const isSectioned = SECTIONED_CLASSES.has(canonicalClass);
  const targetSection = normSection(section);

  try {
    const q = query(
      collection(db, 'daily_quiz_attempts'),
      where('schoolId', '==', SCHOOL_ID),
      where('studentClass', '==', canonicalClass),
      limit(150)
    );
    const snap = await getDocs(q);
    const items: DailyQuizAttemptDoc[] = [];
    snap.forEach((docSnap) => {
      const parsed = parseDailyQuizAttemptDoc(docSnap.data() as Record<string, unknown>, docSnap.id);
      if (isSectioned && parsed.section !== targetSection) {
        return;
      }
      items.push(parsed);
    });
    return items;
  } catch (err) {
    if (isQuotaExceededError(err)) {
      notifyQuotaExhaustedOnce();
      return [];
    }
    handleFirestoreError(err, OperationType.LIST, 'daily_quiz_attempts');
  }
}

window.__svisDailyQuiz = {
  getOrCreateDailyQuiz,
  getDailyQuizIfExists,
  getStudentAttempt,
  submitDailyQuizAttempt,
  fetchClassQuizAttempts,
  fetchClassQuizAttemptsForDate,
  fetchStudentOwnQuizAttempts,
};

let authStateReady = false;
let adminAuthVerified = false;
let adminAuthEmail: string | null = null;
const authChangeListeners = new Set<(state: { ready: boolean; isAdmin: boolean; email: string | null }) => void>();

function notifyAuthListeners(): void {
  const payload = {
    ready: authStateReady,
    isAdmin: adminAuthVerified,
    email: adminAuthEmail,
  };
  authChangeListeners.forEach((cb) => {
    try {
      cb(payload);
    } catch {
      // Ignore subscriber UI error
    }
  });
}

async function checkIsAuthorizedAdmin(user: User | null): Promise<boolean> {
  if (!user) return false;
  const email = (user.email || '').trim().toLowerCase();
  if (user.emailVerified === true && email === BOOTSTRAP_ADMIN_EMAIL) {
    return true;
  }
  try {
    const adminSnap = await getDoc(doc(db, 'admins', user.uid));
    return adminSnap.exists();
  } catch {
    return false;
  }
}

onAuthStateChanged(auth, (user) => {
  void (async () => {
    const verified = await checkIsAuthorizedAdmin(user);
    authStateReady = true;
    adminAuthVerified = verified;
    adminAuthEmail = verified && user?.email ? user.email : null;
    notifyAuthListeners();
  })();
});

window.__svisCloudAuth = {
  signInAdminWithGoogle: async () => {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const result = await signInWithPopup(auth, provider);
    const user = result.user;
    const verified = await checkIsAuthorizedAdmin(user);
    if (!verified) {
      const attemptedEmail = user?.email || 'this account';
      await signOut(auth);
      adminAuthVerified = false;
      adminAuthEmail = null;
      notifyAuthListeners();
      throw new Error(
        `Access Denied: "${attemptedEmail}" is not an authorized School Admin account. Please sign in with ${BOOTSTRAP_ADMIN_EMAIL}.`
      );
    }
    authStateReady = true;
    adminAuthVerified = true;
    adminAuthEmail = user.email || BOOTSTRAP_ADMIN_EMAIL;
    notifyAuthListeners();
    return {
      ok: true,
      email: adminAuthEmail,
      displayName: user.displayName || 'School Administrator',
    };
  },
  signOutAdmin: async () => {
    await signOut(auth);
    adminAuthVerified = false;
    adminAuthEmail = null;
    notifyAuthListeners();
  },
  getCurrentEmail: () => adminAuthEmail,
  isAdminVerified: () => adminAuthVerified,
  isAuthReady: () => authStateReady,
  onAuthChange: (cb) => {
    authChangeListeners.add(cb);
    cb({
      ready: authStateReady,
      isAdmin: adminAuthVerified,
      email: adminAuthEmail,
    });
    return () => {
      authChangeListeners.delete(cb);
    };
  },
};

async function testConnection(): Promise<void> {
  try {
    if (sessionStorage.getItem('svis_conn_ok_v1') === '1') {
      return;
    }
  } catch {
    // Ignore restricted sessionStorage
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    try {
      sessionStorage.setItem('svis_conn_ok_v1', '1');
    } catch {
      // Ignore restricted sessionStorage
    }
  } catch (error) {
    if (isQuotaExceededError(error)) {
      notifyQuotaExhaustedOnce();
      return;
    }
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

async function initFirebaseSync(): Promise<void> {
  const bridge = window.__SVIS_BRIDGE;
  if (!bridge) {
    resolveBootstrapReady?.();
    return;
  }
  purgeLegacyLocalSchoolData(bridge);
  bridge.onSyncStatusChange?.('connecting');
  try {
    await testConnection();
    await loadSchoolConfigOnce(bridge);
    const initialScope = currentScopeSignature !== 'none'
      ? currentSyncScope
      : resolveInitialScopeFromStorage(bridge);
    const initialSig = scopeToSignature(initialScope);
    currentSyncScope = initialScope;
    currentScopeSignature = initialSig;
    if (initialScope.role === 'management' && !isQuotaPaused()) {
      await seedDefaultsIfFresh(bridge);
    }
    await attachListenersForScope(bridge, initialScope);
    isBootstrapped = true;
    resolveBootstrapReady?.();
    if (currentScopeSignature !== initialSig) {
      void attachListenersForScope(bridge, currentSyncScope);
    }
    if (!isQuotaPaused()) {
      bridge.onSyncStatusChange?.('synced');
    }

    // Refresh only after a long 30-minute background sleep (saves daily Firestore read units on mobile)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        lastHiddenAt = Date.now();
      } else if (document.visibilityState === 'visible') {
        if (!isQuotaPaused() && lastHiddenAt > 0 && Date.now() - lastHiddenAt > 1_800_000) {
          void forceRefreshFromCloud();
        }
      }
    });
  } catch (err) {
    isBootstrapped = true;
    if (isQuotaExceededError(err)) {
      notifyQuotaExhaustedOnce();
    } else {
      console.error('Firebase initialization failed:', err);
      bridge.onSyncStatusChange?.('error');
    }
    resolveBootstrapReady?.();
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    void initFirebaseSync();
  });
} else {
  void initFirebaseSync();
}
