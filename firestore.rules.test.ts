/**
 * Payload-First Security TDD Spec for Sanskar Valley School Portal Firestore Rules.
 * Verifies that all "Dirty Dozen" adversarial payloads fail strict schema & boundary checks.
 */

export interface DirtyDozenCase {
  name: string;
  collection: string;
  docId: string;
  payload: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    name: '1. Shadow Field Injection on Homework',
    collection: 'homework',
    docId: 'hw_bad_1',
    payload: {
      id: 'hw_bad_1',
      teacherId: 'TCH-101',
      teacherName: 'Mrs. Sunita Sharma',
      hwClass: 'Class 5',
      section: 'Section A',
      subject: 'Mathematics',
      title: 'Test',
      assignedDate: '2026-11-16',
      isVerifiedAdmin: true
    },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '2. Oversized / Invalid Characters in Doc ID',
    collection: 'students',
    docId: 'bad$id!' + 'a'.repeat(140),
    payload: { id: 'bad', roll: '1', name: 'Test', studentClass: 'Class 5', section: 'Section A', dob: '15082012', parentName: 'P', parentPhone: '9999999999' },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '3. Invalid Section Enum on Student',
    collection: 'students',
    docId: 's_bad_sec',
    payload: { id: 's_bad_sec', roll: '1', name: 'Test', studentClass: 'Class 5', section: 'Section Z', dob: '15082012', parentName: 'P', parentPhone: '9999999999' },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '4. Invalid DOB Pattern on Student',
    collection: 'students',
    docId: 's_bad_dob',
    payload: { id: 's_bad_dob', roll: '1', name: 'Test', studentClass: 'Class 5', section: 'Section A', dob: 'invalid', parentName: 'P', parentPhone: '9999999999' },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '5. Wrong Data Type on Homework Title',
    collection: 'homework',
    docId: 'hw_bad_type',
    payload: { id: 'hw_bad_type', teacherId: 'TCH-101', teacherName: 'T', hwClass: 'Class 5', section: 'Section A', subject: 'Math', title: 99999, assignedDate: '2026-11-16' },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '6. Oversized Instructions String on Homework',
    collection: 'homework',
    docId: 'hw_dos',
    payload: { id: 'hw_dos', teacherId: 'TCH-101', teacherName: 'T', hwClass: 'Class 5', section: 'Section A', subject: 'Math', title: 'X', textInstructions: 'A'.repeat(12000), assignedDate: '2026-11-16' },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '7. Invalid Syllabus Status Value',
    collection: 'syllabus',
    docId: 'syl_bad',
    payload: { id: 'syl_bad', targetClass: 'Class 5', section: 'Section A', month: 'November 2026', subject: 'Hindi', chapterTitle: 'Ch 1', status: 'Bypassed' },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '8. Mutating Immutable Student ID on Update',
    collection: 'students',
    docId: 's1',
    payload: { id: 's2', roll: '501', name: 'Aarav', studentClass: 'Class 5', section: 'Section A', dob: '15082012', parentName: 'M', parentPhone: '9876543210' },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '9. Unbounded Teacher Assigned Classes Array',
    collection: 'teachers',
    docId: 'TCH-BAD',
    payload: { id: 'TCH-BAD', name: 'Bad', subject: 'Math', password: 'pw', assignedClasses: Array(40).fill('Class 5'), assignedClassSections: ['Class 5 - Section A'] },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '10. Ghost Field on Attendance Day',
    collection: 'attendance_days',
    docId: '2026-11-16__Class_5__Section_A',
    payload: { key: '2026-11-16|Class 5|Section A', date: '2026-11-16', targetClass: 'Class 5', section: 'Section A', records: {}, ghostField: true },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '11. Negative Call Duration on Call Log',
    collection: 'call_logs',
    docId: 'call_bad',
    payload: { id: 'call_bad', teacherId: 'TCH-101', teacherName: 'T', studentId: 's1', studentName: 'A', studentClass: 'Class 5', date: '2026-11-16', durationSec: -10, outcome: 'Connected' },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '12. Unlisted Collection Access',
    collection: 'secret_tokens',
    docId: 'tok_1',
    payload: { token: 'hack' },
    expected: 'PERMISSION_DENIED'
  }
];
