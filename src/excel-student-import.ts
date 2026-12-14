import * as XLSX from 'xlsx';

export interface ParsedExcelStudentRow {
  rowNum: number;
  studentClass: string;
  section: string;
  roll: string;
  name: string;
  dob: string;
  rawDob: string;
  parentName: string;
  motherName: string;
  parentPhone: string;
  parentPhone2: string;
  valid: boolean;
  error: string;
}

export interface ExcelParseOptions {
  defaultClass: string;
  defaultSection: string;
  forceDefaultClassSection: boolean;
}

export interface ExcelParseResult {
  sheetName: string;
  detectedTitleClass: string;
  totalRows: number;
  validRows: ParsedExcelStudentRow[];
  invalidRows: ParsedExcelStudentRow[];
  allRows: ParsedExcelStudentRow[];
}

const VALID_CLASSES = [
  'Nursery', 'LKG', 'UKG',
  'Class 1', 'Class 2', 'Class 3', 'Class 4',
  'Class 5', 'Class 6', 'Class 7', 'Class 8',
  'Class 9', 'Class 10', 'Class 11', 'Class 12',
];

const SECTIONED_CLASSES = new Set(['Nursery', 'LKG', 'UKG', 'Class 1', 'Class 2']);

const ROMAN_TO_CLASS: Record<string, string> = {
  i: 'Class 1',
  ii: 'Class 2',
  iii: 'Class 3',
  iv: 'Class 4',
  v: 'Class 5',
  vi: 'Class 6',
  vii: 'Class 7',
  viii: 'Class 8',
  ix: 'Class 9',
  x: 'Class 10',
  xi: 'Class 11',
  xii: 'Class 12',
};

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function normalizeHeader(raw: unknown): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\u0900-\u097f]+/g, ' ')
    .trim();
}

function tryRecognizeClass(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const cleaned = s.toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (
    cleaned === 'nursery' ||
    cleaned === 'nursary' ||
    cleaned === 'nur' ||
    cleaned === 'nurs' ||
    cleaned === 'nc' ||
    cleaned.startsWith('nursery') ||
    cleaned.startsWith('nursary')
  ) {
    return 'Nursery';
  }
  if (cleaned === 'lkg' || cleaned === 'kg1' || cleaned === 'lowerkg' || cleaned.startsWith('lkg')) return 'LKG';
  if (cleaned === 'ukg' || cleaned === 'kg2' || cleaned === 'upperkg' || cleaned === 'kg' || cleaned.startsWith('ukg')) return 'UKG';

  const exact = VALID_CLASSES.find((c) => c.toLowerCase().replace(/\s+/g, '') === cleaned);
  if (exact) return exact;

  const stripped = cleaned.replace(/^(class|cls|std|grade)/, '').replace(/(st|nd|rd|th)$/, '');
  if (ROMAN_TO_CLASS[stripped]) return ROMAN_TO_CLASS[stripped];
  const num = Number(stripped);
  if (Number.isInteger(num) && num >= 1 && num <= 12) {
    return `Class ${num}`;
  }
  return '';
}

function normalizeExcelClass(raw: unknown, fallback: string): string {
  return tryRecognizeClass(raw) || fallback;
}

function normalizeExcelSection(raw: unknown, fallback: string, studentClass?: string): string {
  if (studentClass && !SECTIONED_CLASSES.has(studentClass)) {
    return 'Section A';
  }
  const safeFallback = fallback === 'Section B' ? 'Section B' : 'Section A';
  const s = String(raw || '').trim();
  if (!s) return safeFallback;
  const cleaned = s.toLowerCase().replace(/^(section|sec|div|division)\s*/i, '').trim().toUpperCase();
  if (cleaned === 'A') return 'Section A';
  if (cleaned === 'B') return 'Section B';
  return safeFallback;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isReasonableDate(d: number, m: number, y: number): boolean {
  return d >= 1 && d <= 31 && m >= 1 && m <= 12 && y >= 1985 && y <= 2035;
}

function normalizeExcelDob(raw: unknown): { dob: string; rawText: string } {
  if (raw === null || raw === undefined || raw === '') {
    return { dob: '', rawText: '' };
  }

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const d = raw.getUTCDate();
    const m = raw.getUTCMonth() + 1;
    const y = raw.getUTCFullYear();
    const rawText = `${pad2(d)}-${pad2(m)}-${y}`;
    return isReasonableDate(d, m, y)
      ? { dob: `${pad2(d)}${pad2(m)}${y}`, rawText }
      : { dob: '', rawText };
  }

  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const intVal = Math.round(raw);
    const asStr = String(intVal);
    if (/^\d{7,8}$/.test(asStr)) {
      const padded = asStr.padStart(8, '0');
      const d = Number(padded.slice(0, 2));
      const m = Number(padded.slice(2, 4));
      const y = Number(padded.slice(4, 8));
      if (isReasonableDate(d, m, y)) {
        return { dob: padded, rawText: padded };
      }
    }
    if (raw > 10000 && raw < 80000) {
      const dt = new Date(Math.round((raw - 25569) * 86400 * 1000));
      if (!Number.isNaN(dt.getTime())) {
        const d = dt.getUTCDate();
        const m = dt.getUTCMonth() + 1;
        const y = dt.getUTCFullYear();
        if (isReasonableDate(d, m, y)) {
          return {
            dob: `${pad2(d)}${pad2(m)}${y}`,
            rawText: `${pad2(d)}-${pad2(m)}-${y}`,
          };
        }
      }
    }
    return { dob: '', rawText: String(raw) };
  }

  const text = String(raw).trim();
  if (!text) return { dob: '', rawText: '' };

  if (/^\d{8}$/.test(text)) {
    const d = Number(text.slice(0, 2));
    const m = Number(text.slice(2, 4));
    const y = Number(text.slice(4, 8));
    if (isReasonableDate(d, m, y)) {
      return { dob: text, rawText: text };
    }
    const y2 = Number(text.slice(0, 4));
    const m2 = Number(text.slice(4, 6));
    const d2 = Number(text.slice(6, 8));
    if (isReasonableDate(d2, m2, y2)) {
      return { dob: `${pad2(d2)}${pad2(m2)}${y2}`, rawText: text };
    }
  }

  const isoMatch = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isReasonableDate(d, m, y)) {
      return { dob: `${pad2(d)}${pad2(m)}${y}`, rawText: text };
    }
  }

  const dmyMatch = text.match(/^(\d{1,2})[-/.\s](\d{1,2})[-/.\s](\d{2,4})$/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    let y = Number(dmyMatch[3]);
    if (y < 100) y = y <= 35 ? 2000 + y : 1900 + y;
    if (isReasonableDate(d, m, y)) {
      return { dob: `${pad2(d)}${pad2(m)}${y}`, rawText: text };
    }
  }

  // Matches 6-Nov-2021, 26-Jul-2022, 5 Mar 2021, etc.
  const monMatch = text.match(/^(\d{1,2})[-/.\s,]+([a-zA-Z]{3,9})[-/.\s,]+(\d{2,4})$/);
  if (monMatch) {
    const d = Number(monMatch[1]);
    const m = MONTH_MAP[monMatch[2].toLowerCase()];
    let y = Number(monMatch[3]);
    if (y < 100) y = y <= 35 ? 2000 + y : 1900 + y;
    if (m && isReasonableDate(d, m, y)) {
      return { dob: `${pad2(d)}${pad2(m)}${y}`, rawText: text };
    }
  }

  const monFirstMatch = text.match(/^([a-zA-Z]{3,9})[-/.\s]+(\d{1,2})[-/.\s,]+(\d{2,4})$/);
  if (monFirstMatch) {
    const m = MONTH_MAP[monFirstMatch[1].toLowerCase()];
    const d = Number(monFirstMatch[2]);
    let y = Number(monFirstMatch[3]);
    if (y < 100) y = y <= 35 ? 2000 + y : 1900 + y;
    if (m && isReasonableDate(d, m, y)) {
      return { dob: `${pad2(d)}${pad2(m)}${y}`, rawText: text };
    }
  }

  return { dob: '', rawText: text };
}

function cleanSinglePhone(part: string): string {
  const digits = String(part || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits.slice(0, 20);
}

// Extracts 1 or 2 phone numbers from cells like "9800000001, 9800000002" or "9800000003 / 9800000004"
function extractPhones(raw: unknown, rawSecond?: unknown): { phone1: string; phone2: string } {
  const found: string[] = [];

  const pushPart = (val: unknown) => {
    const str = String(val ?? '').trim();
    if (!str) return;
    // Split on comma, slash, semicolon, pipe, newline, or "and" / "&"
    const chunks = str.split(/[,;/|\n&]+|\band\b/i).map((c) => c.trim()).filter(Boolean);
    for (const chunk of chunks) {
      const cleaned = cleanSinglePhone(chunk);
      if (cleaned.length >= 7) {
        if (!found.includes(cleaned)) found.push(cleaned);
      }
    }
    // Also handle two 10-digit numbers separated only by spaces (e.g. "9800000001 9800000002")
    if (found.length < 2) {
      const matches = str.match(/(?:\+?91[\s-]?)?[0]?[6-9]\d{9}|\d{10,12}/g) || [];
      for (const m of matches) {
        const cleaned = cleanSinglePhone(m);
        if (cleaned.length >= 7 && !found.includes(cleaned)) {
          found.push(cleaned);
        }
      }
    }
  };

  pushPart(raw);
  if (rawSecond !== undefined && rawSecond !== null && String(rawSecond).trim() !== '') {
    pushPart(rawSecond);
  }

  return {
    phone1: (found[0] || '').slice(0, 20),
    phone2: (found[1] || '').slice(0, 20),
  };
}

interface ColMap {
  studentClass: number;
  section: number;
  scholarNo: number;
  rollFallback: number;
  name: number;
  dob: number;
  fatherName: number;
  motherName: number;
  parentPhone: number;
  parentPhone2: number;
}

function detectColumns(headerRow: unknown[]): ColMap | null {
  const map: ColMap = {
    studentClass: -1,
    section: -1,
    scholarNo: -1,
    rollFallback: -1,
    name: -1,
    dob: -1,
    fatherName: -1,
    motherName: -1,
    parentPhone: -1,
    parentPhone2: -1,
  };

  headerRow.forEach((cell, idx) => {
    const h = normalizeHeader(cell);
    if (!h) return;

    // Mother's Name (separate from Father's Name!)
    if (
      map.motherName === -1 &&
      (h.includes('mother') || h.includes('माता') || h.includes('मम्मी')) &&
      !h.includes('phone') &&
      !h.includes('mobile')
    ) {
      map.motherName = idx;
      return;
    }

    // Father's / Parent / Guardian Name
    if (
      map.fatherName === -1 &&
      (h.includes('father') || h.includes('parent') || h.includes('guardian') || h.includes('पिता') || h.includes('अभिभावक')) &&
      !h.includes('phone') &&
      !h.includes('mobile') &&
      !h.includes('contact') &&
      !h.includes('number') &&
      !h.includes('no')
    ) {
      map.fatherName = idx;
      return;
    }

    // Phone / Mobile columns (supports 1 or 2 phone columns!)
    if (
      h.includes('phone') ||
      h.includes('mobile') ||
      h.includes('contact') ||
      h.includes('whatsapp') ||
      h.includes('मोबाइल') ||
      h.includes('फोन') ||
      h === 'tel'
    ) {
      if (map.parentPhone === -1) {
        map.parentPhone = idx;
      } else if (map.parentPhone2 === -1) {
        map.parentPhone2 = idx;
      }
      return;
    }

    // DOB
    if (
      map.dob === -1 &&
      (h === 'dob' || h.includes('d o b') || h.includes('birth') || h.includes('dob') || h.includes('password') || h.includes('जन्म'))
    ) {
      map.dob = idx;
      return;
    }

    // Scholar No. / Admission No. / Roll No. (always preferred over SL.NO!)
    if (
      map.scholarNo === -1 &&
      (h.includes('scholar') || h.includes('adm') || h.includes('roll') || h.includes('reg no') || h.includes('student id') || h.includes('रोल'))
    ) {
      map.scholarNo = idx;
      return;
    }

    // SL.NO / S.NO (only used as fallback if Scholar/Roll column is not present)
    if (
      map.rollFallback === -1 &&
      (h === 'sl no' || h === 'slno' || h === 'sr no' || h === 'srno' || h === 's no' || h === 'sno' || h === 'serial no')
    ) {
      map.rollFallback = idx;
      return;
    }

    // Class
    if (
      map.studentClass === -1 &&
      (h === 'class' || h === 'grade' || h === 'std' || h === 'standard' || h.includes('student class') || h.includes('कक्षा'))
    ) {
      map.studentClass = idx;
      return;
    }

    // Section
    if (
      map.section === -1 &&
      (h === 'section' || h === 'sec' || h === 'div' || h === 'division' || h.includes('section') || h.includes('वर्ग'))
    ) {
      map.section = idx;
      return;
    }

    // Student Name
    if (
      map.name === -1 &&
      (h === 'name' || h.includes('student name') || h.includes('full name') || h.includes('child') || h.includes('pupil') || h === 'student' || h.includes('नाम') || h.includes('विद्यार्थी'))
    ) {
      map.name = idx;
    }
  });

  if (map.name === -1 && map.dob === -1) {
    return null;
  }
  return map;
}

async function parseStudentExcelFile(
  file: File,
  options: ExcelParseOptions
): Promise<ExcelParseResult> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('Excel file has no sheets.');
  }

  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });

  // Scan top rows before header for a merged Class Title (e.g., "NURSARY", "LKG", "CLASS 5")
  let headerRowIdx = -1;
  let colMap: ColMap | null = null;
  let detectedTitleClass = '';

  for (let i = 0; i < Math.min(10, matrix.length); i++) {
    const row = matrix[i];
    if (!Array.isArray(row)) continue;
    const detected = detectColumns(row);
    if (detected) {
      headerRowIdx = i;
      colMap = detected;
      break;
    }
    // Check if this pre-header banner row names a class (e.g., "NURSARY")
    if (!detectedTitleClass) {
      for (const cell of row) {
        const recognized = tryRecognizeClass(cell);
        if (recognized) {
          detectedTitleClass = recognized;
          break;
        }
      }
    }
  }

  if (!colMap) {
    headerRowIdx = -1;
    colMap = {
      studentClass: -1,
      section: -1,
      scholarNo: -1,
      rollFallback: -1,
      name: 0,
      dob: 1,
      fatherName: 2,
      motherName: -1,
      parentPhone: 3,
      parentPhone2: -1,
    };
  }

  const effectiveFallbackClass = options.forceDefaultClassSection
    ? options.defaultClass
    : detectedTitleClass || options.defaultClass;

  const allRows: ParsedExcelStudentRow[] = [];
  const validRows: ParsedExcelStudentRow[] = [];
  const invalidRows: ParsedExcelStudentRow[] = [];

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!Array.isArray(row)) continue;

    const hasAnyValue = row.some((cell) => String(cell ?? '').trim() !== '');
    if (!hasAnyValue) continue;

    const rawName = colMap.name >= 0 ? String(row[colMap.name] ?? '').trim() : '';
    const rawScholar = colMap.scholarNo >= 0 ? String(row[colMap.scholarNo] ?? '').trim() : '';
    const rawFallbackRoll = colMap.rollFallback >= 0 ? String(row[colMap.rollFallback] ?? '').trim() : '';
    const rawFather = colMap.fatherName >= 0 ? String(row[colMap.fatherName] ?? '').trim() : '';
    const rawMother = colMap.motherName >= 0 ? String(row[colMap.motherName] ?? '').trim() : '';
    const rawPhone1 = colMap.parentPhone >= 0 ? row[colMap.parentPhone] : '';
    const rawPhone2 = colMap.parentPhone2 >= 0 ? row[colMap.parentPhone2] : '';
    const rawClass = colMap.studentClass >= 0 ? row[colMap.studentClass] : '';
    const rawSec = colMap.section >= 0 ? row[colMap.section] : '';
    const rawDobCell = colMap.dob >= 0 ? row[colMap.dob] : '';

    const studentClass = options.forceDefaultClassSection
      ? options.defaultClass
      : normalizeExcelClass(rawClass, effectiveFallbackClass);
    const section = options.forceDefaultClassSection
      ? normalizeExcelSection(options.defaultSection, options.defaultSection, studentClass)
      : normalizeExcelSection(rawSec, options.defaultSection, studentClass);
    const { dob, rawText } = normalizeExcelDob(rawDobCell);
    const { phone1, phone2 } = extractPhones(rawPhone1, rawPhone2);

    const name = rawName.slice(0, 120);
    const parentName = rawFather.slice(0, 120) || 'Parent / Guardian';
    const motherName = rawMother.slice(0, 120);
    const roll = (rawScholar || rawFallbackRoll).slice(0, 40);

    const errors: string[] = [];
    if (!name) errors.push('Missing Student Name');
    if (!/^\d{8}$/.test(dob)) errors.push(`Invalid DOB (${rawText || 'blank'})`);

    const parsedRow: ParsedExcelStudentRow = {
      rowNum: r + 1,
      studentClass,
      section,
      roll,
      name,
      dob,
      rawDob: rawText,
      parentName,
      motherName,
      parentPhone: phone1,
      parentPhone2: phone2,
      valid: errors.length === 0,
      error: errors.join(' • '),
    };

    allRows.push(parsedRow);
    if (parsedRow.valid) {
      validRows.push(parsedRow);
    } else {
      invalidRows.push(parsedRow);
    }
  }

  return {
    sheetName,
    detectedTitleClass,
    totalRows: allRows.length,
    validRows,
    invalidRows,
    allRows,
  };
}

function downloadSampleStudentExcel(defaultClass = 'Nursery', defaultSection = 'Section A'): void {
  const rows = [
    [defaultClass.toUpperCase()],
    ['SL.NO', 'Scholar No.', 'Name', "Father's Name", "Mother's Name", 'Dob', 'Phone No.'],
    [1, 'SVIS-2026-27-001', 'SAMPLE STUDENT ONE', 'SAMPLE FATHER ONE', 'SAMPLE MOTHER ONE', '6-Nov-2021', '9800000001, 9800000002'],
    [2, 'SVIS-2026-27-002', 'SAMPLE STUDENT TWO', 'SAMPLE FATHER TWO', 'SAMPLE MOTHER TWO', '26-Jul-2022', '9800000003, 9800000004'],
    [3, 'SVIS-2026-27-003', 'SAMPLE STUDENT THREE', 'SAMPLE FATHER THREE', 'SAMPLE MOTHER THREE', '15-Aug-2020', '9800000005'],
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 8 },
    { wch: 20 },
    { wch: 24 },
    { wch: 22 },
    { wch: 22 },
    { wch: 15 },
    { wch: 28 },
  ];
  ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 6 } }];
  XLSX.utils.book_append_sheet(wb, ws, defaultClass.slice(0, 28));

  const hasSec = SECTIONED_CLASSES.has(defaultClass);
  const fileName = hasSec
    ? `SVIS_Students_${defaultClass.replace(/\s+/g, '_')}_${defaultSection.replace(/\s+/g, '_')}.xlsx`
    : `SVIS_Students_${defaultClass.replace(/\s+/g, '_')}.xlsx`;

  const androidBridge = (window as unknown as {
    AndroidAdBridge?: { saveBase64File?: (dataUrl: string, fileName: string, mimeType: string) => void };
  }).AndroidAdBridge;

  if (androidBridge && typeof androidBridge.saveBase64File === 'function') {
    const b64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
    const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    androidBridge.saveBase64File(`data:${mime};base64,${b64}`, fileName, mime);
    return;
  }

  XLSX.writeFile(wb, fileName);
}

declare global {
  interface Window {
    __svisExcel?: {
      parseStudentExcelFile: (file: File, options: ExcelParseOptions) => Promise<ExcelParseResult>;
      downloadSampleStudentExcel: (defaultClass?: string, defaultSection?: string) => void;
    };
  }
}

window.__svisExcel = {
  parseStudentExcelFile,
  downloadSampleStudentExcel,
};
