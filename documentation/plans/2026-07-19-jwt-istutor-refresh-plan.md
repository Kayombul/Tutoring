# JWT isTutor Staleness Fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a user registers as a tutor, resync their access token so tutor-gated endpoints stop 403ing until they manually log out and back in.

**Architecture:** No backend changes — `POST /api/auth/refresh` already re-reads `is_student`/`is_tutor` fresh from the DB on every call. The fix exposes the Flutter `ApiClient`'s existing private token-refresh method publicly, and calls it from `AuthService.refreshUser()` (already invoked after tutor-registration) so the access token gets resynced alongside the local user-state resync that already happens there.

**Tech Stack:** NestJS 11 (regression test only, no logic changes) + Flutter (`ApiClient`/`AuthService`).

## Global Constraints

- No backend logic changes — `api/src/auth/auth.service.ts` is not modified. Only a new e2e test is added to lock in the existing behavior this fix depends on.
- `POST /api/auth/refresh` response shape (already exists, unchanged): `{ user: PublicUser, accessToken: string, refreshToken: string }`, where `PublicUser.isTutor` is read fresh from the DB on every call — this is what the regression test asserts against, no JWT decoding needed.
- e2e tests run with `cd api && npm run test:e2e` against a **live running server** via `supertest`, not Nest's `TestingModule`. Postgres must be running (`powershell -File db/scripts/pg-dev.ps1 start`) and the API built and running (`cd api; npm run build; node dist/main.js`) before the test command.
- Flutter SDK 3.44.6/Dart 3.12.2 at `C:\Users\Administrator\flutter` — not on PATH; use the full path `C:\Users\Administrator\flutter\bin\flutter` when running the `flutter` command.
- `ApiClient._tryRefresh()` already collapses concurrent refresh calls into one in-flight request and rotates the token pair — the new public method must not duplicate or bypass that logic, only expose it.

---

### Task 1: Backend regression test — refresh reflects post-issuance role change

**Files:**
- Modify: `api/test/auth.e2e-spec.ts`

**Interfaces:**
- Consumes: existing `POST /api/auth/signup`, `POST /api/me/tutor-registration`, `POST /api/auth/refresh`, `GET /api/universities` endpoints (all pre-existing, unchanged).
- Produces: nothing consumed by later tasks — this test is independent of Task 2 and can be done in either order.

- [ ] **Step 1: Write the failing-if-broken test**

Add this `it(...)` inside the existing `describe('Auth (e2e)', ...)` block in `api/test/auth.e2e-spec.ts`, after the `'rotates the refresh token, revoking the old one'` test and before `'logs out and invalidates the refresh token'`:

```ts
  it('refresh reflects a role change made after the token was issued', async () => {
    const tutorEmail = `e2e_auth_tutorrefresh_${Date.now()}@peertute.test`;
    const signup = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: tutorEmail, password, name: 'Refresh Tutor', phone: '+260970000004' })
      .expect(201);
    expect(signup.body.user.isTutor).toBe(false);
    const tutorAccess = signup.body.accessToken as string;
    const tutorRefresh = signup.body.refreshToken as string;

    const unis = await request(BASE)
      .get('/api/universities')
      .set('Authorization', `Bearer ${tutorAccess}`)
      .expect(200);
    const universityId = unis.body[0].id;

    await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${tutorAccess}`)
      .send({ universityId, defaultRate: 100, defaultHours: 2 })
      .expect(201);

    const refreshed = await request(BASE)
      .post('/api/auth/refresh')
      .send({ refreshToken: tutorRefresh })
      .expect(200);
    expect(refreshed.body.user.isTutor).toBe(true);
  });
```

Also widen the file's existing `afterAll` cleanup query so it deletes this test's new email too — replace the exact-match delete with a prefix match covering both:

```ts
  afterAll(async () => {
    const client = new Client({ connectionString: DB_URL });
    await client.connect();
    await client.query("DELETE FROM app_user WHERE email LIKE 'e2e_auth_%'"); // cascades to tokens
    await client.end();
  });
```

(This replaces the current `await client.query('DELETE FROM app_user WHERE email = $1', [email]);` line — both the original `email` variable and the new `tutorEmail` start with `e2e_auth_`, so one `LIKE` covers both without needing a second parameter.)

- [ ] **Step 2: Confirm Postgres and the API server are running**

Run: `powershell -File db/scripts/pg-dev.ps1 status`
Expected: reports the dev Postgres instance running on port 5433. If not, run `powershell -File db/scripts/pg-dev.ps1 start` first.

Run: `curl http://localhost:3000/api/health`
Expected: `{"status":"ok","db":"up",...}`. If not running: `cd api && npm run build && node dist/main.js` (background it, e.g. with `&` or a separate terminal).

- [ ] **Step 3: Run the test**

Run: `cd api && npm run test:e2e -- auth`
Expected: all tests in `auth.e2e-spec.ts` PASS, including the new one. If the new test fails with `refreshed.body.user.isTutor` being `false`, that means the refresh endpoint's DB-freshness assumption this whole fix depends on has regressed — treat that as a real bug to investigate (check `api/src/auth/auth.service.ts:195`'s `refresh()` method still re-queries `record.app_user` fresh via the Prisma `include`, not a cached value), not something to silently work around in the test.

- [ ] **Step 4: Run the full e2e suite for regressions**

Run: `cd api && npm run test:e2e`
Expected: all suites pass. (If any `subscriptions.e2e-spec.ts` tests fail with 503/wrong counts, that's a pre-existing, unrelated environment issue — the server needs `SUBSCRIPTION_PRICE_ZMW` set to pass those; not something this task's changes affect. Confirm no *other* file has new failures.)

- [ ] **Step 5: Commit**

```bash
git add api/test/auth.e2e-spec.ts
git commit -m "test(api): lock in that /auth/refresh reflects role changes made after token issuance"
```

---

### Task 2: Flutter — resync the access token on refreshUser()

**Files:**
- Modify: `app/lib/core/api_client.dart`
- Modify: `app/lib/auth/auth_service.dart`

**Interfaces:**
- Produces: `ApiClient.refreshSession(): Future<bool>` — a new public method, thin wrapper over the existing private `_tryRefresh()`. Consumed by `AuthService.refreshUser()` in this same task (no other consumer).

- [ ] **Step 1: Add the public wrapper to `ApiClient`**

In `app/lib/core/api_client.dart`, add this method to the `ApiClient` class, near the other public session-related methods (`get`, `post`, `put`, `hasSession`, `refreshToken` getter — e.g. directly after the `refreshToken` getter at line 37):

```dart
  /// Forces a token refresh (e.g. after a server-side change to the account's role
  /// claims, such as registering as a tutor). Returns false if there's no session or
  /// the refresh token is invalid — callers should treat this as best-effort and not
  /// block on it; the existing 401-triggered refresh-and-retry in [_send] remains the
  /// fallback safety net for any subsequent authenticated call.
  Future<bool> refreshSession() => _tryRefresh();
```

- [ ] **Step 2: Verify it compiles**

Run: `cd app && "C:\Users\Administrator\flutter\bin\flutter" analyze lib/core/api_client.dart`
Expected: `No issues found!`

- [ ] **Step 3: Call it from `AuthService.refreshUser()`**

In `app/lib/auth/auth_service.dart`, the current method (around line 116) reads:

```dart
  Future<void> refreshUser() async {
    final wasTutor = _user?.isTutor ?? false;
    _user = AppUser.fromJson(await _api.get('/auth/me') as Map<String, dynamic>);
    if (!wasTutor && _user!.isTutor) _activeRole = AppRole.tutor;
    notifyListeners();
  }
```

Change it to:

```dart
  Future<void> refreshUser() async {
    final wasTutor = _user?.isTutor ?? false;
    await _api.refreshSession(); // best-effort; failure here shouldn't block the /auth/me read
    _user = AppUser.fromJson(await _api.get('/auth/me') as Map<String, dynamic>);
    if (!wasTutor && _user!.isTutor) _activeRole = AppRole.tutor;
    notifyListeners();
  }
```

- [ ] **Step 4: Verify it compiles**

Run: `cd app && "C:\Users\Administrator\flutter\bin\flutter" analyze lib/auth/auth_service.dart`
Expected: `No issues found!`

- [ ] **Step 5: Manual verification (Flutter-web pixel-verification recipe)**

This codebase has no HTTP-mocking test harness for `ApiClient`/`AuthService` in isolation, and this change is non-UI — verify manually by repeating the exact repro that originally surfaced this bug:

1. Ensure Postgres and the API server are running (`powershell -File db/scripts/pg-dev.ps1 status`; `curl http://localhost:3000/api/health`).
2. Build and run the Flutter web app in release mode: `cd app && "C:\Users\Administrator\flutter\bin\flutter" run -d web-server --release --web-port=5500` (release, not debug — debug web-server stalls to a black screen).
3. In the Browser pane: open a **fresh** tab, resize to mobile, navigate to `http://localhost:5500`, wait ~5s, **reload once** (navigate again to the same URL), wait again — this is the project's established CanvasKit-stabilization recipe.
4. Sign up a brand-new test account (any email/password/phone).
5. Go to Profile → "Become a tutor" → fill in a course, rate, and about-you text → submit.
6. **Without logging out**, go to Profile → "Analytics".
7. Expected: the Analytics screen loads (four stat tiles, no error). Before this fix, this step returned "Only tutors have analytics" (a 403) until a manual log-out/log-in cycle.
8. Clean up the test account: `cd db && node -e "const {Client}=require('pg');const c=new Client({connectionString:'postgresql://peertute:peertute@127.0.0.1:5433/peertute'});c.connect().then(()=>c.query(\"DELETE FROM app_user WHERE email=$1\",['<the test email used>'])).then(()=>c.end())"`

Record what you saw (screenshot or description) before calling this task done — this is the load-bearing verification for the whole fix, since no automated test exercises the Flutter-side change.

- [ ] **Step 6: Commit**

```bash
git add app/lib/core/api_client.dart app/lib/auth/auth_service.dart
git commit -m "fix(app): resync access token on refreshUser() so role changes take effect immediately"
```

---

## Final steps (after both tasks)

Per this project's convention, a final whole-branch review happens before merge (see
`superpowers:subagent-driven-development`), covering:
- `refreshSession()`'s best-effort failure handling in `refreshUser()` doesn't accidentally
  swallow a *real* auth problem (e.g. if the refresh token itself is invalid, `_tryRefresh()`
  returns `false` and the subsequent `/auth/me` call will 401 normally — confirm this still
  surfaces to the user via the existing `onUnauthorized` path rather than failing silently).
- Full `cd api && npm run test:e2e` suite green, `cd app && flutter analyze` clean.
- The manual verification in Task 2 Step 5 was actually performed and its result recorded,
  not skipped because "it's just two one-line changes."
