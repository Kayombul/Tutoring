# Design — Real file upload + object storage for verification documents

**Date:** 2026-07-16
**Status:** Approved (design), pending implementation plan
**Requirement:** FR-3.4 (tutor verification: stamped result slip + live-photo-to-ID selfie), FR-9.4 (staff verification review)

## Problem

The tutor verification flow is functionally complete except for the actual files. Today the Flutter
client sends placeholder `app-upload://…` strings as `resultSlipRef` / `livePhotoRef`; the API stores
them verbatim in `verification_document.file_ref`; and the admin console can only display the unviewable
string. Staff therefore cannot actually see a tutor's result slip or live photo before approving them —
the verification gate is a paper wall.

This work makes the two documents real: the client uploads actual bytes, the API stores them in object
storage behind an abstraction, and staff view the images/PDF in the admin console. The documents are
sensitive (student IDs, live selfies), so access is fully authenticated — no public URLs.

## Decisions (locked)

- **Production storage:** one S3-compatible driver (AWS SDK v3). Provider (Cloudflare R2 / AWS S3 /
  self-hosted MinIO) is chosen at deploy time via env — no commitment in code.
- **Dev storage:** local-disk driver, no cloud account required (this box has no Docker and a flaky
  network).
- **Live photo capture:** camera-only where the platform allows (anti-fraud). Result slip accepts
  **image or PDF**.
- **Scope:** full stack in one pass — API storage + upload endpoint + staff-view endpoint + admin
  console viewer + Flutter picker/camera.
- **No tutor-side re-viewing** of already-uploaded documents (YAGNI for MVP).

## Architecture

### 1. Storage abstraction (`api/src/storage/`)

Mirrors the existing `MomoGateway` / `MockMomoGateway` pattern so the driver is swappable by config
with zero change to calling code.

```
StorageProvider (interface)
  put(key: string, body: Buffer, contentType: string): Promise<void>
  getObject(key: string): Promise<{ body: Buffer; contentType: string }>
  delete(key: string): Promise<void>          // best-effort; never throws on missing
```

- **`LocalDiskStorage`** — writes under `STORAGE_LOCAL_DIR` (default `../.dev/uploads`, already
  gitignored via `.dev/`). Key maps to a path under the root; content-type is derived from the key's
  extension on read via a small mime map. Rejects keys containing `..` (defence in depth — keys are
  server-generated anyway).
- **`S3Storage`** — `@aws-sdk/client-s3`. Honours optional `STORAGE_S3_ENDPOINT` (R2/MinIO) and
  `STORAGE_S3_FORCE_PATH_STYLE` (MinIO). `PutObjectCommand` sets `ContentType`; `GetObjectCommand`
  returns it.
- **`StorageModule`** provides a `STORAGE_PROVIDER` injection token via a factory that reads
  `STORAGE_DRIVER` (`local` | `s3`, default `local`). Exported for feature modules. Same wiring shape
  as `MOMO_GATEWAY`.

### 2. Upload path — proxy through the API

Bytes pass through the API (not presigned URLs). Uniform across dev/prod, trivial for the local driver,
and volume is tiny — two small files per tutor on a single campus.

- **`POST /api/me/verification-documents`** — `JwtAuthGuard`, tutor-only (must own a `tutor_profile`).
  Multipart via `FileInterceptor('file')` with in-memory storage. Body also carries `type`
  (`result_slip` | `live_photo`).
  - Validation: mimetype allowlist and size cap (below). Reject others `400`.
  - Generates a **server-side key**: `verification/<tutorId>/<uuid>.<ext>` (`ext` derived from mimetype).
    The client-supplied filename is never used to build the key → no path traversal.
  - `storage.put(key, buffer, contentType)`, returns `{ key }`.
- **Allowed types / limits:**
  - `live_photo`: `image/jpeg`, `image/png`, `image/webp`.
  - `result_slip`: the above **plus** `application/pdf`.
  - Size: `UPLOAD_MAX_BYTES` (default 8 MiB = 8388608). Enforced by both the multer limit and an
    explicit check.
- **Submit is unchanged:** existing `POST /api/me/tutor-verification { resultSlipRef, livePhotoRef }`
  keeps its shape; the refs now carry real storage keys. On re-submit, the service first reads the
  superseded pending documents' keys, then (in addition to deleting the rows) best-effort
  `storage.delete(key)` each — sensitive selfies must not linger as orphans.

### 3. Staff viewing (`api/src/admin/`)

- **`GET /api/admin/verification-documents/:id/content`** — `StaffJwtGuard` + `RolesGuard` (moderator+,
  same scope as verification review). Loads the `verification_document`, streams the bytes with the
  correct `Content-Type` and `Cache-Control: private, no-store`. Returns `404` if the row or object is
  missing. Not audited (read-only).
- No public URLs and no signed-URL infrastructure — the local driver has no concept of presigning, and
  routing every read through the guarded endpoint keeps dev and prod identical.

### 4. Admin console (`admin/`)

- The Verifications page currently renders `document.fileRef` as text. Replace with a viewer: for each
  document, `fetch('/api/admin/verification-documents/<id>/content', { Authorization: Bearer … })`
  → `blob` → `URL.createObjectURL` → render an `<img>` thumbnail (click to enlarge). PDFs render as an
  "Open document" link that opens the object URL in a new tab. Object URLs are revoked on unmount.
- Reuse the existing `api.ts` fetch client (already attaches + refreshes the staff token); add a small
  `getBlob(path)` helper.

### 5. Flutter client (`app/`)

- Two new dependencies, each for a genuinely different capture need (still a lean addition):
  `file_picker` (result slip — **image or PDF** from the device) and `image_picker` (live photo — camera).
- Verification screen (`features/tutor/verification_screen`):
  - Result slip tile → `file_picker` restricted to `jpg/jpeg/png/webp/pdf`.
  - Live photo tile → `image_picker` **camera-only** (`ImageSource.camera`).
  - On pick: upload immediately via the new API method, store the returned key in screen state, show the
    tile as "Attached". Submit passes both keys to the unchanged submit endpoint.
- **`PeerApi.uploadVerificationDocument(type, bytes, filename, contentType)`** — `http.MultipartRequest`
  to `POST /api/me/verification-documents`, returns the key.
- **Platform caveat (accepted):** camera-only is fully enforced on Android; on Flutter web
  `ImageSource.camera` degrades to the browser's capture-hinted file chooser. `file_picker` selects the
  PDF/image on both platforms, so the PDF result-slip path works end-to-end.

### 6. Schema

**No migration.** `verification_document.file_ref` already stores a string; it now stores the storage
key instead of an `app-upload://` placeholder. Nothing an ORM would own changes — consistent with the
golden rule (raw SQL migrations own the schema; none is needed here).

## Data flow (happy path)

1. Tutor picks result slip → client `POST /api/me/verification-documents` (multipart, `type=result_slip`)
   → API validates, stores bytes, returns `key₁`.
2. Tutor takes live photo → same endpoint (`type=live_photo`) → returns `key₂`.
3. Tutor taps Submit → `POST /api/me/tutor-verification { resultSlipRef: key₁, livePhotoRef: key₂ }` →
   two `verification_document` rows (`file_ref = keyₙ`) + `verification_state = pending`.
4. Staff opens the admin Verifications queue → sees the pending tutor with two documents → the console
   fetches each `/content` with the staff token and renders the image/PDF.
5. Staff approves → `verification_state = approved`, documents → `approved`, `admin_action` logged
   (existing flow, unchanged).

## Security & validation

- Mimetype allowlist + size cap enforced server-side on every upload.
- Keys are server-generated (UUID, namespaced by tutor id); client filenames never influence the key.
- Tutors can upload only as themselves (uid from JWT). Only moderator+ staff can read documents.
- Storage is private; the only read path is the staff-guarded endpoint. `Cache-Control: private,
  no-store` on responses. Secrets (`STORAGE_S3_*`) are not committed — same policy as the momo secret and
  the subscription price.

## Error handling

- Upload: unsupported mimetype or oversize → `400`; missing/invalid `type` → `400`; non-tutor → `403`.
- Staff view: unknown document id → `404`; object missing in storage → `404`; non-staff / wrong role →
  `401`/`403`.
- Storage failures on `put`/`getObject` surface as `500`; `delete` is best-effort and swallows
  missing-object errors.

## Testing

- **e2e** (HTTP against a running server, LocalDisk driver, per the project's Prisma-7/Jest constraint),
  new `test/uploads.e2e-spec.ts`:
  - Happy path: register tutor → upload a tiny PNG (`result_slip`) and PNG (`live_photo`) → submit →
    staff lists pending (2 docs) → staff `GET /content` returns `200` with the right `Content-Type` and
    non-empty body → approve → state `approved`.
  - Negatives: non-image/non-PDF body `400`; oversize `400`; non-tutor upload `403`; non-staff view
    `403`/`401`; unknown document id `404`.
  - The suite points `STORAGE_LOCAL_DIR` at a temp directory and removes it in `afterAll`; test users are
    cascade-deleted as in the other suites.
- **S3Storage** is a thin SDK wrapper and is **not** e2e-tested locally (no bucket). A MinIO-backed
  integration test is a documented later option.
- **Admin:** manual in-browser — the image renders in the verification queue; PDF opens in a tab.
- **Flutter:** `flutter analyze` clean; pixel-verify the pick/upload/attached state on the release-web
  build (web falls back to the file chooser).

## Env additions (`.env` / `.env.example`; `STORAGE_S3_*` values not committed)

```
STORAGE_DRIVER=local
STORAGE_LOCAL_DIR=../.dev/uploads
UPLOAD_MAX_BYTES=8388608
# --- production (S3-compatible; leave blank in dev) ---
# STORAGE_S3_ENDPOINT=            # set for R2 / MinIO; omit for AWS S3
# STORAGE_S3_REGION=
# STORAGE_S3_BUCKET=
# STORAGE_S3_ACCESS_KEY_ID=
# STORAGE_S3_SECRET_ACCESS_KEY=
# STORAGE_S3_FORCE_PATH_STYLE=false   # true for MinIO
```

## New dependencies

- API: `@aws-sdk/client-s3` (S3 driver), `@types/multer` (types; multer ships with
  `@nestjs/platform-express`). Install with the serialized retry loop (flaky network).
- Flutter: `file_picker` (result slip: image/PDF), `image_picker` (live photo: camera).

## Out of scope (follow-ups)

- Tutor-side re-viewing of their own uploaded documents.
- MinIO-backed integration test for `S3Storage`.
- Virus/malware scanning of uploads.
