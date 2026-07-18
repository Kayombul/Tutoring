# Google Sign-In Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let students/tutors sign up and log in to the Flutter app with Google, reusing the existing JWT/refresh session model unchanged.

**Architecture:** A new `user_identity` table links Google identities to `app_user` rows; `password_hash` becomes nullable for Google-only accounts. A pluggable `GoogleVerifier` (real Google-auth-library implementation, with a `NODE_ENV`-gated sentinel-token bypass for e2e — see Task 2's note on why this differs from the spec's literal "MockGoogleVerifier class" framing) verifies ID tokens server-side. Two new `/auth/google` / `/auth/google/complete` endpoints handle existing-account login/auto-link (one step) and new-account signup (two steps, since Google doesn't supply the phone number the schema requires) — both funnel into the same `issueAuthResult()` every other auth path already uses. Flutter adds a Google button to login/signup and a one-field "add your phone" screen for new signups.

**Tech Stack:** NestJS + Prisma 7 (queries-only) + PostgreSQL (API, unchanged); `google-auth-library` (new API dep); Flutter + `google_sign_in` (new app dep); raw SQL migration (`db/migrations/`, schema is the contract).

**Spec:** `documentation/specs/2026-07-18-google-sign-in-design.md`

## Global Constraints

- **Shell:** Windows PowerShell 5.1 + Git Bash. Call `npm` bare (`& npm` mangles to `pm`). Foreground `Start-Sleep` is blocked — poll with a Bash `until` loop.
- **Flutter SDK** 3.44.6 / Dart 3.12.2 at `C:\Users\Administrator\flutter` — NOT on PATH; prepend `C:\Users\Administrator\flutter\bin` to `$env:PATH` in every command.
- **Repo is git-initialized**, work happens directly on `main` (no separate feature branch per the current project convention — confirm with the controller before starting if that's changed). Real commits at each task checkpoint.
- **Android package name is `com.peertute.peertute`** (verified from `app/android/app/build.gradle.kts` — the design spec's `com.peertute.app` was a guess and is wrong; use the real value everywhere, including any Cloud Console setup instructions you produce).
- **Prisma is queries-only** — the migration is the source of truth; after applying it, regenerate the client with `db:pull` + `db:gen` (never hand-edit `schema.prisma`).
- **DB dev workflow:** Postgres via `db/scripts/pg-dev.ps1 start` (portable, port 5433). Migrate: `cd db; npm run migrate`. Seed already applied from prior work — do not re-seed unless told to.
- **e2e tests are HTTP integration tests against a running server** (`npm run test:e2e` with `node dist/main.js` up) — Prisma 7's WASM query compiler can't load inside Jest's VM. This is why Task 2 uses a sentinel-token bypass instead of Nest's DI-override testing tools.
- **No public URLs, no secrets committed.** `GOOGLE_CLIENT_IDS`/`JWT_GOOGLE_PENDING_SECRET` follow the existing `.env`/`.env.example` pattern (blank/placeholder in the example file).
- **TS1272 pattern:** types used in a decorated constructor parameter need a separate `import type { X }` from the value import (e.g. `import { GOOGLE_VERIFIER }` + `import type { GoogleVerifier }`).
- **Real end-to-end Google sign-in (an actual Google account) cannot be verified in this session** — it needs Cloud Console credentials only the user can create. This plan builds and verifies everything up to that boundary.

---

## File Structure

**API — new**
- `db/migrations/0008_google_auth.sql` — `user_identity` table + `password_hash` nullable.
- `api/src/auth/google/google-verifier.ts` — `GoogleIdentity`/`GoogleVerifier` interface + `GOOGLE_VERIFIER` token.
- `api/src/auth/google/real-google-verifier.ts` — real implementation (google-auth-library + non-prod sentinel-token bypass).
- `api/src/auth/google/real-google-verifier.spec.ts` — unit test (sentinel decode; throws when unconfigured).
- `api/src/auth/google/google-auth.module.ts` — provides `GOOGLE_VERIFIER`.
- `api/src/auth/dto/google-auth.dto.ts`, `api/src/auth/dto/complete-google-auth.dto.ts`.
- `api/test/google-auth.e2e-spec.ts`.

**API — modified**
- `api/src/auth/types.ts` — add `GoogleAuthPendingResult`.
- `api/src/auth/auth.service.ts` — `googleAuth()`, `completeGoogleAuth()`, null-`password_hash` guard in `login()`.
- `api/src/auth/auth.controller.ts` — `POST /auth/google`, `POST /auth/google/complete`.
- `api/src/auth/auth.module.ts` — import `GoogleAuthModule`.
- `.env`, `.env.example` — new vars.

**Flutter (`app/`) — new**
- `lib/auth/google_sign_in_button.dart`.
- `lib/auth/screens/complete_google_signup_screen.dart`.
- `test/complete_google_signup_screen_test.dart`.

**Flutter — modified**
- `lib/auth/auth_service.dart` — `googleSignIn()`, `completeGoogleSignup()`, `GoogleAuthResult`/`GoogleSignInOutcome`.
- `lib/auth/screens/login_screen.dart`, `lib/auth/screens/signup_screen.dart` — add the Google button.
- `lib/core/config.dart` — `googleWebClientId` constant.
- `pubspec.yaml` — `google_sign_in` dependency.

---

## Task 1: Database migration — `user_identity` + nullable `password_hash`

**Files:**
- Create: `db/migrations/0008_google_auth.sql`

**Interfaces:**
- Produces: table `user_identity(id, user_id, provider, provider_subject, linked_at)` with `UNIQUE(provider, provider_subject)` and `UNIQUE(user_id, provider)`; `app_user.password_hash` now nullable. (Later tasks query this via the Prisma client generated from it — exact generated field/relation names are confirmed in Task 3's Step 1, not assumed here.)

- [ ] **Step 1: Write the migration**

```sql
-- PeerTute — Google Sign-In identity linking
-- PostgreSQL 14+ · depends on 0001_init.sql
--
-- A Google-only account has no password: password_hash becomes nullable (NULL = "no
-- password, must sign in via a linked identity provider"). user_identity is a separate
-- table (not columns bolted onto app_user) so multiple providers can link to one account
-- later without a further migration, and "how does this account authenticate" stays
-- explicit and queryable. phone stays NOT NULL — collected immediately after a Google
-- signup via a short follow-up step (see the API layer), not deferred.

BEGIN;

ALTER TABLE app_user ALTER COLUMN password_hash DROP NOT NULL;

CREATE TYPE identity_provider AS ENUM ('google');

CREATE TABLE user_identity (
    id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id          BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    provider         identity_provider NOT NULL,
    provider_subject TEXT NOT NULL,
    linked_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (provider, provider_subject),
    UNIQUE (user_id, provider)
);

CREATE INDEX idx_user_identity_user ON user_identity(user_id);

COMMIT;
```

- [ ] **Step 2: Apply the migration**

Start Postgres if not already running: `powershell -File db/scripts/pg-dev.ps1 start`, then
Run (from repo root): `cd db; npm run migrate`
Expected: output shows `0008_google_auth.sql` applied, no errors.

- [ ] **Step 3: Verify the schema change directly**

Run (Bash):
```bash
export PGPASSWORD=peertute
"C:/Users/Administrator/Desktop/PeerTute/.dev/pgsql/bin/psql.exe" -h 127.0.0.1 -p 5433 -U peertute -d peertute -c "\d user_identity" -c "\d app_user"
```
Expected: `user_identity` table listed with the columns/constraints above; `app_user.password_hash` shows nullable (no `not null` in its column description, unlike `email`/`name`/`phone`).

- [ ] **Step 4: Regenerate the Prisma client**

Run: `cd api; npm run db:pull; npm run db:gen`
Expected: both succeed with no errors. This updates `api/src/generated/prisma/` (gitignored) to include the `user_identity` model, the `identity_provider` enum, and the now-optional `password_hash` field.

- [ ] **Step 5: Confirm the API still builds**

Run: `cd api; npm run build`
Expected: succeeds (nothing references the new schema yet, this just confirms the regenerated client didn't break anything existing).

- [ ] **Step 6: Commit**

```bash
git add db/migrations/0008_google_auth.sql
git commit -m "feat(db): add user_identity table + nullable password_hash for Google Sign-In

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```
(The regenerated Prisma client under `api/src/generated/` is gitignored — nothing else to stage.)

---

## Task 2: `GoogleVerifier` — pluggable Google ID token verification

**Files:**
- Create: `api/src/auth/google/google-verifier.ts`
- Create: `api/src/auth/google/real-google-verifier.ts`
- Create: `api/src/auth/google/real-google-verifier.spec.ts`
- Create: `api/src/auth/google/google-auth.module.ts`

**Interfaces:**
- Consumes: nothing from Task 1 directly (this task is DB-independent).
- Produces: `interface GoogleIdentity { sub: string; email: string; emailVerified: boolean; name: string }`; `interface GoogleVerifier { verify(idToken: string): Promise<GoogleIdentity> }`; `const GOOGLE_VERIFIER: symbol`; `class RealGoogleVerifier implements GoogleVerifier` (constructor takes `ConfigService`); `class GoogleAuthModule` (exports `GOOGLE_VERIFIER`). Task 3 imports `GoogleAuthModule` into `AuthModule` and injects `GOOGLE_VERIFIER`.

**A note on why this deviates from the spec's literal wording:** the spec described a separate `MockGoogleVerifier` class swapped in for tests, mirroring `MomoGateway`/`StorageProvider`. Those two ARE swapped by config/env because their "fake" mode (mock momo, local disk) is a fully real, standalone implementation. Google verification has no such standalone-but-real option — and this project's e2e tests run as HTTP calls against an already-running server process (not an in-process Nest `TestingModule`), so Nest's `overrideProvider()` DI-swap tooling can't reach a separately-launched process either way. The precedent that DOES fit is `NonProductionGuard` (an already-used "test/dev-only escape hatch gated by `NODE_ENV`" pattern in this codebase) — so `RealGoogleVerifier` itself has one `NODE_ENV`-gated branch that decodes a recognizable sentinel-format fake token without calling Google, and is the ONLY verifier class. The `GoogleVerifier` interface is still there for real architectural flexibility (e.g. a future Apple verifier), just not exercised as a second class in this task.

- [ ] **Step 1: Write the interface + token**

```ts
// api/src/auth/google/google-verifier.ts

/** A verified Google identity — only what we need, already validated. */
export interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

export interface GoogleVerifier {
  /** Verifies a Google ID token's signature, audience, and expiry; throws on any failure. */
  verify(idToken: string): Promise<GoogleIdentity>;
}

export const GOOGLE_VERIFIER = Symbol('GOOGLE_VERIFIER');
```

- [ ] **Step 2: Install `google-auth-library`**

Run (PowerShell, retry on ECONNRESET — network is flaky): `cd api; npm install --maxsockets=1 --fetch-retries=10 google-auth-library`

- [ ] **Step 3: Write the failing unit test**

```ts
// api/src/auth/google/real-google-verifier.spec.ts
import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RealGoogleVerifier } from './real-google-verifier';

function fakeToken(identity: { sub: string; email: string; name: string; emailVerified?: boolean }): string {
  const payload = { emailVerified: true, ...identity };
  return 'test-google-token:' + Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

describe('RealGoogleVerifier', () => {
  it('decodes a sentinel test token outside production without calling Google', async () => {
    const config = { get: (k: string) => (k === 'NODE_ENV' ? 'test' : undefined) } as ConfigService;
    const verifier = new RealGoogleVerifier(config);
    const identity = await verifier.verify(
      fakeToken({ sub: 'sub-123', email: 'a@b.test', name: 'A B' }),
    );
    expect(identity).toEqual({ sub: 'sub-123', email: 'a@b.test', name: 'A B', emailVerified: true });
  });

  it('rejects a sentinel test token in production', async () => {
    const config = {
      get: (k: string) => (k === 'NODE_ENV' ? 'production' : undefined),
    } as ConfigService;
    const verifier = new RealGoogleVerifier(config);
    await expect(
      verifier.verify(fakeToken({ sub: 'x', email: 'x@y.test', name: 'X' })),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('throws ServiceUnavailableException for a real-shaped token when GOOGLE_CLIENT_IDS is unset', async () => {
    const config = {
      get: (k: string) => (k === 'NODE_ENV' ? 'test' : undefined),
    } as ConfigService;
    const verifier = new RealGoogleVerifier(config);
    await expect(verifier.verify('not-a-sentinel-token')).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
});
```

- [ ] **Step 4: Run the test to verify it fails**

Run: `cd api; npm test -- real-google-verifier`
Expected: FAIL — `real-google-verifier.ts` doesn't exist yet.

- [ ] **Step 5: Write `real-google-verifier.ts`**

```ts
// api/src/auth/google/real-google-verifier.ts
import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import { GoogleIdentity, GoogleVerifier } from './google-verifier';

const TEST_TOKEN_PREFIX = 'test-google-token:';

/**
 * Verifies Google ID tokens. Outside production, a token shaped like
 * `test-google-token:<base64url(JSON GoogleIdentity)>` is decoded directly without ever
 * calling Google — this is how the e2e suite (which runs as HTTP calls against an
 * already-running server process, not an in-process test module) exercises the full
 * account-creation/linking flow without real credentials. See Task 2's plan note for why.
 */
@Injectable()
export class RealGoogleVerifier implements GoogleVerifier {
  constructor(private readonly config: ConfigService) {}

  async verify(idToken: string): Promise<GoogleIdentity> {
    if (this.config.get<string>('NODE_ENV') !== 'production' && idToken.startsWith(TEST_TOKEN_PREFIX)) {
      try {
        const decoded = JSON.parse(
          Buffer.from(idToken.slice(TEST_TOKEN_PREFIX.length), 'base64url').toString('utf8'),
        ) as GoogleIdentity;
        return decoded;
      } catch {
        throw new UnauthorizedException('Invalid Google sign-in token');
      }
    }
    if (idToken.startsWith(TEST_TOKEN_PREFIX)) {
      // A sentinel-shaped token reaching this point means NODE_ENV=production — refuse it.
      throw new UnauthorizedException('Invalid Google sign-in token');
    }

    const clientIds = (this.config.get<string>('GOOGLE_CLIENT_IDS') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (clientIds.length === 0) {
      throw new ServiceUnavailableException('Google sign-in is not configured');
    }

    const client = new OAuth2Client();
    let payload: { sub?: string; email?: string; email_verified?: boolean; name?: string } | undefined;
    try {
      const ticket = await client.verifyIdToken({ idToken, audience: clientIds });
      payload = ticket.getPayload();
    } catch {
      throw new UnauthorizedException('Invalid Google sign-in token');
    }
    if (!payload?.sub || !payload.email) {
      throw new UnauthorizedException('Invalid Google sign-in token');
    }
    return {
      sub: payload.sub,
      email: payload.email,
      emailVerified: payload.email_verified ?? false,
      name: payload.name ?? payload.email,
    };
  }
}
```

- [ ] **Step 6: Run the test to verify it passes**

Run: `cd api; npm test -- real-google-verifier`
Expected: PASS (3/3).

- [ ] **Step 7: Write `google-auth.module.ts`**

```ts
// api/src/auth/google/google-auth.module.ts
import { Module } from '@nestjs/common';
import { GOOGLE_VERIFIER } from './google-verifier';
import { RealGoogleVerifier } from './real-google-verifier';

@Module({
  providers: [{ provide: GOOGLE_VERIFIER, useClass: RealGoogleVerifier }],
  exports: [GOOGLE_VERIFIER],
})
export class GoogleAuthModule {}
```

- [ ] **Step 8: Verify the full build**

Run: `cd api; npm run build`
Expected: succeeds (this module isn't imported anywhere yet, so this only confirms it's syntactically/type valid in isolation).

- [ ] **Step 9: Commit**

```bash
git add api/src/auth/google api/package.json api/package-lock.json
git commit -m "feat(api): add pluggable GoogleVerifier for Google ID token verification

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 3: `/auth/google` + `/auth/google/complete` endpoints

**Files:**
- Create: `api/src/auth/dto/google-auth.dto.ts`
- Create: `api/src/auth/dto/complete-google-auth.dto.ts`
- Create: `api/test/google-auth.e2e-spec.ts`
- Modify: `api/src/auth/types.ts`
- Modify: `api/src/auth/auth.service.ts`
- Modify: `api/src/auth/auth.controller.ts`
- Modify: `api/src/auth/auth.module.ts`

**Interfaces:**
- Consumes: `GOOGLE_VERIFIER`/`GoogleVerifier`/`GoogleIdentity` (Task 2); the `user_identity` Prisma model + nullable `app_user.password_hash` (Task 1).
- Produces: `POST /api/auth/google { idToken }` → `AuthResult | GoogleAuthPendingResult`; `POST /api/auth/google/complete { pendingToken, phone }` → `AuthResult`. `AuthService.googleAuth(idToken: string)` and `AuthService.completeGoogleAuth(pendingToken: string, phone: string)` (later tasks don't call these directly — only the controller does).

- [ ] **Step 1: Confirm the generated Prisma field/relation names**

Open `api/src/generated/prisma/client/*` (or grep it) for the `user_identity` model and check: (a) the compound-unique field name Prisma generated for `UNIQUE(provider, provider_subject)` — expected `provider_provider_subject` per this project's existing convention (compare to `tutor_specialization`'s `@@id([tutor_id, course_id])` → `tutor_id_course_id` in `bookings.service.ts`), and (b) the back-relation field name on `app_user` for creating a nested `user_identity` row — expected simply `user_identity` (singular model name; `app_user` has only one relation to it, so Prisma shouldn't need a disambiguated name like the `booking_session`↔`app_user` double-relation case). Run:
```bash
grep -n "user_identity\|provider_provider_subject\|user_id_provider" "C:/Users/Administrator/Desktop/PeerTute/api/src/generated/prisma/client/models/app_user.ts" "C:/Users/Administrator/Desktop/PeerTute/api/src/generated/prisma/client/models/user_identity.ts" 2>/dev/null
```
If the actual names differ from `provider_provider_subject` / `user_identity`, use the real generated names throughout this task instead — the code below is correct AS LONG AS these match; if they don't, TypeScript will flag every mismatch immediately as a compile error when you build, so this is a quick, low-risk check to do first.

- [ ] **Step 2: Write the DTOs**

```ts
// api/src/auth/dto/google-auth.dto.ts
import { IsString, MinLength } from 'class-validator';

export class GoogleAuthDto {
  @IsString()
  @MinLength(10)
  idToken!: string;
}
```

```ts
// api/src/auth/dto/complete-google-auth.dto.ts
import { IsString, Matches, MinLength } from 'class-validator';

export class CompleteGoogleAuthDto {
  @IsString()
  @MinLength(10)
  pendingToken!: string;

  // Same rule as SignupDto.phone: 7–15 digits, optional leading '+'.
  @IsString()
  @Matches(/^\+?[0-9]{7,15}$/, {
    message: 'phone must be 7–15 digits, optionally prefixed with +',
  })
  phone!: string;
}
```

- [ ] **Step 3: Add the pending-result type**

Add to `api/src/auth/types.ts` (append; do not remove anything existing):
```ts
/** Returned from POST /auth/google when the Google identity has no PeerTute account yet —
 * the client must collect a phone number and call /auth/google/complete with this token. */
export interface GoogleAuthPendingResult {
  needsPhone: true;
  pendingToken: string;
}
```

- [ ] **Step 4: Write the failing e2e spec**

```ts
// api/test/google-auth.e2e-spec.ts
import request from 'supertest';
import { Client } from 'pg';

/**
 * Google Sign-In against a RUNNING server. Uses RealGoogleVerifier's non-prod sentinel-token
 * bypass (see api/src/auth/google/real-google-verifier.ts) to exercise the full
 * verify → link/create → issue-tokens flow without a live Google API call. See
 * app.e2e-spec.ts for the HTTP-integration rationale.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';

function fakeGoogleToken(identity: {
  sub: string;
  email: string;
  name: string;
  emailVerified?: boolean;
}): string {
  const payload = { emailVerified: true, ...identity };
  return 'test-google-token:' + Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

const tag = `gauth_${Date.now()}`;

describe('Google Sign-In (e2e)', () => {
  let db: Client;

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('creates a new account via the pending-phone flow', async () => {
    const email = `${tag}_new@peertute.test`;
    const token = fakeGoogleToken({ sub: `${tag}-sub-new`, email, name: 'New Googler' });

    const first = await request(BASE).post('/api/auth/google').send({ idToken: token }).expect(200);
    expect(first.body.needsPhone).toBe(true);
    expect(typeof first.body.pendingToken).toBe('string');

    const completed = await request(BASE)
      .post('/api/auth/google/complete')
      .send({ pendingToken: first.body.pendingToken, phone: '+260970000001' })
      .expect(200);
    expect(completed.body.user.email).toBe(email);
    expect(completed.body.accessToken).toBeTruthy();

    const me = await request(BASE)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${completed.body.accessToken}`)
      .expect(200);
    expect(me.body.isStudent).toBe(true);

    const row = await db.query(`SELECT password_hash FROM app_user WHERE email=$1`, [email]);
    expect(row.rows[0].password_hash).toBeNull();
  });

  it('logs straight in on a second Google auth for an already-linked identity', async () => {
    const email = `${tag}_relink@peertute.test`;
    const sub = `${tag}-sub-relink`;
    const token = fakeGoogleToken({ sub, email, name: 'Relink Googler' });

    const first = await request(BASE).post('/api/auth/google').send({ idToken: token }).expect(200);
    await request(BASE)
      .post('/api/auth/google/complete')
      .send({ pendingToken: first.body.pendingToken, phone: '+260970000002' })
      .expect(200);

    const second = await request(BASE).post('/api/auth/google').send({ idToken: token }).expect(200);
    expect(second.body.needsPhone).toBeUndefined();
    expect(second.body.user.email).toBe(email);
    expect(second.body.accessToken).toBeTruthy();
  });

  it('auto-links a Google identity to an existing password account by email', async () => {
    const email = `${tag}_link@peertute.test`;
    await request(BASE)
      .post('/api/auth/signup')
      .send({ email, password: 'SuperSecret123', name: 'Password First', phone: '+260970000003' })
      .expect(201);

    const gToken = fakeGoogleToken({ sub: `${tag}-sub-link`, email, name: 'Password First' });
    const res = await request(BASE).post('/api/auth/google').send({ idToken: gToken }).expect(200);
    expect(res.body.needsPhone).toBeUndefined();
    expect(res.body.user.email).toBe(email);

    const row = await db.query(
      `SELECT count(*)::int AS n FROM user_identity ui JOIN app_user u ON u.id=ui.user_id WHERE u.email=$1`,
      [email],
    );
    expect(row.rows[0].n).toBe(1);
  });

  it('refuses to auto-link when the Google identity email is not verified', async () => {
    const email = `${tag}_unverified@peertute.test`;
    await request(BASE)
      .post('/api/auth/signup')
      .send({ email, password: 'SuperSecret123', name: 'Unverified Target', phone: '+260970000006' })
      .expect(201);

    const gToken = fakeGoogleToken({
      sub: `${tag}-sub-unverified`,
      email,
      name: 'Unverified Target',
      emailVerified: false,
    });
    await request(BASE).post('/api/auth/google').send({ idToken: gToken }).expect(401);

    const row = await db.query(
      `SELECT count(*)::int AS n FROM user_identity ui JOIN app_user u ON u.id=ui.user_id WHERE u.email=$1`,
      [email],
    );
    expect(row.rows[0].n).toBe(0);
  });

  it('rejects password login on a Google-only account with a generic error', async () => {
    const email = `${tag}_googleonly@peertute.test`;
    const token = fakeGoogleToken({ sub: `${tag}-sub-googleonly`, email, name: 'Google Only' });
    const first = await request(BASE).post('/api/auth/google').send({ idToken: token }).expect(200);
    await request(BASE)
      .post('/api/auth/google/complete')
      .send({ pendingToken: first.body.pendingToken, phone: '+260970000004' })
      .expect(200);

    const attempt = await request(BASE)
      .post('/api/auth/login')
      .send({ email, password: 'WhateverPassword1' })
      .expect(401);
    expect(attempt.body.message).toMatch(/invalid credentials/i);
  });

  it('rejects an expired or tampered pending token', async () => {
    await request(BASE)
      .post('/api/auth/google/complete')
      .send({ pendingToken: 'not-a-real-token', phone: '+260970000005' })
      .expect(401);
  });

  it('rejects a malformed idToken', async () => {
    await request(BASE)
      .post('/api/auth/google')
      .send({ idToken: 'garbage-not-a-sentinel-and-not-a-real-jwt' })
      .expect(401);
  });
});
```

- [ ] **Step 5: Run the e2e spec to verify it fails**

Build and start the server first (PowerShell): `cd api; npm run build`, then in the background: `$env:SUBSCRIPTION_PRICE_ZMW='150'; node dist/main.js`. Poll (Bash): `until curl -s http://127.0.0.1:3000/api/health | grep -q '"db":"up"'; do sleep 1; done`. Then run: `cd api; npm run test:e2e -- google-auth`
Expected: FAIL — `/api/auth/google` doesn't exist yet (404s).

- [ ] **Step 6: Add the null-`password_hash` guard to `login()`**

In `api/src/auth/auth.service.ts`, change:
```ts
    if (!user || !(await argon2.verify(user.password_hash, dto.password))) {
```
to:
```ts
    if (!user || user.password_hash == null || !(await argon2.verify(user.password_hash, dto.password))) {
```
(Still the same generic `UnauthorizedException('Invalid credentials')` — deliberately no distinct message, so the login endpoint can't be used to discover which accounts are Google-only.)

- [ ] **Step 7: Add `googleAuth()` and `completeGoogleAuth()` to `AuthService`**

Add these imports to `api/src/auth/auth.service.ts` (alongside the existing ones):
```ts
import { Inject, ServiceUnavailableException } from '@nestjs/common';
import { GOOGLE_VERIFIER } from './google/google-verifier';
import type { GoogleVerifier } from './google/google-verifier';
import { identity_provider } from '../generated/prisma/client';
import { AuthResult, GoogleAuthPendingResult, JwtAccessPayload, PublicUser } from './types';
```
(`ConflictException`, `Injectable`, `UnauthorizedException` are already imported — add `Inject`/`ServiceUnavailableException` to that existing import line rather than duplicating it. `GoogleAuthPendingResult` joins the existing `types` import.)

Add to the constructor:
```ts
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @Inject(GOOGLE_VERIFIER) private readonly googleVerifier: GoogleVerifier,
  ) {}
```

Add a `GooglePendingPayload` type near the top of the file (below the existing constants):
```ts
interface GooglePendingPayload {
  sub: string;
  email: string;
  name: string;
}
```

Add these two methods (near `signup`/`login`):
```ts
  async googleAuth(idToken: string): Promise<AuthResult | GoogleAuthPendingResult> {
    const identity = await this.googleVerifier.verify(idToken);

    const existingIdentity = await this.prisma.user_identity.findUnique({
      where: {
        provider_provider_subject: { provider: identity_provider.google, provider_subject: identity.sub },
      },
      include: { app_user: true },
    });
    if (existingIdentity) {
      if (existingIdentity.app_user.is_banned) {
        throw new UnauthorizedException('Account is banned');
      }
      return this.issueAuthResult(existingIdentity.app_user);
    }

    const existingUser = await this.prisma.app_user.findUnique({ where: { email: identity.email } });
    if (existingUser) {
      // Auto-linking to an existing account is only safe when Google has actually
      // verified this email — refuse outright rather than silently link (or fall through
      // to a create() that would crash on the email's UNIQUE constraint). In practice
      // Google verifies email for virtually all consumer accounts; this only matters for
      // unusual identity provider configurations.
      if (!identity.emailVerified) {
        throw new UnauthorizedException("This Google account's email could not be verified");
      }
      if (existingUser.is_banned) {
        throw new UnauthorizedException('Account is banned');
      }
      await this.prisma.user_identity.create({
        data: {
          user_id: existingUser.id,
          provider: identity_provider.google,
          provider_subject: identity.sub,
        },
      });
      return this.issueAuthResult(existingUser);
    }

    const pendingSecret = this.config.get<string>('JWT_GOOGLE_PENDING_SECRET');
    if (!pendingSecret) {
      throw new ServiceUnavailableException('Google sign-in is not configured');
    }
    const payload: GooglePendingPayload = { sub: identity.sub, email: identity.email, name: identity.name };
    const pendingToken = await this.jwt.signAsync(payload, { secret: pendingSecret, expiresIn: '10m' });
    return { needsPhone: true, pendingToken };
  }

  async completeGoogleAuth(pendingToken: string, phone: string): Promise<AuthResult> {
    const pendingSecret = this.config.get<string>('JWT_GOOGLE_PENDING_SECRET');
    let payload: GooglePendingPayload;
    try {
      payload = await this.jwt.verifyAsync<GooglePendingPayload>(pendingToken, { secret: pendingSecret });
    } catch {
      throw new UnauthorizedException('This sign-up link has expired — try Google sign-in again');
    }

    // Race guard: this identity/account may have been created by a concurrent request
    // (e.g. the same signup submitted from two tabs) since /auth/google was first called.
    // No emailVerified re-check needed here (unlike googleAuth()'s existingUser branch) —
    // this pendingToken was only ever issued after googleAuth() already reached the
    // brand-new-signup path, which requires no pre-existing app_user to have matched.
    const existingIdentity = await this.prisma.user_identity.findUnique({
      where: {
        provider_provider_subject: { provider: identity_provider.google, provider_subject: payload.sub },
      },
      include: { app_user: true },
    });
    if (existingIdentity) {
      if (existingIdentity.app_user.is_banned) {
        throw new UnauthorizedException('Account is banned');
      }
      return this.issueAuthResult(existingIdentity.app_user);
    }
    const existingUser = await this.prisma.app_user.findUnique({ where: { email: payload.email } });
    if (existingUser) {
      if (existingUser.is_banned) {
        throw new UnauthorizedException('Account is banned');
      }
      await this.prisma.user_identity.create({
        data: {
          user_id: existingUser.id,
          provider: identity_provider.google,
          provider_subject: payload.sub,
        },
      });
      return this.issueAuthResult(existingUser);
    }

    const user = await this.prisma.app_user.create({
      data: {
        email: payload.email,
        password_hash: null,
        name: payload.name,
        phone,
        is_student: true,
        student_profile: { create: {} },
        user_identity: { create: { provider: identity_provider.google, provider_subject: payload.sub } },
      },
    });
    return this.issueAuthResult(user);
  }
```

- [ ] **Step 8: Add the controller endpoints**

In `api/src/auth/auth.controller.ts`, add imports:
```ts
import { GoogleAuthDto } from './dto/google-auth.dto';
import { CompleteGoogleAuthDto } from './dto/complete-google-auth.dto';
```
Add two endpoints (near `signup`/`login`, both unguarded — pre-authentication, matching `signup`/`login`/`refresh`):
```ts
  @Post('google')
  @HttpCode(200)
  googleAuth(@Body() dto: GoogleAuthDto) {
    return this.auth.googleAuth(dto.idToken);
  }

  @Post('google/complete')
  @HttpCode(200)
  completeGoogleAuth(@Body() dto: CompleteGoogleAuthDto) {
    return this.auth.completeGoogleAuth(dto.pendingToken, dto.phone);
  }
```

- [ ] **Step 9: Wire `GoogleAuthModule` into `AuthModule`**

In `api/src/auth/auth.module.ts`, add the import and add `GoogleAuthModule` to `imports`:
```ts
import { GoogleAuthModule } from './google/google-auth.module';
```
```ts
@Module({
  imports: [JwtModule.register({}), GoogleAuthModule],
  controllers: [AuthController],
  providers: [AuthService, JwtAuthGuard],
  exports: [AuthService, JwtAuthGuard, JwtModule],
})
export class AuthModule {}
```

- [ ] **Step 10: Build, restart the server, run the e2e spec**

Run: `cd api; npm run build` — must succeed (this is also where a wrong Prisma field name from Step 1 would surface as a compile error).
Kill and restart the server (PowerShell): `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*dist/main.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`, then `$env:SUBSCRIPTION_PRICE_ZMW='150'; node dist/main.js` again, poll health as in Step 5.
Run: `cd api; npm run test:e2e -- google-auth`
Expected: PASS (7/7).

- [ ] **Step 11: Run the FULL e2e suite to confirm no regressions**

Run: `cd api; npm run test:e2e`
Expected: all suites green (12 suites — the 11 from before this feature, plus `google-auth.e2e-spec.ts`).

- [ ] **Step 12: Kill the server, commit**

```bash
git add api/src/auth
git commit -m "feat(api): add POST /auth/google and /auth/google/complete endpoints

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 4: Flutter — Google Sign-In button + phone-completion screen

**Files:**
- Modify: `app/pubspec.yaml`
- Modify: `app/lib/core/config.dart`
- Modify: `app/lib/auth/auth_service.dart`
- Create: `app/lib/auth/google_sign_in_button.dart`
- Create: `app/lib/auth/screens/complete_google_signup_screen.dart`
- Modify: `app/lib/auth/screens/login_screen.dart`
- Modify: `app/lib/auth/screens/signup_screen.dart`
- Create: `app/test/complete_google_signup_screen_test.dart`

**Interfaces:**
- Consumes: `POST /auth/google`, `POST /auth/google/complete` (Task 3) via the existing `ApiClient.post()`.
- Produces: `AuthService.googleSignIn(String idToken) → Future<GoogleAuthResult>`; `AuthService.completeGoogleSignup({required String pendingToken, required String phone}) → Future<void>`; `enum GoogleSignInOutcome { loggedIn, needsPhone }`; `class GoogleAuthResult` with `.outcome` and `.pendingToken`.

- [ ] **Step 1: Add the `google_sign_in` dependency**

Add to `app/pubspec.yaml`'s `dependencies:` block (alongside `file_picker`/`image_picker`):
```yaml
  google_sign_in: ^7.1.1
```
Run (PowerShell, Flutter on PATH, retry on ECONNRESET): `$env:PATH = "C:\Users\Administrator\flutter\bin;" + $env:PATH; cd app; flutter pub get`

**Version note:** this code targets `google_sign_in` v7's instance-based API (`GoogleSignIn.instance.initialize(...)` then `.authenticate()`). Check what actually resolved: `flutter pub deps | Select-String google_sign_in`. If it resolved to a pre-7 major, the classic API is `final gsi = GoogleSignIn(); final account = await gsi.signIn(); final idToken = (await account?.authentication)?.idToken;` — adapt Step 5 below accordingly and note which API you used in your report. Everything else in this task (the `AuthService` method signatures, the API request bodies) is unaffected either way.

- [ ] **Step 2: Add the Web Client ID placeholder to `AppConfig`**

In `app/lib/core/config.dart`, add a field:
```dart
class AppConfig {
  static const int apiPort = 3000;

  // Public identifier (safe to commit) for the Web OAuth client — blank until the Google
  // Cloud Console credentials exist (see documentation/specs/2026-07-18-google-sign-in-design.md).
  static const String googleWebClientId = '';

  static String get apiBaseUrl {
    if (kIsWeb) return 'http://localhost:$apiPort/api';
    return 'http://10.0.2.2:$apiPort/api';
  }
}
```

- [ ] **Step 3: Add the two methods + result types to `AuthService`**

In `app/lib/auth/auth_service.dart`, add near the top (after the imports, before the class):
```dart
enum GoogleSignInOutcome { loggedIn, needsPhone }

/// Result of a Google sign-in attempt. [loggedIn] means tokens are already applied and
/// the router's auth gate will navigate into the app. [needsPhone] means this was a
/// brand-new Google identity — the caller must show a phone field and call
/// [AuthService.completeGoogleSignup] with [pendingToken].
class GoogleAuthResult {
  GoogleAuthResult.loggedIn()
      : outcome = GoogleSignInOutcome.loggedIn,
        pendingToken = null;
  GoogleAuthResult.needsPhone(this.pendingToken) : outcome = GoogleSignInOutcome.needsPhone;

  final GoogleSignInOutcome outcome;
  final String? pendingToken;
}
```
Add these two methods to the `AuthService` class (near `signUp`/`logIn`):
```dart
  Future<GoogleAuthResult> googleSignIn(String idToken) async {
    final res = await _api.post('/auth/google', {'idToken': idToken}) as Map<String, dynamic>;
    if (res['needsPhone'] == true) {
      return GoogleAuthResult.needsPhone(res['pendingToken'] as String);
    }
    await _applyAuthResult(res);
    return GoogleAuthResult.loggedIn();
  }

  Future<void> completeGoogleSignup({required String pendingToken, required String phone}) async {
    final res = await _api.post('/auth/google/complete', {
      'pendingToken': pendingToken,
      'phone': phone,
    }) as Map<String, dynamic>;
    await _applyAuthResult(res);
  }
```
(`_applyAuthResult` is the existing private helper `signUp`/`logIn` already call — both new methods reuse it unchanged.)

- [ ] **Step 4: Write `complete_google_signup_screen.dart`**

```dart
// app/lib/auth/screens/complete_google_signup_screen.dart
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import '../auth_service.dart';

/// Shown once, right after a brand-new Google sign-up — the account can't be created
/// server-side until we have a phone number (used for mobile-money if the user tutors).
class CompleteGoogleSignupScreen extends StatefulWidget {
  const CompleteGoogleSignupScreen({super.key, required this.pendingToken});
  final String pendingToken;

  @override
  State<CompleteGoogleSignupScreen> createState() => _CompleteGoogleSignupScreenState();
}

class _CompleteGoogleSignupScreenState extends State<CompleteGoogleSignupScreen> {
  final _form = GlobalKey<FormState>();
  final _phone = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _phone.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    try {
      await context.read<AuthService>().completeGoogleSignup(
            pendingToken: widget.pendingToken,
            phone: _phone.text.trim(),
          );
      if (mounted) context.go('/');
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Almost done')),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Form(
                key: _form,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text('One more thing', style: Theme.of(context).textTheme.headlineSmall),
                    const SizedBox(height: 6),
                    Text('Your phone number is used for mobile-money if you tutor.',
                        style: TextStyle(color: AppColors.inkSoft)),
                    const SizedBox(height: 24),
                    TextFormField(
                      controller: _phone,
                      keyboardType: TextInputType.phone,
                      autofocus: true,
                      decoration: const InputDecoration(labelText: 'Phone (e.g. +2609…)'),
                      validator: (v) => (v == null || !RegExp(r'^\+?[0-9]{7,15}$').hasMatch(v.trim()))
                          ? '7–15 digits, optional +'
                          : null,
                      onFieldSubmitted: (_) => _submit(),
                    ),
                    const SizedBox(height: 22),
                    FilledButton(
                      onPressed: _busy ? null : _submit,
                      child: _busy
                          ? const SizedBox(
                              height: 20,
                              width: 20,
                              child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
                          : const Text('Continue'),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
```

- [ ] **Step 5: Write `google_sign_in_button.dart`**

```dart
// app/lib/auth/google_sign_in_button.dart
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:provider/provider.dart';
import '../core/api_client.dart';
import '../core/config.dart';
import '../shared/widgets.dart';
import 'auth_service.dart';
import 'screens/complete_google_signup_screen.dart';

/// "Continue with Google" — used on both the login and signup screens (the server-side
/// endpoint handles login vs. signup transparently; this button doesn't distinguish them).
class GoogleSignInButton extends StatefulWidget {
  const GoogleSignInButton({super.key});
  @override
  State<GoogleSignInButton> createState() => _GoogleSignInButtonState();
}

class _GoogleSignInButtonState extends State<GoogleSignInButton> {
  bool _busy = false;

  Future<void> _handleSignIn() async {
    setState(() => _busy = true);
    try {
      final googleSignIn = GoogleSignIn.instance;
      await googleSignIn.initialize(
        clientId: kIsWeb ? AppConfig.googleWebClientId : null,
      );
      final account = await googleSignIn.authenticate();
      final idToken = account.authentication.idToken;
      if (idToken == null) {
        throw ApiException(0, 'Google did not return a sign-in token. Try again.');
      }

      if (!mounted) return;
      final result = await context.read<AuthService>().googleSignIn(idToken);
      if (!mounted) return;
      if (result.outcome == GoogleSignInOutcome.needsPhone) {
        await Navigator.of(context).push(MaterialPageRoute(
          builder: (_) => CompleteGoogleSignupScreen(pendingToken: result.pendingToken!),
        ));
      }
      // outcome == loggedIn: tokens are applied; the router's auth-gate redirect
      // (refreshListenable: auth in app_router.dart) takes over automatically.
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return OutlinedButton.icon(
      onPressed: _busy ? null : _handleSignIn,
      icon: _busy
          ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2.2))
          : const Icon(Icons.g_mobiledata_rounded, size: 24),
      label: const Text('Continue with Google'),
    );
  }
}
```

- [ ] **Step 6: Wire the button into `login_screen.dart`**

In `app/lib/auth/screens/login_screen.dart`, add the import:
```dart
import '../google_sign_in_button.dart';
```
Insert a divider + the button right after the existing "Sign in" `FilledButton` block and before the existing `const SizedBox(height: 18),` / "New to PeerTute?" row — i.e. this:
```dart
                    FilledButton(
                      onPressed: _busy ? null : _submit,
                      child: _busy
                          ? const SizedBox(
                              height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
                          : const Text('Sign in'),
                    ),
                    const SizedBox(height: 18),
                    Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                      Text('New to PeerTute?', style: TextStyle(color: AppColors.inkSoft)),
                      TextButton(onPressed: () => context.go('/signup'), child: const Text('Create an account')),
                    ]),
```
becomes:
```dart
                    FilledButton(
                      onPressed: _busy ? null : _submit,
                      child: _busy
                          ? const SizedBox(
                              height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
                          : const Text('Sign in'),
                    ),
                    const SizedBox(height: 18),
                    Row(children: [
                      Expanded(child: Divider(color: AppColors.line)),
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 10),
                        child: Text('or', style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5)),
                      ),
                      Expanded(child: Divider(color: AppColors.line)),
                    ]),
                    const SizedBox(height: 18),
                    const GoogleSignInButton(),
                    const SizedBox(height: 18),
                    Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                      Text('New to PeerTute?', style: TextStyle(color: AppColors.inkSoft)),
                      TextButton(onPressed: () => context.go('/signup'), child: const Text('Create an account')),
                    ]),
```

- [ ] **Step 7: Wire the button into `signup_screen.dart`**

In `app/lib/auth/screens/signup_screen.dart`, add the same import and apply the same pattern — this:
```dart
                    FilledButton(
                      onPressed: _busy ? null : _submit,
                      child: _busy
                          ? const SizedBox(
                              height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
                          : const Text('Create account'),
                    ),
                    const SizedBox(height: 16),
                    Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                      Text('Already have an account?', style: TextStyle(color: AppColors.inkSoft)),
                      TextButton(onPressed: () => context.go('/login'), child: const Text('Sign in')),
                    ]),
```
becomes:
```dart
                    FilledButton(
                      onPressed: _busy ? null : _submit,
                      child: _busy
                          ? const SizedBox(
                              height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
                          : const Text('Create account'),
                    ),
                    const SizedBox(height: 16),
                    Row(children: [
                      Expanded(child: Divider(color: AppColors.line)),
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 10),
                        child: Text('or', style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5)),
                      ),
                      Expanded(child: Divider(color: AppColors.line)),
                    ]),
                    const SizedBox(height: 16),
                    const GoogleSignInButton(),
                    const SizedBox(height: 16),
                    Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                      Text('Already have an account?', style: TextStyle(color: AppColors.inkSoft)),
                      TextButton(onPressed: () => context.go('/login'), child: const Text('Sign in')),
                    ]),
```

- [ ] **Step 8: Write the widget test for the phone-completion screen**

```dart
// app/test/complete_google_signup_screen_test.dart
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:peertute/auth/screens/complete_google_signup_screen.dart';

void main() {
  testWidgets('renders a phone field and a Continue button', (tester) async {
    await tester.pumpWidget(const MaterialApp(
      home: CompleteGoogleSignupScreen(pendingToken: 'fake-pending-token'),
    ));

    expect(find.text('One more thing'), findsOneWidget);
    expect(find.byType(TextFormField), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Continue'), findsOneWidget);
  });

  testWidgets('validates the phone field before submitting', (tester) async {
    await tester.pumpWidget(const MaterialApp(
      home: CompleteGoogleSignupScreen(pendingToken: 'fake-pending-token'),
    ));

    await tester.tap(find.widgetWithText(FilledButton, 'Continue'));
    await tester.pump();

    expect(find.text('7–15 digits, optional +'), findsOneWidget);
  });
}
```

- [ ] **Step 9: Run analyze + tests**

Run: `cd app; flutter analyze`
Expected: "No issues found!"
Run: `cd app; flutter test`
Expected: all tests pass (existing suite + the 2 new widget tests here).

- [ ] **Step 10: Commit**

```bash
git add app/pubspec.yaml app/pubspec.lock app/lib/core/config.dart app/lib/auth app/test/complete_google_signup_screen_test.dart
git commit -m "feat(app): add Google Sign-In button and phone-completion screen

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 5: Env configuration

**Files:**
- Modify: `.env`
- Modify: `.env.example`

**Interfaces:** none — pure configuration.

- [ ] **Step 1: Append to `.env.example`**

Add after the existing auth/JWT section:
```
# --- Google Sign-In (FR — "missing features" item 2). Blank until Google Cloud Console
# credentials exist; the API refuses Google auth attempts while unset (503), same pattern
# as SUBSCRIPTION_PRICE_ZMW. See documentation/specs/2026-07-18-google-sign-in-design.md
# for the exact Cloud Console setup steps (Android package com.peertute.peertute + a Web
# OAuth Client ID).
GOOGLE_CLIENT_IDS=
JWT_GOOGLE_PENDING_SECRET=dev-google-pending-secret-change-me
```

- [ ] **Step 2: Append the same block to `.env`**

Same content as Step 1 (this is the real local dev file — `GOOGLE_CLIENT_IDS` stays blank until the user creates Cloud Console credentials; `JWT_GOOGLE_PENDING_SECRET` gets the same dev placeholder as `.env.example` since it's not a real external secret, just needs to be non-empty and consistent for local signing/verification).

- [ ] **Step 3: Verify the API still builds and boots**

Run: `cd api; npm run build`
Expected: succeeds.

- [ ] **Step 4: Commit**

```bash
git add .env.example
git commit -m "docs: add Google Sign-In environment configuration

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```
(`.env` is gitignored — only `.env.example` is actually staged/committed, same pattern as every prior feature's env-config task.)

---

## Task 6: Full-suite verification + pixel-verify the new UI

**Files:** none (verification only)

**Interfaces:** none — exercises the full stack built in Tasks 1–5.

- [ ] **Step 1: Full backend verification**

Ensure Postgres is running (`db/scripts/pg-dev.ps1 status`; start if not). Build and run the API (`cd api; npm run build`; background: `$env:SUBSCRIPTION_PRICE_ZMW='150'; node dist/main.js`; poll health). Run:
- `cd api; npm test` — all unit specs green (including Task 2's `real-google-verifier.spec.ts`).
- `cd api; npm run test:e2e` — all 12 suites green (including Task 3's `google-auth.e2e-spec.ts`).

- [ ] **Step 2: Full Flutter verification**

Run: `cd app; flutter analyze` — clean. Run: `cd app; flutter test` — all green (including Task 4's 2 new widget tests).

- [ ] **Step 3: Pixel-verify the new UI on release web**

Start the release web build in a **fresh** Browser-pane tab (known CanvasKit-stabilization requirement from prior features: open a fresh tab, navigate, reload once so it re-measures the viewport; after that, clicks map 1:1 to screenshot pixel coordinates):
`flutter run -d web-server --release --web-port=<port> --web-hostname=localhost`

On the login screen: confirm the "or" divider + "Continue with Google" button render correctly below the Sign in button, in both light and dark mode (this app now has dark mode from the prior feature — toggle it via the Profile screen's Appearance section, or just check whichever mode the environment defaults to, and confirm the button/divider read correctly against the current theme).
On the signup screen: same check.

**Do not tap the Google button** — without real Cloud Console credentials (see the spec's "External setup" section, not part of this plan), it will either fail to initialize or hit a real Google authentication surface this session can't complete. Visual presence/rendering is the full scope of what's verifiable here.

- [ ] **Step 4: Clean up and stop servers**

Stop the Flutter web server, the API, and (if you started it in Step 1) leave Postgres running or stop it per the controller's preference. Report the final test counts (unit, e2e, Flutter) in your summary.

- [ ] **Step 5: Note the remaining external step**

In your final report, remind the controller that real end-to-end Google sign-in (tapping the button, authenticating with an actual Google account, on Android and Web) requires them to complete the "External setup" steps in `documentation/specs/2026-07-18-google-sign-in-design.md` — creating the Google Cloud OAuth Client IDs — and then set `GOOGLE_CLIENT_IDS` and `AppConfig.googleWebClientId` with the real values. This plan does not include that follow-up verification pass since it depends on credentials only they can create.
