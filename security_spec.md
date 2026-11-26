# Firestore Security Specification — Sanskar Valley International School Portal

## Core Architecture & Access Model
- **Tenant Scoping:** Every document in every school collection carries `schoolId == 'svis_main'`. All collection `list` queries explicitly filter with `where('schoolId', '==', 'svis_main')`, satisfying Firestore's query-proof engine and preventing unconstrained collection dumps.
- **100% Cloud-Hosted Files:** Uploaded homework photos, PDF worksheets (up to 5 MB), and large school logos are chunked into `/cloud_files/{fileId}` manifests and `/cloud_file_chunks/{fileId}_chunk_{index}` documents (<= 480 KB per chunk, max 25 chunks) so nothing is saved to mobile `localStorage`.
- **Roles:**
  - **Student/Parent Portal:** Reads school academic data (`homework`, `lesson_plans`, `syllabus`, `book_index`, `attendance_days`, `school_config`, `cloud_files`, `cloud_file_chunks`) and authenticates using Roll + DOB against `students`.
  - **Teacher Portal:** Authenticates with Faculty ID + Password against `teachers`; creates/updates `homework`, `lesson_plans`, `syllabus`, `book_index`, `attendance_days`, `call_logs`, `students`, `cloud_files`, `cloud_file_chunks`.
  - **Management Portal / Admin:** Full administrative oversight including deletions and school branding updates. Supports verified Firebase Admin email (`1231shub@gmail.com`) and `/admins/{uid}`.

## Security Guarantees
1. **Default Deny:** Top-level `match /{document=**} { allow read, write: if false; }`.
2. **Strict Schema Enforcement:** Every `create` and `update` validates exact allowed keys (`hasAll` + `hasOnly`), string length bounds, numeric ranges, section enums, and `schoolId == 'svis_main'`.
3. **Immutable Identifiers:** Document `id` / `configKey` / `key` and `schoolId` cannot be mutated on `update`.
4. **Secure List Queries:** Every `allow list` explicitly asserts `existing().schoolId == 'svis_main'`, matched by `where('schoolId', '==', 'svis_main')` on the client.
5. **Production Hardening Advisory:** Before wide public deployment, migrate Teacher/Management logins to Firebase Authentication (Custom Claims or Email/Password) so write rules can enforce `isSignedIn()` and role-based write isolation at the database layer.
