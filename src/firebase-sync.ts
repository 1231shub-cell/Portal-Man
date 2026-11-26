import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  deleteDoc,
  onSnapshot,
  writeBatch,
  query,
  where,
  limit,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

const SCHOOL_ID = 'svis_main';
const CLOUD_FILE_CHUNK_SIZE = 400000; // 400KB per chunk (safely below Firestore 1MB doc limit)
const MAX_CLOUD_FILE_CHUNKS = 25;     // Up to ~10MB base64 (~7MB raw binary file)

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

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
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

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

const VALID_SECTIONS = ['Section A', 'Section B', 'Section C', 'Section D'] as const;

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
    parentPhone: clampStr(raw.parentPhone, 20),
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
  return {
    id,
    schoolId: SCHOOL_ID,
    name: clampReqStr(raw.name, 1, 120, 'Faculty Teacher'),
    subject: clampReqStr(raw.subject, 1, 100, 'General'),
    password: clampReqStr(raw.password, 1, 100, 'teacher123'),
    assignedClasses,
    assignedClassSections,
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

function sanitizeBookIndex(raw: Record<string, unknown>, idx = 0) {
  const id = toSafeId(raw.id || `bi_${idx}`, 'bi');
  return {
    id,
    schoolId: SCHOOL_ID,
    targetClass: clampReqStr(raw.targetClass, 1, 30, 'Class 5'),
    section: normSection(raw.section),
    subject: clampReqStr(raw.subject, 1, 100, 'General'),
    chapterNo: clampReqStr(raw.chapterNo, 1, 30, '1'),
    chapterName: clampReqStr(raw.chapterName, 1, 250, 'Chapter'),
    createdBy: clampStr(raw.createdBy, 120),
    teacherId: clampStr(raw.teacherId, 128),
    createdAt: clampStr(raw.createdAt, 30),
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

interface SvisCloudBridge {
  DB_KEYS: Record<string, string>;
  defaults: Record<string, unknown>;
  applyCloudSnapshot?: (storageKey: string, value: unknown) => void;
  onCloudUpdate?: (updatedKeys: string[]) => void;
  onSyncStatusChange?: (status: 'connecting' | 'synced' | 'error') => void;
}

declare global {
  interface Window {
    __SVIS_BRIDGE?: SvisCloudBridge;
    __SVIS_GET_CLOUD_DATA?: (key: string, fallback: unknown) => unknown;
    __svisSyncToCloud?: (key: string, val: unknown) => Promise<void>;
    __svisUploadCloudFile?: (
      dataUrl: string,
      fileName: string,
      mimeType: string,
      uploadedBy?: string
    ) => Promise<CloudFileUploadResult>;
    __svisLoadCloudFile?: (fileId: string) => Promise<CloudFileLoadResult | null>;
    __svisDownloadCloudFile?: (fileId: string, fallbackName?: string) => Promise<boolean>;
    __svisDeleteCloudFile?: (fileId: string) => Promise<void>;
    __svisCloudAuth?: {
      signInAdminWithGoogle: () => Promise<void>;
      signOutAdmin: () => Promise<void>;
      getCurrentEmail: () => string | null;
    };
  }
}

const ARRAY_COLLECTION_MAP: Array<{
  bridgeKey: string;
  colName: string;
  sanitize: (item: Record<string, unknown>, idx: number) => Record<string, unknown>;
}> = [
  { bridgeKey: 'STUDENTS', colName: 'students', sanitize: sanitizeStudent },
  { bridgeKey: 'TEACHERS', colName: 'teachers', sanitize: sanitizeTeacher },
  { bridgeKey: 'HOMEWORK', colName: 'homework', sanitize: sanitizeHomework },
  { bridgeKey: 'LESSON_PLANS', colName: 'lesson_plans', sanitize: sanitizeLessonPlan },
  { bridgeKey: 'SYLLABUS', colName: 'syllabus', sanitize: sanitizeSyllabus },
  { bridgeKey: 'BOOK_INDEX', colName: 'book_index', sanitize: sanitizeBookIndex },
  { bridgeKey: 'CALL_LOGS', colName: 'call_logs', sanitize: sanitizeCallLog },
];

const lastSyncedArrayDocs = new Map<string, Map<string, string>>();
const lastSyncedAttDocs = new Map<string, string>();
// RAM-only session cache for downloaded cloud attachments (never persisted to mobile storage)
const cloudFileRamCache = new Map<string, CloudFileLoadResult>();
let isBootstrapped = false;
const unsubscribers: Unsubscribe[] = [];

function purgeLegacyLocalSchoolData(bridge: SvisCloudBridge): void {
  // Keep ONLY lightweight login sessions in localStorage; purge any legacy school data/files from phone storage.
  const keepKeys = new Set([bridge.DB_KEYS.STUDENT_SESSION, bridge.DB_KEYS.TEACHER_SESSION]);
  try {
    for (const key of Object.values(bridge.DB_KEYS)) {
      if (key && !keepKeys.has(key)) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage access errors in restricted WebViews
  }
}

function schoolQuery(colName: string) {
  return query(collection(db, colName), where('schoolId', '==', SCHOOL_ID));
}

// =============================================================================
// CHUNKED CLOUD FILE ENGINE (100% Firestore Cloud — Zero Mobile Local Storage)
// =============================================================================
async function uploadCloudFile(
  dataUrl: string,
  fileName: string,
  mimeType: string,
  uploadedBy = 'Faculty'
): Promise<CloudFileUploadResult> {
  const cleanName = clampReqStr(fileName, 1, 200, 'attachment');
  const cleanMime = clampReqStr(mimeType, 1, 100, 'application/octet-stream');
  const cleanUploader = clampStr(uploadedBy, 120);

  if (!dataUrl || typeof dataUrl !== 'string') {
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

  ops.push({
    col: 'school_config',
    id: 'logo',
    data: {
      configKey: 'logo',
      schoolId: SCHOOL_ID,
      logoUrl: '',
      logoFileId: '',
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

function attachListeners(bridge: SvisCloudBridge): void {
  while (unsubscribers.length > 0) {
    const unsub = unsubscribers.pop();
    if (unsub) unsub();
  }

  for (const cfg of ARRAY_COLLECTION_MAP) {
    const storageKey = bridge.DB_KEYS[cfg.bridgeKey];
    if (!storageKey) continue;

    const unsub = onSnapshot(
      schoolQuery(cfg.colName),
      (snapshot) => {
        const items: Record<string, unknown>[] = [];
        const docJsonMap = new Map<string, string>();
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as Record<string, unknown>;
          items.push(data);
          docJsonMap.set(docSnap.id, JSON.stringify(data));
        });
        lastSyncedArrayDocs.set(storageKey, docJsonMap);
        bridge.applyCloudSnapshot?.(storageKey, items);
        bridge.onCloudUpdate?.([storageKey]);
        if (cfg.bridgeKey === 'TEACHERS' || cfg.bridgeKey === 'CALL_LOGS') {
          window.dispatchEvent(new Event('refreshCallingChart'));
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, cfg.colName);
      }
    );
    unsubscribers.push(unsub);
  }

  // Attendance days listener
  const attStorageKey = bridge.DB_KEYS.ATTENDANCE;
  if (attStorageKey) {
    const unsubAtt = onSnapshot(
      schoolQuery('attendance_days'),
      (snapshot) => {
        const attMap: Record<string, Record<string, unknown>> = {};
        lastSyncedAttDocs.clear();
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as Record<string, unknown>;
          const originalKey = String(data.key || docSnap.id);
          attMap[originalKey] = data;
          lastSyncedAttDocs.set(docSnap.id, JSON.stringify(data));
        });
        bridge.applyCloudSnapshot?.(attStorageKey, attMap);
        bridge.onCloudUpdate?.([attStorageKey]);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'attendance_days');
      }
    );
    unsubscribers.push(unsubAtt);
  }

  // School config listener (subjects, wa_groups, logo)
  const unsubCfg = onSnapshot(
    schoolQuery('school_config'),
    (snapshot) => {
      const updatedKeys: string[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as Record<string, unknown>;
        if (docSnap.id === 'subjects' && Array.isArray(data.subjects) && bridge.DB_KEYS.SUBJECTS) {
          bridge.applyCloudSnapshot?.(bridge.DB_KEYS.SUBJECTS, data.subjects);
          updatedKeys.push(bridge.DB_KEYS.SUBJECTS);
        } else if (docSnap.id === 'wa_groups' && data.waGroups && bridge.DB_KEYS.WA_GROUPS) {
          bridge.applyCloudSnapshot?.(bridge.DB_KEYS.WA_GROUPS, data.waGroups);
          updatedKeys.push(bridge.DB_KEYS.WA_GROUPS);
        } else if (docSnap.id === 'logo' && bridge.DB_KEYS.SCHOOL_LOGO) {
          const logoUrl = String(data.logoUrl || '');
          const logoFileId = String(data.logoFileId || '');
          if (logoFileId) {
            void loadCloudFile(logoFileId).then((loaded) => {
              if (loaded?.dataUrl) {
                bridge.applyCloudSnapshot?.(bridge.DB_KEYS.SCHOOL_LOGO, loaded.dataUrl);
                bridge.onCloudUpdate?.([bridge.DB_KEYS.SCHOOL_LOGO]);
              }
            });
          } else {
            bridge.applyCloudSnapshot?.(bridge.DB_KEYS.SCHOOL_LOGO, logoUrl);
            updatedKeys.push(bridge.DB_KEYS.SCHOOL_LOGO);
          }
        }
      });
      if (updatedKeys.length > 0) {
        bridge.onCloudUpdate?.(updatedKeys);
      }
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'school_config');
    }
  );
  unsubscribers.push(unsubCfg);
}

async function syncKeyToCloud(key: string, val: unknown): Promise<void> {
  const bridge = window.__SVIS_BRIDGE;
  if (!bridge) return;

  // Check array collections
  for (const cfg of ARRAY_COLLECTION_MAP) {
    if (bridge.DB_KEYS[cfg.bridgeKey] === key) {
      const list = Array.isArray(val) ? (val as Array<Record<string, unknown>>) : [];
      const prevMap = lastSyncedArrayDocs.get(key) || new Map<string, string>();
      const nextMap = new Map<string, string>();
      const cleanById = new Map<string, Record<string, unknown>>();

      list.forEach((raw, idx) => {
        const clean = cfg.sanitize(raw, idx);
        const docId = String(clean.id);
        cleanById.set(docId, clean);
        nextMap.set(docId, JSON.stringify(clean));
      });

      // Upsert changed or added documents
      for (const [docId, clean] of cleanById.entries()) {
        const nextJson = nextMap.get(docId)!;
        if (prevMap.get(docId) !== nextJson) {
          try {
            await setDoc(doc(db, cfg.colName, docId), clean);
          } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, `${cfg.colName}/${docId}`);
          }
        }
      }

      // Delete removed documents (only if hydrated from snapshot)
      if (isBootstrapped) {
        for (const oldId of prevMap.keys()) {
          if (!nextMap.has(oldId)) {
            try {
              await deleteDoc(doc(db, cfg.colName, oldId));
            } catch (err) {
              handleFirestoreError(err, OperationType.DELETE, `${cfg.colName}/${oldId}`);
            }
          }
        }
      }

      lastSyncedArrayDocs.set(key, nextMap);
      return;
    }
  }

  // Attendance map sync
  if (bridge.DB_KEYS.ATTENDANCE === key) {
    const mapObj = val && typeof val === 'object' ? (val as Record<string, Record<string, unknown>>) : {};
    const nextMap = new Map<string, string>();

    for (const [origKey, rawDay] of Object.entries(mapObj)) {
      const docId = toSafeId(origKey, 'att');
      const clean = sanitizeAttendanceDay(origKey, rawDay);
      const nextJson = JSON.stringify(clean);
      nextMap.set(docId, nextJson);
      if (lastSyncedAttDocs.get(docId) !== nextJson) {
        try {
          await setDoc(doc(db, 'attendance_days', docId), clean);
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `attendance_days/${docId}`);
        }
      }
    }

    if (isBootstrapped) {
      for (const oldDocId of lastSyncedAttDocs.keys()) {
        if (!nextMap.has(oldDocId)) {
          try {
            await deleteDoc(doc(db, 'attendance_days', oldDocId));
          } catch (err) {
            handleFirestoreError(err, OperationType.DELETE, `attendance_days/${oldDocId}`);
          }
        }
      }
    }
    lastSyncedAttDocs.clear();
    for (const [k, v] of nextMap.entries()) lastSyncedAttDocs.set(k, v);
    return;
  }

  // School Config sync (Subjects, WA Groups, Logo)
  if (bridge.DB_KEYS.SUBJECTS === key) {
    const subjects = Array.isArray(val) ? (val as unknown[]).slice(0, 100).map((s) => clampStr(s, 100)) : [];
    try {
      await setDoc(doc(db, 'school_config', 'subjects'), {
        configKey: 'subjects',
        schoolId: SCHOOL_ID,
        subjects,
        updatedAt: new Date().toISOString(),
      });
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
        // Large logo image: store chunked in cloud_files
        const uploaded = await uploadCloudFile(rawLogo, 'school-logo.png', 'image/png', 'Management');
        await setDoc(doc(db, 'school_config', 'logo'), {
          configKey: 'logo',
          schoolId: SCHOOL_ID,
          logoUrl: '',
          logoFileId: uploaded.fileId,
          updatedAt: new Date().toISOString(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'school_config/logo');
    }
  }
}

window.__svisSyncToCloud = (key: string, val: unknown) => {
  return syncKeyToCloud(key, val).catch((err) => {
    console.error('Cloud sync failed for key:', key, err);
    window.__SVIS_BRIDGE?.onSyncStatusChange?.('error');
  });
};

window.__svisUploadCloudFile = uploadCloudFile;
window.__svisLoadCloudFile = loadCloudFile;
window.__svisDownloadCloudFile = downloadCloudFile;
window.__svisDeleteCloudFile = deleteCloudFile;

window.__svisCloudAuth = {
  signInAdminWithGoogle: async () => {
    const provider = new GoogleAuthProvider();
    await signInWithPopup(auth, provider);
  },
  signOutAdmin: async () => {
    await signOut(auth);
  },
  getCurrentEmail: () => auth.currentUser?.email || null,
};

async function initFirebaseSync(): Promise<void> {
  const bridge = window.__SVIS_BRIDGE;
  if (!bridge) return;
  purgeLegacyLocalSchoolData(bridge);
  bridge.onSyncStatusChange?.('connecting');
  await testConnection();
  try {
    await seedDefaultsIfFresh(bridge);
    attachListeners(bridge);
    isBootstrapped = true;
    bridge.onSyncStatusChange?.('synced');
  } catch (err) {
    console.error('Firebase initialization failed:', err);
    bridge.onSyncStatusChange?.('error');
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    void initFirebaseSync();
  });
} else {
  void initFirebaseSync();
}
