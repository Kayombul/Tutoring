# Design — Google Sign-In (Flutter app)

**Date:** 2026-07-18
**Status:** Approved (design), pending implementation plan
**Source:** `PeerTute missing features.md` item 2 ("Signing in with google")

## Problem

PeerTute's auth is pure email+password today (argon2id hashing, JWT access + rotating hashed refresh
tokens). `app_user.password_hash` is `NOT NULL` at the DB level, which structurally blocks a
passwordless sign-in method. This adds Google Sign-In as a second way to reach the same account
system — same tokens, same session model, same `/auth/me` — without disturbing anything that already
works for password users.

## Decisions (locked)

- **Scope:** the Flutter app only (students/tutors). The admin console stays email+password — it's an
  internal staff tool with a small, bootstrap-created user list; Google Sign-In adds little value there
  and a staff-domain-restriction policy would be a separate design.
- **Platforms:** Android and Web. (iOS is out of scope — the project has never targeted it.)
- **Schema:** a separate `user_identity` table (not provider columns bolted onto `app_user`) — supports
  linking multiple providers to one account later and keeps "how does this account authenticate"
  explicit and queryable. `app_user.password_hash` becomes **nullable**: `NULL` means "no password, must
  sign in via a linked identity provider." `app_user.phone` stays `NOT NULL` — collected immediately
  after a Google sign-up, not deferred.
- **Account linking:** if a Google sign-in's verified email matches an existing password account,
  auto-link (create the `user_identity` row) rather than blocking. Google's ID token always carries a
  verified email claim, so this is standard, safe practice.
- **New-signup phone collection:** Google doesn't provide a phone number and `phone` stays required, so
  a brand-new Google signup is a two-step server exchange: verify the Google identity, then (only for a
  genuinely new account) collect phone before the `app_user` row is created. Existing-account logins
  (whether already linked or auto-linking now) are one step, no extra screen.
- **Verification is pluggable, not hardcoded to a live Google API call** — mirrors the existing
  `MomoGateway`/`StorageProvider` swappable-adapter pattern in this codebase, so the e2e suite never
  depends on real Google credentials or network calls.
- **No Google Cloud credentials exist yet.** The feature is built end-to-end with the real verifier
  wired in and ready, but a genuine "tap the button, authenticate with a real Google account" test
  cannot happen in this session — it needs the user to create OAuth Client IDs in Google Cloud Console
  first (see "External setup," below).

## Architecture

### 1. Database (`db/migrations/0008_google_auth.sql`)

```sql
ALTER TABLE app_user ALTER COLUMN password_hash DROP NOT NULL;

CREATE TYPE identity_provider AS ENUM ('google');

CREATE TABLE user_identity (
    id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id          BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    provider         identity_provider NOT NULL,
    provider_subject TEXT NOT NULL,       -- Google's stable 'sub' claim
    linked_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (provider, provider_subject),  -- one account per external identity
    UNIQUE (user_id, provider)            -- one identity per provider per account
);
CREATE INDEX idx_user_identity_user ON user_identity(user_id);
```

No other table changes. `phone` is untouched (stays `NOT NULL`).

### 2. Google token verification — pluggable adapter (`api/src/auth/google/`)

```ts
// google-verifier.ts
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

- **`RealGoogleVerifier`** — wraps `google-auth-library`'s `OAuth2Client.verifyIdToken({ idToken,
  audience })`, where `audience` is the configured list of valid client IDs
  (`GOOGLE_CLIENT_IDS`, comma-separated — Android and Web each register their own client ID with
  Google, and either could appear as the token's audience). Throws (mapped to `503` "Google sign-in is
  not configured") if `GOOGLE_CLIENT_IDS` is unset — same "refuse to operate while unset" pattern as
  `SUBSCRIPTION_PRICE_ZMW`.
- **`MockGoogleVerifier`** (test-only, in `test/`) — returns a fixed fake `GoogleIdentity` for a given
  fake token string, so e2e tests exercise the full account-creation/linking/rejection logic without a
  live Google API call.
- A small `GoogleAuthModule` provides `GOOGLE_VERIFIER` via a factory reading `NODE_ENV`/a test flag,
  same shape as `StorageModule`'s driver-selection factory.

### 3. API — two new endpoints on the existing `AuthController`

Both reuse `AuthService`'s existing private `issueAuthResult()` — no changes to JWT signing, refresh
token creation/rotation, or `/auth/me`.

- **`POST /api/auth/google { idToken }`**
  1. `verifier.verify(idToken)` → `GoogleIdentity` (401 if verification fails).
  2. `user_identity` row exists for `(google, sub)` → load the linked `app_user`, `issueAuthResult()`.
  3. No identity row, but `app_user` exists with that email (case-insensitive, citext) → create the
     `user_identity` row linking this Google identity to the existing account, `issueAuthResult()`.
  4. Neither → **new signup.** Returns `200 { needsPhone: true, pendingToken }`, where `pendingToken` is
     a short-lived (10 min) JWT signed with a **separate** secret (`JWT_GOOGLE_PENDING_SECRET`) carrying
     `{ sub, email, name }` — deliberately not a real access/refresh token, and not accepted by any
     authenticated endpoint.
  5. Existing-account paths (2 and 3) return the normal `AuthResult` shape (`{ user, accessToken,
     refreshToken }`), identical to password login/signup.
- **`POST /api/auth/google/complete { pendingToken, phone }`**
  1. Verify `pendingToken` (own secret, own short expiry) → the carried `GoogleIdentity`.
  2. Re-check: if an `app_user`/`user_identity` was created for this identity in the meantime (a race —
     e.g. the same signup submitted from two tabs), fall back to case 2/3 above instead of double-creating.
  3. Otherwise create the `app_user` (`password_hash: null`, `is_student: true`, `phone` from the
     request body, `student_profile: { create: {} }` — mirrors today's password signup exactly) and the
     `user_identity` row, then `issueAuthResult()`.

### 4. Existing password login — one guard added

```ts
// auth.service.ts login()
if (!user || user.password_hash == null || !(await argon2.verify(user.password_hash, dto.password))) {
  throw new UnauthorizedException('Invalid credentials');
}
```
A `null` `password_hash` (Google-only account) fails the same generic "Invalid credentials" as a wrong
password — **not** a distinct error message, to avoid leaking which accounts are Google-only via the
login endpoint (the existing no-user-enumeration principle already applied to unknown-email vs.
wrong-password extends naturally to this case).

### 5. Flutter (`app/`)

- New dependency: `google_sign_in` (official package). No new dependency for phone-field UI (existing
  form-field widgets/patterns from the signup screen are reused).
- **`AuthService`** gets two new methods:
  - `Future<GoogleSignInOutcome> googleSignIn()` — runs the native/web Google picker via `google_sign_in`,
    extracts the ID token, calls `PeerApi.googleAuth(idToken)`. Returns a small sealed outcome: either
    `LoggedIn` (tokens already applied, same as today's `_applyAuthResult`) or `NeedsPhone(pendingToken)`.
  - `Future<void> completeGoogleSignup({required String pendingToken, required String phone})` — calls
    `PeerApi.completeGoogleAuth(...)`, applies the returned tokens exactly like `_applyAuthResult`.
- **`GoogleSignInButton`** (new small widget) added to both `login_screen.dart` and `signup_screen.dart`,
  below the existing email/password form (an "or" divider + the Google button, standard pattern).
- **`CompleteGoogleSignupScreen`** (new screen) — a single phone field + submit, pushed when
  `googleSignIn()` returns `NeedsPhone`; on success, routes into the app the same way signup does today.
- **Platform config:**
  - Android: no client ID in app code. Requires the app's release/debug SHA-1 fingerprint(s) registered
    against an Android-type OAuth client in Google Cloud Console, keyed to package name `com.peertute.app`.
  - Web: the Web Client ID (a public identifier, safe to commit) is passed to `GoogleSignIn`
    initialization / added to `web/index.html` per the `google_sign_in` package's web setup — sourced
    from a new `app/lib/core/config.dart` constant, not a secret file.

### 6. Env additions (`.env` / `.env.example`)

```
# --- Google Sign-In (FR — "missing features" item 2). Blank until Cloud Console credentials exist;
# the API refuses Google auth attempts while unset (503), same pattern as SUBSCRIPTION_PRICE_ZMW. ---
GOOGLE_CLIENT_IDS=
# Short-lived signing secret for the new-signup "pending" token (separate from the real JWT secrets —
# this token is deliberately not a valid access/refresh token).
JWT_GOOGLE_PENDING_SECRET=dev-google-pending-secret-change-me
```

## Data flow

**Existing account (linked or auto-linking now):**
`POST /auth/google {idToken}` → verify → find identity or match by email → `issueAuthResult()` →
`{user, accessToken, refreshToken}` → client applies tokens → into the app. One step, no extra screen.

**Brand-new signup:**
`POST /auth/google {idToken}` → verify → no match → `{needsPhone: true, pendingToken}` → client shows
the phone screen → `POST /auth/google/complete {pendingToken, phone}` → verify pending token → create
`app_user` + `user_identity` → `issueAuthResult()` → tokens → into the app.

## Error handling

- Invalid/expired Google ID token → `401`.
- `GOOGLE_CLIENT_IDS` unset → `503` ("Google sign-in is not configured").
- Invalid/expired `pendingToken` on `/complete` → `401` ("This sign-up link has expired — try Google
  sign-in again").
- Missing/invalid `phone` on `/complete` → `400` (reuses the existing phone-format validation from
  `SignupDto`).
- Password login attempted on a Google-only (`password_hash IS NULL`) account → `401` "Invalid
  credentials" (no enumeration, per Decision above).
- Race on `/complete` (same identity completes signup twice concurrently) → second request detects the
  now-existing identity/account and logs in normally rather than erroring or double-creating.

## Testing

- **e2e** (HTTP integration against a running server, per this project's established Prisma-7/Jest
  constraint), new `test/google-auth.e2e-spec.ts`, using `MockGoogleVerifier`:
  - New Google identity, no existing account → `needsPhone: true` → `/complete` with a phone → account
    created with `password_hash: null`, `is_student: true`, tokens returned, `/auth/me` reflects the
    new user.
  - Google identity already linked (`user_identity` row exists) → `/auth/google` logs straight in, no
    `needsPhone`.
  - Google identity unlinked, but email matches an existing password account → auto-links (a
    `user_identity` row is created) and logs in as that account.
  - Password login attempted against a Google-only account → `401`, generic message.
  - `/complete` with an expired/tampered `pendingToken` → `401`.
  - `GOOGLE_CLIENT_IDS` unset (server started without it in a dedicated test run, or a config-injection
    test) → `503`.
- **Flutter:** `flutter analyze` clean. Pixel-verify the new `GoogleSignInButton` (present on login +
  signup) and `CompleteGoogleSignupScreen` on the release-web build via the Browser pane, same process
  as prior features — this verifies the UI renders and the "needs phone" screen is reachable, but not a
  real Google-account round trip (see below).
- **Not verifiable in this session:** an actual Google account authenticating through the real
  `RealGoogleVerifier` end-to-end (Android or Web) — requires Cloud Console credentials only the user
  can create. Once created, a follow-up manual pass with real credentials is the closing step.

## External setup (user's responsibility — cannot be done from this session)

1. Create a Google Cloud project (or use an existing one) and configure the OAuth consent screen.
2. Create an **Android** OAuth 2.0 Client ID: package name `com.peertute.app`, plus the debug keystore's
   SHA-1 fingerprint (and later, a release fingerprint before any production build).
3. Create a **Web** OAuth 2.0 Client ID: authorized JavaScript origin(s) matching wherever the Flutter
   web build is served from (e.g. `http://localhost:<port>` for local testing).
4. Set `GOOGLE_CLIENT_IDS` in `.env` to both client IDs, comma-separated.
5. Give me the Web Client ID for `app/lib/core/config.dart` (public value, safe to hand over / commit).

## Out of scope (follow-ups)

- Other OAuth providers (Apple, Facebook, etc.) — the `user_identity` table's `provider` enum is
  designed to extend to these later without a redesign, but only `google` ships now.
- A "linked accounts" management UI in Profile (view/unlink identities) — not needed since linking is
  automatic and there's only one provider.
- Google Sign-In on the admin console (explicitly out of scope per the locked decision above).
- iOS.
- **"Set password" for Google-only accounts** — a Profile-screen flow letting a Google-only user
  (`password_hash IS NULL`) choose a password so they can subsequently log in either way. Improves
  account recovery (not dependent on Google availability/access) and flexibility. Raised during spec
  review (2026-07-18); deliberately deferred rather than built now — the schema already supports it
  cleanly (just sets `password_hash` on the existing row, no migration needed), so this is a
  self-contained addition whenever it's prioritized.
