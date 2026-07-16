# Verification File Upload + Object Storage — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the `app-upload://` placeholder refs with real file upload to object storage, and let staff view tutors' verification documents (result slip + live photo) in the admin console.

**Architecture:** A swappable `StorageProvider` (LocalDisk for dev, S3-compatible for prod), mirroring the existing `MomoGateway` pattern. Files are proxied through the API (multipart upload → server-generated key → stored bytes). Staff view documents through a staff-authenticated streaming endpoint; the admin console fetches the bytes with the bearer token and renders them. No schema migration — `verification_document.file_ref` now holds a storage key.

**Tech Stack:** NestJS 11 + Prisma 7 (queries-only), `@aws-sdk/client-s3`, `multer` (via `@nestjs/platform-express`); React + Vite admin; Flutter (`file_picker` + `image_picker`).

**Spec:** `documentation/specs/2026-07-16-verification-file-upload-design.md`

## Global Constraints

- **Shell:** Windows PowerShell 5.1 + Git Bash. Call `npm` bare (`& npm` mangles to `pm`). Foreground `Start-Sleep` is blocked — poll with a Bash `until` loop.
- **Network is flaky:** wrap npm/pub installs in a retry loop (`npm install --maxsockets=1 --fetch-retries=10 <pkg>`; re-run `flutter pub get` until it succeeds).
- **No git:** the repo is not git-initialized. Every "Checkpoint" below means *build + tests green*, not a commit. Do not run `git` commands.
- **Prisma 7:** model names are snake_case (`prisma.verification_document`, `prisma.tutor_profile`); model/enum values import from `../generated/prisma/client`; types used in decorated params must be `import type` (TS1272); all ids are BigInt (API returns them as strings). `PrismaModule` is `@Global` — inject `PrismaService` directly, no import needed.
- **ConfigModule is global** (`isGlobal: true`, reads repo-root `.env`). Inject `ConfigService` anywhere without importing ConfigModule.
- **e2e are HTTP integration tests** against a *running* server (Prisma 7's WASM query compiler can't load in Jest's VM). Run: build API → start `node dist/main.js` → `npm run test:e2e`. `test/jest-e2e.json` has `maxWorkers: 1` (suites share one dev DB). Unit tests (`*.spec.ts` under `src/`, no Prisma boot) run via `npm test`.
- **API run:** `cd api; npm run build; $env:SUBSCRIPTION_PRICE_ZMW='150'; node dist/main.js` (port 3000). The price placeholder is needed only so the subscriptions e2e suite passes; upload/view need no price.
- **Admin Vite TS:** `erasableSyntaxOnly` (no constructor param-properties) + `verbatimModuleSyntax` (inline `type` imports) + `noUnusedLocals`.
- **Flutter SDK** 3.44.6 / Dart 3.12.2 at `C:\Users\Administrator\flutter` — NOT on PATH; prepend `C:\Users\Administrator\flutter\bin` to `$env:PATH` in every command. Web preview: `flutter run -d web-server --release --web-port=<p>`.
- **Upload limits (verbatim):** `UPLOAD_MAX_BYTES` default `8388608` (8 MiB, enforced in the service → 400). Multer hard ceiling constant `26214400` (25 MiB, abuse guard). Allowed mimetypes: `live_photo` → `image/jpeg|image/png|image/webp`; `result_slip` → those **plus** `application/pdf`. Ext map: jpeg→`jpg`, png→`png`, webp→`webp`, pdf→`pdf`.
- **Storage keys** are server-generated: `verification/<tutorId>/<uuid>.<ext>`. Never build a key from a client filename.

---

## File Structure

**API — new (`api/src/storage/`)**
- `storage.provider.ts` — `StorageProvider` interface, `STORAGE_PROVIDER` token, `StoredObject`, `StorageObjectNotFoundError`.
- `mime.ts` — mime↔ext maps, `allowedMimes(type)`, `extForMime`, `mimeForKey`, `keyFor`.
- `local-disk.storage.ts` — `LocalDiskStorage`.
- `s3.storage.ts` — `S3Storage` + `S3Config`.
- `storage.module.ts` — `createStorageProvider(config)` factory + `StorageModule`.
- `local-disk.storage.spec.ts`, `mime.spec.ts`, `storage.module.spec.ts` — unit tests.

**API — new upload (`api/src/profiles/`)**
- `dto/upload-verification-document.dto.ts` — `type` field.
- `verification-upload.service.ts` — validate + store.
- `verification-upload.controller.ts` — `POST /api/me/verification-documents`.

**API — modified**
- `profiles/profiles.module.ts` — import StorageModule; register upload controller/service.
- `profiles/profiles.service.ts` — best-effort delete of superseded doc bytes on re-submit.
- `profiles/dto/submit-verification.dto.ts` — refresh stale comment.
- `admin/admin-verification.service.ts` — `getDocumentContent(id)`.
- `admin/admin.controller.ts` — `GET verification-documents/:id/content`.
- `admin/admin.module.ts` — import StorageModule.

**API — new test**
- `test/uploads.e2e-spec.ts`.

**Admin console**
- `admin/src/api.ts` — `getBlob(path)` helper.
- `admin/src/components/DocThumb.tsx` — new: fetch blob → render image/PDF link.
- `admin/src/pages/Verifications.tsx` — use `DocThumb`.

**Flutter**
- `app/pubspec.yaml` — add `file_picker`, `image_picker`.
- `app/lib/core/api_client.dart` — `postMultipart(...)`.
- `app/lib/core/peer_api.dart` — `uploadVerificationDocument(...)`.
- `app/lib/features/tutor/verification_screen.dart` — wire pickers + upload.

**Config**
- `.env`, `.env.example` — storage vars.

---

## Task 1: Storage interface, mime helpers, LocalDiskStorage

**Files:**
- Create: `api/src/storage/storage.provider.ts`, `api/src/storage/mime.ts`, `api/src/storage/local-disk.storage.ts`
- Test: `api/src/storage/mime.spec.ts`, `api/src/storage/local-disk.storage.spec.ts`

**Interfaces:**
- Produces:
  - `interface StorageProvider { put(key: string, body: Buffer, contentType: string): Promise<void>; getObject(key: string): Promise<StoredObject>; delete(key: string): Promise<void>; }`
  - `interface StoredObject { body: Buffer; contentType: string; }`
  - `class StorageObjectNotFoundError extends Error`
  - `const STORAGE_PROVIDER: symbol`
  - `mime.ts`: `allowedMimes(type: doc_type): Set<string>`, `extForMime(mime: string): string`, `mimeForKey(key: string): string`, `keyFor(tutorId: string, type: doc_type, mime: string): string`

- [ ] **Step 1: Write `storage.provider.ts`**

```typescript
/** Persisted object storage behind a swappable driver (local disk in dev, S3 in prod). */
export interface StoredObject {
  body: Buffer;
  contentType: string;
}

export interface StorageProvider {
  /** Store bytes under an exact key. Overwrites if the key already exists. */
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** Read an object. Throws StorageObjectNotFoundError if the key is absent. */
  getObject(key: string): Promise<StoredObject>;
  /** Best-effort delete. Never throws if the key is already gone. */
  delete(key: string): Promise<void>;
}

/** Thrown by getObject when the key does not exist, so callers can map it to a 404. */
export class StorageObjectNotFoundError extends Error {
  constructor(key: string) {
    super(`Storage object not found: ${key}`);
    this.name = 'StorageObjectNotFoundError';
  }
}

/** DI token for the selected StorageProvider (mirrors MOMO_GATEWAY). */
export const STORAGE_PROVIDER = Symbol('STORAGE_PROVIDER');
```

- [ ] **Step 2: Write `mime.ts`**

```typescript
import { randomUUID } from 'crypto';
import { doc_type } from '../generated/prisma/client';

const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

const EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
};

/** Which mimetypes are accepted for a given document type. Result slips also allow PDF. */
export function allowedMimes(type: doc_type): Set<string> {
  const base = new Set<string>(IMAGE_MIMES);
  if (type === doc_type.result_slip) base.add('application/pdf');
  return base;
}

/** File extension for a mimetype (no dot). Throws for unsupported mimetypes. */
export function extForMime(mime: string): string {
  const ext = MIME_TO_EXT[mime];
  if (!ext) throw new Error(`No extension mapping for mimetype: ${mime}`);
  return ext;
}

/** Best-effort mimetype from a storage key's extension; octet-stream fallback. */
export function mimeForKey(key: string): string {
  const ext = key.split('.').pop()?.toLowerCase() ?? '';
  return EXT_TO_MIME[ext] ?? 'application/octet-stream';
}

/** Server-generated key. Never derived from a client filename. */
export function keyFor(tutorId: string, type: doc_type, mime: string): string {
  return `verification/${tutorId}/${randomUUID()}.${extForMime(mime)}`;
}
```

- [ ] **Step 3: Write `mime.spec.ts` (failing)**

```typescript
import { allowedMimes, extForMime, mimeForKey, keyFor } from './mime';
import { doc_type } from '../generated/prisma/client';

describe('mime helpers', () => {
  it('allows PDF only for result slips', () => {
    expect(allowedMimes(doc_type.result_slip).has('application/pdf')).toBe(true);
    expect(allowedMimes(doc_type.live_photo).has('application/pdf')).toBe(false);
    expect(allowedMimes(doc_type.live_photo).has('image/png')).toBe(true);
  });

  it('maps mimetypes to extensions and back from keys', () => {
    expect(extForMime('image/jpeg')).toBe('jpg');
    expect(mimeForKey('verification/1/abc.png')).toBe('image/png');
    expect(mimeForKey('verification/1/abc.pdf')).toBe('application/pdf');
    expect(mimeForKey('verification/1/abc.xyz')).toBe('application/octet-stream');
  });

  it('builds a namespaced, extension-correct key', () => {
    const key = keyFor('42', doc_type.result_slip, 'application/pdf');
    expect(key).toMatch(/^verification\/42\/[0-9a-f-]{36}\.pdf$/);
  });
});
```

- [ ] **Step 4: Write `local-disk.storage.ts`**

```typescript
import { promises as fs } from 'fs';
import * as path from 'path';
import { StorageProvider, StoredObject, StorageObjectNotFoundError } from './storage.provider';
import { mimeForKey } from './mime';

/** Filesystem-backed storage for dev. Content-type is re-derived from the key extension. */
export class LocalDiskStorage implements StorageProvider {
  constructor(private readonly root: string) {}

  private resolve(key: string): string {
    if (key.includes('..')) throw new Error(`Illegal storage key: ${key}`);
    return path.join(this.root, key);
  }

  async put(key: string, body: Buffer, _contentType: string): Promise<void> {
    const full = this.resolve(key);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, body);
  }

  async getObject(key: string): Promise<StoredObject> {
    const full = this.resolve(key);
    try {
      const body = await fs.readFile(full);
      return { body, contentType: mimeForKey(key) };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new StorageObjectNotFoundError(key);
      throw e;
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await fs.unlink(this.resolve(key));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }
}
```

- [ ] **Step 5: Write `local-disk.storage.spec.ts` (failing)**

```typescript
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LocalDiskStorage } from './local-disk.storage';
import { StorageObjectNotFoundError } from './storage.provider';

describe('LocalDiskStorage', () => {
  let root: string;
  let store: LocalDiskStorage;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'pt-store-'));
    store = new LocalDiskStorage(root);
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('round-trips bytes with a derived content-type', async () => {
    const key = 'verification/1/x.png';
    await store.put(key, Buffer.from([1, 2, 3]), 'image/png');
    const got = await store.getObject(key);
    expect(got.body).toEqual(Buffer.from([1, 2, 3]));
    expect(got.contentType).toBe('image/png');
  });

  it('throws StorageObjectNotFoundError for a missing key', async () => {
    await expect(store.getObject('verification/1/missing.png')).rejects.toBeInstanceOf(
      StorageObjectNotFoundError,
    );
  });

  it('delete is idempotent and rejects path traversal', async () => {
    await expect(store.delete('verification/1/missing.png')).resolves.toBeUndefined();
    await expect(store.put('../evil.png', Buffer.from([0]), 'image/png')).rejects.toThrow();
  });
});
```

- [ ] **Step 6: Run unit tests — verify pass**

Run: `cd api; npm test -- storage`
Expected: `mime.spec.ts` and `local-disk.storage.spec.ts` PASS.

- [ ] **Step 7: Checkpoint** — `npm test -- storage` green.

---

## Task 2: S3Storage + StorageModule

**Files:**
- Create: `api/src/storage/s3.storage.ts`, `api/src/storage/storage.module.ts`
- Test: `api/src/storage/storage.module.spec.ts`
- Install: `@aws-sdk/client-s3`, `@types/multer`

**Interfaces:**
- Consumes: `StorageProvider`, `StorageObjectNotFoundError`, `mimeForKey` (Task 1).
- Produces:
  - `class S3Storage implements StorageProvider`, `interface S3Config`
  - `function createStorageProvider(config: ConfigService): StorageProvider`
  - `class StorageModule` (provides + exports `STORAGE_PROVIDER`)

- [ ] **Step 1: Install dependencies (retry loop for flaky network)**

Run:
```
cd api
npm install --maxsockets=1 --fetch-retries=10 @aws-sdk/client-s3
npm install --maxsockets=1 --fetch-retries=10 --save-dev @types/multer
```
Expected: both added to `package.json`. Re-run on ECONNRESET until they succeed.

- [ ] **Step 2: Write `s3.storage.ts`**

```typescript
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { StorageProvider, StoredObject, StorageObjectNotFoundError } from './storage.provider';
import { mimeForKey } from './mime';

export interface S3Config {
  endpoint?: string; // set for R2 / MinIO; omit for AWS S3
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean; // true for MinIO
}

/** S3-compatible storage (AWS S3 / Cloudflare R2 / MinIO). Not e2e-tested locally. */
export class S3Storage implements StorageProvider {
  private readonly client: S3Client;

  constructor(private readonly cfg: S3Config) {
    this.client = new S3Client({
      region: cfg.region,
      endpoint: cfg.endpoint || undefined,
      forcePathStyle: cfg.forcePathStyle,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    });
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({ Bucket: this.cfg.bucket, Key: key, Body: body, ContentType: contentType }),
    );
  }

  async getObject(key: string): Promise<StoredObject> {
    try {
      const r = await this.client.send(new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
      const bytes = await r.Body!.transformToByteArray();
      return { body: Buffer.from(bytes), contentType: r.ContentType ?? mimeForKey(key) };
    } catch (e) {
      const err = e as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (err.name === 'NoSuchKey' || err.$metadata?.httpStatusCode === 404) {
        throw new StorageObjectNotFoundError(key);
      }
      throw e;
    }
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
  }
}
```

- [ ] **Step 3: Write `storage.module.ts`**

```typescript
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as path from 'path';
import { STORAGE_PROVIDER, StorageProvider } from './storage.provider';
import { LocalDiskStorage } from './local-disk.storage';
import { S3Storage } from './s3.storage';

/** Picks the storage driver from env — `local` (default) or `s3`. */
export function createStorageProvider(config: ConfigService): StorageProvider {
  const driver = (config.get<string>('STORAGE_DRIVER') ?? 'local').toLowerCase();
  if (driver === 's3') {
    const req = (k: string): string => {
      const v = config.get<string>(k);
      if (!v) throw new Error(`Missing ${k} (required for STORAGE_DRIVER=s3)`);
      return v;
    };
    return new S3Storage({
      endpoint: config.get<string>('STORAGE_S3_ENDPOINT') || undefined,
      region: config.get<string>('STORAGE_S3_REGION') ?? 'auto',
      bucket: req('STORAGE_S3_BUCKET'),
      accessKeyId: req('STORAGE_S3_ACCESS_KEY_ID'),
      secretAccessKey: req('STORAGE_S3_SECRET_ACCESS_KEY'),
      forcePathStyle: (config.get<string>('STORAGE_S3_FORCE_PATH_STYLE') ?? 'false') === 'true',
    });
  }
  const dir = config.get<string>('STORAGE_LOCAL_DIR') ?? '../.dev/uploads';
  return new LocalDiskStorage(path.resolve(process.cwd(), dir));
}

@Module({
  providers: [
    { provide: STORAGE_PROVIDER, inject: [ConfigService], useFactory: createStorageProvider },
  ],
  exports: [STORAGE_PROVIDER],
})
export class StorageModule {}
```

- [ ] **Step 4: Write `storage.module.spec.ts` (failing)**

```typescript
import { ConfigService } from '@nestjs/config';
import { createStorageProvider } from './storage.module';
import { LocalDiskStorage } from './local-disk.storage';
import { S3Storage } from './s3.storage';

const cfgOf = (map: Record<string, string>): ConfigService =>
  ({ get: (k: string) => map[k] }) as unknown as ConfigService;

describe('createStorageProvider', () => {
  it('defaults to LocalDiskStorage', () => {
    expect(createStorageProvider(cfgOf({}))).toBeInstanceOf(LocalDiskStorage);
  });

  it('builds S3Storage when STORAGE_DRIVER=s3', () => {
    const provider = createStorageProvider(
      cfgOf({
        STORAGE_DRIVER: 's3',
        STORAGE_S3_REGION: 'auto',
        STORAGE_S3_BUCKET: 'b',
        STORAGE_S3_ACCESS_KEY_ID: 'k',
        STORAGE_S3_SECRET_ACCESS_KEY: 's',
      }),
    );
    expect(provider).toBeInstanceOf(S3Storage);
  });

  it('throws when s3 config is incomplete', () => {
    expect(() => createStorageProvider(cfgOf({ STORAGE_DRIVER: 's3' }))).toThrow(/STORAGE_S3_BUCKET/);
  });
});
```

- [ ] **Step 5: Run — verify pass**

Run: `cd api; npm test -- storage.module`
Expected: PASS (3 tests).

- [ ] **Step 6: Checkpoint** — `npm test -- storage` all green; `npm run build` clean.

---

## Task 3: Upload endpoint `POST /api/me/verification-documents`

**Files:**
- Create: `api/src/profiles/dto/upload-verification-document.dto.ts`, `api/src/profiles/verification-upload.service.ts`, `api/src/profiles/verification-upload.controller.ts`
- Modify: `api/src/profiles/profiles.module.ts`
- Test: `api/test/uploads.e2e-spec.ts`

**Interfaces:**
- Consumes: `STORAGE_PROVIDER`, `StorageProvider` (Task 1); `allowedMimes`, `keyFor` (Task 1); `StorageModule` (Task 2).
- Produces: `POST /api/me/verification-documents` (multipart: `file` binary + `type` text) → `201 { key: string }`. Errors: 400 (bad type / unsupported mimetype / oversize / missing file), 403 (not a tutor).

- [ ] **Step 1: Write the DTO**

`api/src/profiles/dto/upload-verification-document.dto.ts`
```typescript
import { IsIn } from 'class-validator';
import { doc_type } from '../../generated/prisma/client';

/** Which document slot this upload fills. Multipart text field alongside the `file` part. */
export class UploadVerificationDocumentDto {
  @IsIn([doc_type.result_slip, doc_type.live_photo])
  type!: doc_type;
}
```

- [ ] **Step 2: Write the service**

`api/src/profiles/verification-upload.service.ts`
```typescript
import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';
import { STORAGE_PROVIDER, StorageProvider } from '../storage/storage.provider';
import { allowedMimes, keyFor } from '../storage/mime';
import { doc_type } from '../generated/prisma/client';

const DEFAULT_MAX_BYTES = 8388608; // 8 MiB

@Injectable()
export class VerificationUploadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  /** Store one verification document for the calling tutor; returns its storage key. */
  async upload(userId: string, type: doc_type, file?: Express.Multer.File): Promise<{ key: string }> {
    const uid = toBigId(userId);
    const tp = await this.prisma.tutor_profile.findUnique({
      where: { user_id: uid },
      select: { user_id: true },
    });
    if (!tp) throw new ForbiddenException('Only tutors can upload verification documents');
    if (!file) throw new BadRequestException('No file uploaded');
    if (!allowedMimes(type).has(file.mimetype)) {
      throw new BadRequestException(`Unsupported file type for ${type}: ${file.mimetype}`);
    }
    const max = Number(this.config.get<string>('UPLOAD_MAX_BYTES') ?? DEFAULT_MAX_BYTES);
    if (file.size > max) throw new BadRequestException('File is too large');

    const key = keyFor(uid.toString(), type, file.mimetype);
    await this.storage.put(key, file.buffer, file.mimetype);
    return { key };
  }
}
```

- [ ] **Step 3: Write the controller**

`api/src/profiles/verification-upload.controller.ts`
```typescript
import {
  Body,
  Controller,
  HttpCode,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { VerificationUploadService } from './verification-upload.service';
import { UploadVerificationDocumentDto } from './dto/upload-verification-document.dto';
import type { AuthUser } from '../auth/types';

// Hard ceiling (abuse guard). The real per-file limit (UPLOAD_MAX_BYTES) is enforced in the service.
const MULTER_CEILING_BYTES = 26214400; // 25 MiB

@UseGuards(JwtAuthGuard)
@Controller('me')
export class VerificationUploadController {
  constructor(private readonly uploads: VerificationUploadService) {}

  @Post('verification-documents')
  @HttpCode(201)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MULTER_CEILING_BYTES } }))
  upload(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: UploadVerificationDocumentDto,
  ) {
    return this.uploads.upload(user.userId, dto.type, file);
  }
}
```

- [ ] **Step 4: Wire the module**

Modify `api/src/profiles/profiles.module.ts` to:
```typescript
import { Module } from '@nestjs/common';
import { ProfilesService } from './profiles.service';
import { StudentProfileController } from './student-profile.controller';
import { TutorProfileController } from './tutor-profile.controller';
import { VerificationUploadController } from './verification-upload.controller';
import { VerificationUploadService } from './verification-upload.service';
import { AuthModule } from '../auth/auth.module';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [AuthModule, StorageModule], // AuthModule for JwtAuthGuard; StorageModule for uploads
  controllers: [StudentProfileController, TutorProfileController, VerificationUploadController],
  providers: [ProfilesService, VerificationUploadService],
})
export class ProfilesModule {}
```

- [ ] **Step 5: Write the e2e spec (upload cases)**

`api/test/uploads.e2e-spec.ts`
```typescript
import request from 'supertest';
import { Client } from 'pg';

/**
 * Verification document upload + staff viewing against a RUNNING server (LocalDisk driver).
 * See app.e2e-spec.ts for the HTTP-integration rationale.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL = process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';
const password = 'SuperSecret123';
const tag = `upl_${Date.now()}`;

// A valid 1x1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

describe('Verification uploads (e2e)', () => {
  let db: Client;
  let tutorTok: string;
  let studentTok: string;

  const post = (p: string, tok: string) => request(BASE).post(p).set('Authorization', `Bearer ${tok}`);
  const get = (p: string, tok: string) => request(BASE).get(p).set('Authorization', `Bearer ${tok}`);

  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${name}@peertute.test`, password, name, phone: '+260970008000' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
    const tutor = await signup('Tutor');
    const student = await signup('Student');
    tutorTok = tutor.token;
    studentTok = student.token;

    const unis = await get('/api/universities', tutorTok).expect(200);
    const schools = await get(`/api/universities/${unis.body[0].id}/schools`, tutorTok).expect(200);
    const programs = await get(`/api/schools/${schools.body[0].id}/programs`, tutorTok).expect(200);
    const courses = await get(`/api/programs/${programs.body[0].id}/courses`, tutorTok).expect(200);
    await post('/api/me/tutor-registration', tutorTok)
      .send({ universityId: unis.body[0].id, defaultRate: 100, courseIds: [courses.body[0].id] })
      .expect(201);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('uploads two documents and submits for verification', async () => {
    const slip = await post('/api/me/verification-documents', tutorTok)
      .field('type', 'result_slip')
      .attach('file', PNG, { filename: 'slip.png', contentType: 'image/png' })
      .expect(201);
    expect(slip.body.key).toMatch(/^verification\/\d+\/[0-9a-f-]{36}\.png$/);

    const photo = await post('/api/me/verification-documents', tutorTok)
      .field('type', 'live_photo')
      .attach('file', PNG, { filename: 'me.png', contentType: 'image/png' })
      .expect(201);

    await post('/api/me/tutor-verification', tutorTok)
      .send({ resultSlipRef: slip.body.key, livePhotoRef: photo.body.key })
      .expect(200)
      .then((r) => expect(r.body.verificationState).toBe('pending'));
  });

  it('rejects an unsupported mimetype and an oversize file', async () => {
    await post('/api/me/verification-documents', tutorTok)
      .field('type', 'live_photo')
      .attach('file', Buffer.from('hello'), { filename: 'x.txt', contentType: 'text/plain' })
      .expect(400);

    const big = Buffer.alloc(9 * 1024 * 1024, 1); // 9 MiB > 8 MiB
    await post('/api/me/verification-documents', tutorTok)
      .field('type', 'result_slip')
      .attach('file', big, { filename: 'big.png', contentType: 'image/png' })
      .expect(400);
  });

  it('forbids a non-tutor from uploading', async () => {
    await post('/api/me/verification-documents', studentTok)
      .field('type', 'result_slip')
      .attach('file', PNG, { filename: 'slip.png', contentType: 'image/png' })
      .expect(403);
  });
});
```

- [ ] **Step 6: Build, start server, run e2e — verify pass**

Run (PowerShell):
```
cd api; npm run build
```
Then start the server in the background:
```
$env:SUBSCRIPTION_PRICE_ZMW='150'; node dist/main.js
```
Wait for health (Bash): `until curl -s http://127.0.0.1:3000/api/health | grep -q '"db":"up"'; do sleep 1; done`
Then: `cd api; npm run test:e2e -- uploads`
Expected: `uploads.e2e-spec.ts` PASS (3 tests). (`app.controller.spec.ts` is unit-only and unaffected.)

- [ ] **Step 7: Checkpoint** — uploads e2e green; full `npm run test:e2e` still green.

---

## Task 4: Best-effort cleanup of superseded document bytes

**Files:**
- Modify: `api/src/profiles/profiles.service.ts`, `api/src/profiles/dto/submit-verification.dto.ts`

**Interfaces:**
- Consumes: `STORAGE_PROVIDER`, `StorageProvider` (Task 1). ProfilesModule already imports StorageModule (Task 3).

- [ ] **Step 1: Inject the storage provider into ProfilesService**

In `api/src/profiles/profiles.service.ts`, add imports near the other imports:
```typescript
import { Inject } from '@nestjs/common';
import { STORAGE_PROVIDER, StorageProvider } from '../storage/storage.provider';
```
(If `Inject` is already imported from `@nestjs/common`, add it to that existing import instead of a new line.)

Add the constructor parameter (keep existing params):
```typescript
  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}
```
(If the current constructor has only `prisma`, this replaces it. If it already has more params, append the `@Inject(STORAGE_PROVIDER)` param.)

- [ ] **Step 2: Delete superseded bytes on re-submit**

Replace the body of `submitVerification` in `api/src/profiles/profiles.service.ts` with:
```typescript
  async submitVerification(userId: string, dto: SubmitVerificationDto) {
    const uid = toBigId(userId);
    await this.assertTutorExists(uid);

    // Capture the keys of any prior pending docs so we can purge their bytes after the swap.
    const superseded = await this.prisma.verification_document.findMany({
      where: { tutor_id: uid, status: 'pending' },
      select: { file_ref: true },
    });

    await this.prisma.$transaction([
      this.prisma.verification_document.deleteMany({
        where: { tutor_id: uid, status: 'pending' },
      }),
      this.prisma.verification_document.create({
        data: { tutor_id: uid, type: doc_type.result_slip, file_ref: dto.resultSlipRef },
      }),
      this.prisma.verification_document.create({
        data: { tutor_id: uid, type: doc_type.live_photo, file_ref: dto.livePhotoRef },
      }),
      this.prisma.tutor_profile.update({
        where: { user_id: uid },
        data: { verification_state: verification_status.pending },
      }),
    ]);

    // Best-effort: never fail the submit because an orphaned blob could not be deleted.
    for (const doc of superseded) {
      if (doc.file_ref === dto.resultSlipRef || doc.file_ref === dto.livePhotoRef) continue;
      try {
        await this.storage.delete(doc.file_ref);
      } catch {
        /* orphan cleanup is non-critical */
      }
    }
    return this.getTutorProfile(userId);
  }
```

- [ ] **Step 3: Refresh the stale DTO comment**

In `api/src/profiles/dto/submit-verification.dto.ts`, replace the doc comment:
```typescript
/**
 * A tutor submits for verification (FR-3.4). The refs are storage keys returned by
 * POST /api/me/verification-documents (the client uploads the bytes first). The API stores
 * only the key; staff view the documents in the admin app.
 */
```

- [ ] **Step 4: Build, restart server, run e2e — verify pass**

Run: `cd api; npm run build` → restart `node dist/main.js` (kill the old one first: `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*dist/main.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`) → `npm run test:e2e`
Expected: all suites green (uploads + the existing 10 suites).

- [ ] **Step 5: Checkpoint** — full e2e green.

---

## Task 5: Staff document-view endpoint

**Files:**
- Modify: `api/src/admin/admin-verification.service.ts`, `api/src/admin/admin.controller.ts`, `api/src/admin/admin.module.ts`
- Test: extend `api/test/uploads.e2e-spec.ts`

**Interfaces:**
- Consumes: `STORAGE_PROVIDER`, `StorageProvider`, `StorageObjectNotFoundError`, `StoredObject` (Task 1); `StorageModule` (Task 2); existing `listPending` (returns `documents[].id`).
- Produces: `GET /api/admin/verification-documents/:id/content` → `200` streamed bytes with `Content-Type` + `Cache-Control: private, no-store`; `404` if the row or object is missing.

- [ ] **Step 1: Add `getDocumentContent` to AdminVerificationService**

In `api/src/admin/admin-verification.service.ts`, add imports:
```typescript
import { Inject } from '@nestjs/common';
import { STORAGE_PROVIDER, StorageProvider, StoredObject, StorageObjectNotFoundError } from '../storage/storage.provider';
```
Add the storage dependency to the constructor (keep existing `prisma`, `audit`):
```typescript
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}
```
Add the method (before the closing brace / near `assertTutor`):
```typescript
  /** Load a verification document's bytes for staff review (FR-9.4). */
  async getDocumentContent(documentId: string): Promise<StoredObject> {
    const id = toBigId(documentId, 'documentId');
    const doc = await this.prisma.verification_document.findUnique({
      where: { id },
      select: { file_ref: true },
    });
    if (!doc) throw new NotFoundException('Document not found');
    try {
      return await this.storage.getObject(doc.file_ref);
    } catch (e) {
      if (e instanceof StorageObjectNotFoundError) throw new NotFoundException('Document file not found');
      throw e;
    }
  }
```
(`toBigId` and `NotFoundException` are already imported in this file.)

- [ ] **Step 2: Add the controller route**

In `api/src/admin/admin.controller.ts`, extend the `@nestjs/common` import to include `Res`, and add an express Response type import:
```typescript
import type { Response } from 'express';
```
Add the handler inside `AdminController` (in the verification section):
```typescript
  @Get('verification-documents/:id/content')
  async documentContent(@Param('id') id: string, @Res() res: Response) {
    const obj = await this.verification.getDocumentContent(id);
    res.set({
      'Content-Type': obj.contentType,
      'Content-Length': String(obj.body.length),
      'Cache-Control': 'private, no-store',
    });
    res.send(obj.body);
  }
```
(The class-level `@UseGuards(StaffJwtGuard, RolesGuard)` with no `@Roles` already restricts this to any authenticated staff — moderator+.)

- [ ] **Step 3: Import StorageModule into AdminModule**

In `api/src/admin/admin.module.ts`, add:
```typescript
import { StorageModule } from '../storage/storage.module';
```
and change the module `imports`:
```typescript
  imports: [JwtModule.register({}), StorageModule],
```

- [ ] **Step 4: Extend the e2e spec (view cases)**

Append this block inside the `describe('Verification uploads (e2e)', …)` in `api/test/uploads.e2e-spec.ts`, after the existing tests (still inside the describe):
```typescript
  it('lets staff fetch a document image, and 404s an unknown id', async () => {
    // Staff login (bootstrap admin).
    const login = await request(BASE)
      .post('/api/admin/auth/login')
      .send({ email: 'admin@peertute.local', password: 'ChangeMe123!' })
      .expect(201);
    const staffTok = login.body.accessToken as string;

    // Find our pending tutor's documents in the queue.
    const queue = await request(BASE)
      .get('/api/admin/verifications')
      .set('Authorization', `Bearer ${staffTok}`)
      .expect(200);
    const mine = queue.body.items.find((v: { email: string }) => v.email === `${tag}_Tutor@peertute.test`);
    expect(mine).toBeTruthy();
    const docId = mine.documents[0].id as string;

    const content = await request(BASE)
      .get(`/api/admin/verification-documents/${docId}/content`)
      .set('Authorization', `Bearer ${staffTok}`)
      .expect(200);
    expect(content.headers['content-type']).toContain('image/png');
    expect(Number(content.headers['content-length'])).toBeGreaterThan(0);

    await request(BASE)
      .get('/api/admin/verification-documents/99999999/content')
      .set('Authorization', `Bearer ${staffTok}`)
      .expect(404);
  });

  it('rejects a non-staff caller', async () => {
    await request(BASE)
      .get('/api/admin/verification-documents/1/content')
      .set('Authorization', `Bearer ${tutorTok}`)
      .expect(401);
  });
```
Note: supertest exposes a binary response body as a Buffer on `content.body` when the content-type is non-JSON; `.length` is the byte length.

- [ ] **Step 5: Build, restart server, run e2e — verify pass**

Run: `cd api; npm run build` → restart `node dist/main.js` → `npm run test:e2e -- uploads`
Expected: uploads spec PASS (5 tests). Then full `npm run test:e2e` green.

- [ ] **Step 6: Checkpoint** — full e2e green; `npm run build` clean.

---

## Task 6: Admin console — view documents

**Files:**
- Modify: `admin/src/api.ts`
- Create: `admin/src/components/DocThumb.tsx`
- Modify: `admin/src/pages/Verifications.tsx`

**Interfaces:**
- Consumes: `GET /api/admin/verification-documents/:id/content` (Task 5); `tokens`, `tryRefresh` pattern in `api.ts`.
- Produces: `export async function getBlob(path: string): Promise<Blob>`; `<DocThumb doc={{ id, type }} />`.

- [ ] **Step 1: Add `getBlob` to `admin/src/api.ts`**

Append (the module already defines `tokens`, `ApiError`, `tryRefresh`, `onUnauthorized`):
```typescript
/** Fetch a binary document (with token + one refresh retry) as a Blob. */
export async function getBlob(path: string, retry = true): Promise<Blob> {
  const headers: Record<string, string> = {}
  if (tokens.access) headers['Authorization'] = `Bearer ${tokens.access}`
  const res = await fetch(`/api${path}`, { headers })
  if (res.status === 401 && retry && tokens.refresh) {
    if (await tryRefresh()) return getBlob(path, false)
    tokens.clear()
    onUnauthorized?.()
    throw new ApiError(401, 'Your session has expired. Sign in again.')
  }
  if (!res.ok) throw new ApiError(res.status, res.statusText)
  return res.blob()
}
```

- [ ] **Step 2: Create `admin/src/components/DocThumb.tsx`**

```tsx
import { useEffect, useState } from 'react'
import { getBlob } from '../api'

/** Fetches a verification document by id and renders it (image inline, PDF as a link). */
export function DocThumb({ id, type }: { id: string; type: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [isPdf, setIsPdf] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let objectUrl: string | null = null
    let active = true
    getBlob(`/admin/verification-documents/${id}/content`)
      .then((blob) => {
        if (!active) return
        objectUrl = URL.createObjectURL(blob)
        setIsPdf(blob.type === 'application/pdf')
        setUrl(objectUrl)
      })
      .catch((e) => active && setError(e instanceof Error ? e.message : 'Failed to load'))
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [id])

  const label = type.replace(/_/g, ' ')
  if (error) return <span className="muted">{label}: {error}</span>
  if (!url) return <span className="muted">{label}: loading…</span>
  if (isPdf) return <a href={url} target="_blank" rel="noreferrer">{label} (open PDF)</a>
  return (
    <a href={url} target="_blank" rel="noreferrer" title={label}>
      <img src={url} alt={label} style={{ height: 96, borderRadius: 8, border: '1px solid var(--line)' }} />
    </a>
  )
}
```

- [ ] **Step 3: Use `DocThumb` in `admin/src/pages/Verifications.tsx`**

Add the import at the top:
```tsx
import { DocThumb } from '../components/DocThumb'
```
Replace the document-rendering line (the `v.documents.map((d) => …)` `<span>` that shows `d.fileRef`) with:
```tsx
                  {v.documents.map((d) => (
                    <DocThumb key={d.id} id={d.id} type={d.type} />
                  ))}
```

- [ ] **Step 4: Build the admin app — verify clean**

Run: `cd admin; npm run build`
Expected: build succeeds (no TS errors; note `erasableSyntaxOnly` + `verbatimModuleSyntax` — `type` imports are inline where needed).

- [ ] **Step 5: Manual browser verification**

With Postgres + API running, and a tutor who has uploaded + submitted (the e2e leaves none — create one via the app or curl, or reuse Task 7's app run): `cd admin; npm run dev` (port 5174) → log in as `admin@peertute.local` / `ChangeMe123!` → open **Verifications** → confirm the result-slip image renders as a thumbnail and a PDF (if used) opens in a new tab.
Expected: images visible in the queue; no console errors.

- [ ] **Step 6: Checkpoint** — admin build clean; images render in the queue.

---

## Task 7: Flutter — real picker + upload

**Files:**
- Modify: `app/pubspec.yaml`, `app/lib/core/api_client.dart`, `app/lib/core/peer_api.dart`, `app/lib/features/tutor/verification_screen.dart`

**Interfaces:**
- Consumes: `POST /api/me/verification-documents` (Task 3), `POST /api/me/tutor-verification`.
- Produces: `ApiClient.postMultipart(...)`, `PeerApi.uploadVerificationDocument(...)`.

- [ ] **Step 1: Add dependencies**

In `app/pubspec.yaml`, under `dependencies:` add (`http_parser` is imported directly by the multipart
code, so declare it to satisfy the `depend_on_referenced_packages` lint):
```yaml
  file_picker: ^8.1.4
  image_picker: ^1.1.2
  http_parser: ^4.0.2
```
Run (PowerShell, PATH-prefixed, retry on flaky network):
```
$env:PATH = "C:\Users\Administrator\flutter\bin;" + $env:PATH; cd app; flutter pub get
```
Expected: resolves successfully. Re-run until it does.

- [ ] **Step 2: Add `postMultipart` to `app/lib/core/api_client.dart`**

Add this method inside `ApiClient` (after `put`):
```dart
  /// Multipart upload with one transparent refresh retry. Returns the decoded JSON body.
  Future<dynamic> postMultipart(
    String path, {
    required String fileField,
    required String filename,
    required List<int> bytes,
    required String contentType,
    Map<String, String> fields = const {},
    bool retry = true,
  }) async {
    final res = await _rawMultipart(path, fileField, filename, bytes, contentType, fields);
    if (res.statusCode == 401 && retry && _refresh != null) {
      if (await _tryRefresh()) {
        return postMultipart(path,
            fileField: fileField,
            filename: filename,
            bytes: bytes,
            contentType: contentType,
            fields: fields,
            retry: false);
      }
      await clearTokens();
      onUnauthorized?.call();
      throw ApiException(401, 'Your session has expired. Please sign in again.');
    }
    if (res.statusCode >= 400) throw _errorFrom(res);
    if (res.body.isEmpty) return null;
    return jsonDecode(res.body);
  }

  Future<http.Response> _rawMultipart(String path, String fileField, String filename,
      List<int> bytes, String contentType, Map<String, String> fields) async {
    final uri = Uri.parse('${AppConfig.apiBaseUrl}$path');
    final req = http.MultipartRequest('POST', uri);
    if (_access != null) req.headers['Authorization'] = 'Bearer $_access';
    req.fields.addAll(fields);
    req.files.add(http.MultipartFile.fromBytes(
      fileField,
      bytes,
      filename: filename,
      contentType: MediaType.parse(contentType),
    ));
    final streamed = await req.send();
    return http.Response.fromStream(streamed);
  }
```
Add the imports at the top of the file (the `http_parser` package ships transitively with `http`):
```dart
import 'package:http_parser/http_parser.dart';
```

- [ ] **Step 3: Add `uploadVerificationDocument` to `app/lib/core/peer_api.dart`**

Add after `submitVerification`:
```dart
  /// Uploads one verification document (result slip or live photo); returns its storage key.
  Future<String> uploadVerificationDocument({
    required String type, // 'result_slip' | 'live_photo'
    required List<int> bytes,
    required String filename,
    required String contentType,
  }) async {
    final res = await _api.postMultipart(
      '/me/verification-documents',
      fileField: 'file',
      filename: filename,
      bytes: bytes,
      contentType: contentType,
      fields: {'type': type},
    );
    return (res as Map<String, dynamic>)['key'] as String;
  }
```

- [ ] **Step 4: Wire the pickers in `verification_screen.dart`**

Replace the state fields and `_submit`, and the two `_docTile` call sites. Full replacement of the relevant parts:

Imports (add at top):
```dart
import 'dart:typed_data';
import 'package:file_picker/file_picker.dart';
import 'package:image_picker/image_picker.dart';
```

Replace the state block:
```dart
  late final PeerApi _api = context.read<PeerApi>();
  late Future<MyTutorProfile> _future = _api.myTutorProfile();
  String? _slipKey;
  String? _photoKey;
  bool _slipBusy = false;
  bool _photoBusy = false;
  bool _submitting = false;

  static const _mimeByExt = {
    'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'png': 'image/png',
    'webp': 'image/webp', 'pdf': 'application/pdf',
  };
```

Replace `_submit` with:
```dart
  Future<void> _pickSlip() async {
    setState(() => _slipBusy = true);
    try {
      final r = await FilePicker.platform.pickFiles(
        type: FileType.custom,
        allowedExtensions: ['jpg', 'jpeg', 'png', 'webp', 'pdf'],
        withData: true,
      );
      final f = r?.files.single;
      if (f == null || f.bytes == null) return;
      final ext = (f.extension ?? 'png').toLowerCase();
      final key = await _api.uploadVerificationDocument(
        type: 'result_slip',
        bytes: f.bytes!,
        filename: f.name,
        contentType: _mimeByExt[ext] ?? 'application/octet-stream',
      );
      if (mounted) setState(() => _slipKey = key);
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _slipBusy = false);
    }
  }

  Future<void> _pickPhoto() async {
    setState(() => _photoBusy = true);
    try {
      final x = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 85);
      if (x == null) return;
      final Uint8List bytes = await x.readAsBytes();
      final ext = x.name.split('.').last.toLowerCase();
      final key = await _api.uploadVerificationDocument(
        type: 'live_photo',
        bytes: bytes,
        filename: x.name,
        contentType: _mimeByExt[ext] ?? 'image/jpeg',
      );
      if (mounted) setState(() => _photoKey = key);
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _photoBusy = false);
    }
  }

  Future<void> _submit() async {
    if (_slipKey == null || _photoKey == null) return;
    setState(() => _submitting = true);
    try {
      await _api.submitVerification(resultSlipRef: _slipKey!, livePhotoRef: _photoKey!);
      if (mounted) {
        showOk(context, 'Submitted for review');
        _slipKey = _photoKey = null;
        _reload();
      }
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }
```

Replace the two `_docTile(...)` call sites + the submit button `onPressed` in `_body`:
```dart
          _docTile('Stamped result slip', 'Image or PDF — proof you passed the course',
              _slipKey != null, _slipBusy, _pickSlip),
          const SizedBox(height: 12),
          _docTile('Live photo + ID', 'A selfie matched to your student ID',
              _photoKey != null, _photoBusy, _pickPhoto),
          const SizedBox(height: 24),
          FilledButton(
            onPressed: (_slipKey != null && _photoKey != null && !_submitting) ? _submit : null,
```

Replace the `_docTile` signature + icon/label to reflect a busy state:
```dart
  Widget _docTile(String title, String subtitle, bool attached, bool busy, VoidCallback onTap) {
    return InkWell(
      borderRadius: BorderRadius.circular(16),
      onTap: busy ? null : onTap,
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: AppColors.card,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: attached ? AppColors.teal : AppColors.line, width: attached ? 1.5 : 1),
        ),
        child: Row(children: [
          Icon(attached ? Icons.check_circle_rounded : Icons.upload_file_rounded,
              color: attached ? AppColors.teal : AppColors.inkSoft),
          const SizedBox(width: 14),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: const TextStyle(fontWeight: FontWeight.w600)),
              Text(subtitle, style: const TextStyle(color: AppColors.inkSoft, fontSize: 13)),
            ]),
          ),
          if (busy)
            const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2.2))
          else
            Text(attached ? 'Attached' : 'Attach',
                style: TextStyle(color: attached ? AppColors.teal : AppColors.inkSoft, fontWeight: FontWeight.w600, fontSize: 13)),
        ]),
      ),
    );
  }
```

Also update the class doc comment (lines 8-10) to drop "Real file capture/upload … is a follow-up":
```dart
/// Tutor verification (FR-3.4): upload a stamped result slip (image/PDF) + a live-photo-to-ID
/// selfie (camera) for staff review, then move the profile to 'pending'.
```

- [ ] **Step 5: Analyze — verify clean**

Run: `$env:PATH = "C:\Users\Administrator\flutter\bin;" + $env:PATH; cd app; flutter analyze`
Expected: "No issues found!"

- [ ] **Step 6: Manual pixel-verification (release web)**

Run: `flutter run -d web-server --release --web-port=5180 --web-hostname=localhost`. In the Browser pane, use a FRESH tab + reload once (CanvasKit stabilizes only then; clicks map 1:1 to screenshot pixels). Sign up → become a tutor → Profile → Verification → tap the result-slip tile (file chooser opens; pick an image) → tap live-photo tile (web: capture-hinted file chooser) → both show "Attached" → Submit → "Under review". Cross-check the image appears in the admin Verifications queue (Task 6).
Expected: upload succeeds; state → pending; document visible to staff.

- [ ] **Step 7: Checkpoint** — `flutter analyze` clean; end-to-end upload → staff view confirmed.

---

## Task 8: Environment + example config

**Files:**
- Modify: `.env`, `.env.example`

**Interfaces:**
- Consumes: keys read by `createStorageProvider` (Task 2) and `VerificationUploadService` (Task 3).

- [ ] **Step 1: Append storage config to `.env.example`**

```
# --- Object storage for verification documents (FR-3.4) ---
# Dev uses the local-disk driver; .dev/ is gitignored.
STORAGE_DRIVER=local
STORAGE_LOCAL_DIR=../.dev/uploads
UPLOAD_MAX_BYTES=8388608
# Production (S3-compatible; leave blank in dev). Secrets NOT committed.
# STORAGE_S3_ENDPOINT=            # set for R2 / MinIO; omit for AWS S3
# STORAGE_S3_REGION=
# STORAGE_S3_BUCKET=
# STORAGE_S3_ACCESS_KEY_ID=
# STORAGE_S3_SECRET_ACCESS_KEY=
# STORAGE_S3_FORCE_PATH_STYLE=false   # true for MinIO
```

- [ ] **Step 2: Append the same (local values only) to `.env`**

```
STORAGE_DRIVER=local
STORAGE_LOCAL_DIR=../.dev/uploads
UPLOAD_MAX_BYTES=8388608
```

- [ ] **Step 3: Verify the upload directory is gitignored**

Run: `grep -n "^.dev/" .gitignore`
Expected: `.dev/` present (so `.dev/uploads/` is ignored). No change needed.

- [ ] **Step 4: Checkpoint** — server boots (`node dist/main.js`), a manual upload writes under `.dev/uploads/verification/...`.

---

## Self-Review Notes (for the implementer)

- **Type consistency:** `StorageProvider` methods (`put`/`getObject`/`delete`), `StoredObject { body, contentType }`, and `keyFor(tutorId, type, mime)` are used identically in Tasks 3–5. The admin route depends on `listPending` already returning `documents[].id` (verified in `admin-verification.service.ts`).
- **No migration** is included by design — `file_ref` already stores a string.
- **Spec coverage:** storage abstraction (T1–2), upload proxy (T3), orphan cleanup (T4), staff view (T5), admin viewer (T6), Flutter picker/camera (T7), env (T8). S3Storage is intentionally not e2e-tested (no bucket) — documented in the spec.
