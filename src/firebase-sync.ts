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
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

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
    teacherId: clampReqStr(raw.teacherId, 1, 128, 'TCH-101'),
    teacherName: clampReqStr(raw.teacherName, 1, 120, 'Faculty'),
    hwClass: clampReqStr(raw.hwClass, 1, 30, 'Class 5'),
    section: normSection(raw.section),
    subject: clampReqStr(raw.subject, 1, 100, 'General'),
    title: clampReqStr(raw.title, 1, 250, 'Daily Homework'),
    textInstructions: clampStr(raw.textInstructions, 10000),
    photoUrl: photoUrl.length <= 650000 ? photoUrl : '',
    pdfUrl: pdfUrl.length <= 650000 ? pdfUrl : '',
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
    date: clampReqStr(raw.date, 8, 20, new Date().toISOString().split('T')[0]),
    targetClass: clampReqStr(raw.targetClass, 1, 30, 'Class 5'),
    section: normSection(raw.section),
    teacherId: clampStr(raw.teacherId, 128),
    teacherName: clampStr(raw.teacherName, 120),
    updatedAt: clampStr(raw.updatedAt, 40),
    records: safeRecords,
  };
}

interface SvisCloudBridge {
  DB_KEYS: Record<string, string>;
  defaults: Record<string, unknown>;
  onCloudUpdate?: (updatedKeys: string[]) => void;
  onSyncStatusChange?: (status: 'connecting' | 'synced' | 'error') => void;
}

declare global {
  interface Window {
    __SVIS_BRIDGE?: SvisCloudBridge;
    __svisSyncToCloud?: (key: string, val: unknown) => Promise<void>;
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
let isBootstrapped = false;
const unsubscribers: Unsubscribe[] = [];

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

  // Check if homework or students already exist (idempotent guard)
  try {
    const existingStuds = await getDocs(collection(db, 'students'));
    if (!existingStuds.empty) {
      await setDoc(metaRef, {
        configKey: 'meta',
        initialized: true,
        updatedAt: new Date().toISOString(),
      });
      return;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'students');
  }

  // Batch seed defaults in chunks under 400 ops per batch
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
    data: { configKey: 'subjects', subjects: defaultSubjects, updatedAt: new Date().toISOString() },
  });

  const defaultWaGroups =
    bridge.defaults.WA_GROUPS && typeof bridge.defaults.WA_GROUPS === 'object'
      ? (bridge.defaults.WA_GROUPS as Record<string, string>)
      : {};
  ops.push({
    col: 'school_config',
    id: 'wa_groups',
    data: { configKey: 'wa_groups', waGroups: defaultWaGroups, updatedAt: new Date().toISOString() },
  });

  ops.push({
    col: 'school_config',
    id: 'logo',
    data: { configKey: 'logo', logoUrl: '', updatedAt: new Date().toISOString() },
  });

  ops.push({
    col: 'school_config',
    id: 'meta',
    data: { configKey: 'meta', initialized: true, updatedAt: new Date().toISOString() },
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
      collection(db, cfg.colName),
      (snapshot) => {
        const items: Record<string, unknown>[] = [];
        const docJsonMap = new Map<string, string>();
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as Record<string, unknown>;
          items.push(data);
          docJsonMap.set(docSnap.id, JSON.stringify(data));
        });
        lastSyncedArrayDocs.set(storageKey, docJsonMap);
        try {
          localStorage.setItem(storageKey, JSON.stringify(items));
        } catch (e) {
          console.warn('Local cache quota warning:', e);
        }
        bridge.onCloudUpdate?.([storageKey]);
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
      collection(db, 'attendance_days'),
      (snapshot) => {
        const attMap: Record<string, Record<string, unknown>> = {};
        lastSyncedAttDocs.clear();
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as Record<string, unknown>;
          const originalKey = String(data.key || docSnap.id);
          attMap[originalKey] = data;
          lastSyncedAttDocs.set(docSnap.id, JSON.stringify(data));
        });
        try {
          localStorage.setItem(attStorageKey, JSON.stringify(attMap));
        } catch (e) {
          console.warn('Local cache quota warning:', e);
        }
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
    collection(db, 'school_config'),
    (snapshot) => {
      const updatedKeys: string[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as Record<string, unknown>;
        if (docSnap.id === 'subjects' && Array.isArray(data.subjects) && bridge.DB_KEYS.SUBJECTS) {
          localStorage.setItem(bridge.DB_KEYS.SUBJECTS, JSON.stringify(data.subjects));
          updatedKeys.push(bridge.DB_KEYS.SUBJECTS);
        } else if (docSnap.id === 'wa_groups' && data.waGroups && bridge.DB_KEYS.WA_GROUPS) {
          localStorage.setItem(bridge.DB_KEYS.WA_GROUPS, JSON.stringify(data.waGroups));
          updatedKeys.push(bridge.DB_KEYS.WA_GROUPS);
        } else if (docSnap.id === 'logo' && bridge.DB_KEYS.SCHOOL_LOGO) {
          const logoUrl = String(data.logoUrl || '');
          if (logoUrl) {
            localStorage.setItem(bridge.DB_KEYS.SCHOOL_LOGO, logoUrl);
          } else {
            localStorage.removeItem(bridge.DB_KEYS.SCHOOL_LOGO);
          }
          updatedKeys.push(bridge.DB_KEYS.SCHOOL_LOGO);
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
        waGroups: cleanMap,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'school_config/wa_groups');
    }
    return;
  }

  if (bridge.DB_KEYS.SCHOOL_LOGO === key) {
    const logoUrl = clampStr(val, 700000);
    try {
      await setDoc(doc(db, 'school_config', 'logo'), {
        configKey: 'logo',
        logoUrl,
        updatedAt: new Date().toISOString(),
      });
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
