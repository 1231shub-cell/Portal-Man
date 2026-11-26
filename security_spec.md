# Security Specification — Sanskar Valley School Portal

## 1. Data Invariants
1. Every document ID across all collections must match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters (`isValidId(id)`).
2. All entity records enforce strict schema key allowlisting (`keys().hasAll(...)` and `keys().hasOnly(...)`) to reject shadow/ghost fields.
3. Every string field enforces strict `.size()` bounds; media fields (`photoUrl`, `pdfUrl`, `logoUrl`) are bounded under 700KB so documents stay safely below Firestore's 1MB limit.
4. `section` across `students`, `homework`, `lesson_plans`, `syllabus`, `book_index`, `attendance_days`, and `call_logs` must strictly be one of `['Section A', 'Section B', 'Section C', 'Section D']`.
5. `status` in `syllabus` must strictly be one of `['Pending', 'In Progress', 'Completed']`.
6. Document `id` / `configKey` / `key` fields are immutable across updates (`incoming().id == existing().id`).
7. Global catch-all default-deny rule blocks all unspecified paths (`match /{document=**} { allow read, write: if false; }`).

## 2. "Dirty Dozen" Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Shadow Field Injection on Homework Create**: `{ id: "hw_x", ..., isAdmin: true }` -> rejected by `keys().hasOnly(...)`.
2. **Oversized ID Poisoning**: Document ID of 200+ characters or containing `/` or `$` -> rejected by `isValidId()`.
3. **Invalid Section Spoof on Student**: `{ ..., section: "Section Z" }` -> rejected by section allowlist check.
4. **Invalid DOB Format on Student**: `{ ..., dob: "1234" }` or non-8-digit string -> rejected by `dob.matches('^\\d{8}$')`.
5. **Type Mismatch on Homework Title**: `{ ..., title: 12345 }` -> rejected by `data.title is string`.
6. **Oversized String DoS on Text Instructions**: `{ ..., textInstructions: "<15000+ chars>" }` -> rejected by `textInstructions.size() <= 10000`.
7. **Invalid Syllabus Status Jump**: `{ ..., status: "ApprovedByHack" }` -> rejected by `status in ['Pending', 'In Progress', 'Completed']`.
8. **Mutating Immutable Document ID on Update**: Updating `students/s1` with `{ id: "s2", ... }` -> rejected by `incoming().id == existing().id`.
9. **Unbounded Teacher Classes Array**: `{ ..., assignedClasses: [...100 items...] }` -> rejected by `assignedClasses.size() <= 30`.
10. **Ghost Field on Attendance Day**: `{ key: "k1", ..., hackedField: 1 }` -> rejected by `keys().hasOnly(...)`.
11. **Negative Duration on Call Log**: `{ ..., durationSec: -50 }` -> rejected by `durationSec >= 0`.
12. **Unlisted Collection Write**: Writing to `/secret_admin_tokens/tok1` -> rejected by global default-deny catch-all.
