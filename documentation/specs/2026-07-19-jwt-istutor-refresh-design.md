# JWT `isTutor` Staleness Fix — Design (2026-07-19)

## Purpose

`AuthUser.isTutor` (baked into the access token at signup/login) is never refreshed after
`POST /api/me/tutor-registration` flips `is_tutor: true` in the DB. A user who just became a
tutor gets 403s from every tutor-gated endpoint (e.g. `GET /api/me/tutor-analytics`) until
they log out and back in. Found during the tutor-analytics-dashboard feature's testing;
tracked as open item #5 in `documentation/PROJECT_STATUS_2026-07-18.md`.

## Root cause

Two separate, disconnected refresh mechanisms exist on the Flutter side:
- `AuthService.refreshUser()` (`app/lib/auth/auth_service.dart`) re-fetches `GET /auth/me`
  and updates the app's local `AppUser` cache — this is already called from
  `become_tutor_screen.dart` right after a successful registration, which is why the Profile
  screen correctly shows "Tutor: active" immediately.
- The JWT access token (checked by every `JwtAuthGuard`-protected route, including the new
  analytics endpoint) is untouched by either of the above. It's only reissued by
  `POST /api/auth/refresh` (`api/src/auth/auth.service.ts:195`), which already re-reads
  `is_student`/`is_tutor` fresh from the DB (`record.app_user`, freshly queried per call) —
  this endpoint already does the right thing, it's just never invoked after registration.

## Fix

No backend changes. Two additions on the Flutter side:

1. `ApiClient` (`app/lib/core/api_client.dart`): expose the existing private refresh logic
   publicly.
   ```dart
   /// Forces a token refresh (e.g. after a server-side change to the account's role
   /// claims). Returns false if there's no session or the refresh token is invalid —
   /// callers should treat that as best-effort and not block on it.
   Future<bool> refreshSession() => _tryRefresh();
   ```
   `_tryRefresh()` already collapses concurrent calls into one in-flight request and rotates
   the token pair via the existing `/auth/refresh` call — no new logic, just a public name for
   an existing private method.

2. `AuthService.refreshUser()` (`app/lib/auth/auth_service.dart`): call it alongside the
   existing `/auth/me` fetch, so every future caller of `refreshUser()` — not just the
   tutor-registration flow — gets a resynced access token as part of the same "resync client
   state" operation:
   ```dart
   Future<void> refreshUser() async {
     final wasTutor = _user?.isTutor ?? false;
     await _api.refreshSession(); // best-effort; failure here shouldn't block the /auth/me read
     _user = AppUser.fromJson(await _api.get('/auth/me') as Map<String, dynamic>);
     if (!wasTutor && _user!.isTutor) _activeRole = AppRole.tutor;
     notifyListeners();
   }
   ```
   `refreshSession()`'s own failure (e.g. refresh token expired) is swallowed — `refreshUser()`
   should not fail outright just because the token-refresh half didn't succeed; the existing
   401-triggered refresh-and-retry in `ApiClient._send()` remains the fallback safety net for
   any subsequent tutor-gated call.

## Testing

- **Backend regression test** (locks in the exact assumption this fix depends on): an e2e
  test asserting that calling `POST /api/auth/refresh` after `POST /api/me/tutor-registration`
  returns an access token whose decoded JWT payload has `isTutor: true` — guards against a
  future change to the refresh endpoint silently breaking the mechanism this fix relies on.
  Added to `api/test/tutor-analytics.e2e-spec.ts` is the wrong home (that file predates this
  fix and is scoped to analytics); add to `api/test/auth.e2e-spec.ts` instead, next to the
  existing refresh-flow tests.
- **Flutter**: no widget test — the two changes are non-UI (`ApiClient`, `AuthService`), and
  this codebase has no HTTP-mocking test harness to exercise them in isolation. Verify
  manually instead: repeat the repro from the tutor-analytics-dashboard feature's manual
  verification (sign up → Become a tutor → Profile → Analytics) and confirm the Analytics
  screen loads without a 403 and without a manual re-login step — this was the exact failure
  observed before this fix.

## Non-goals

- Not touching the guard-level trust model (JWT remains the source of truth for `isTutor`
  once fresh) — this fix keeps the existing "reissue on refresh" pattern rather than adding a
  per-request DB check.
- Not addressing any other stale-claim scenario beyond tutor registration (e.g. a ban applied
  mid-session is handled separately, already checked server-side per request via
  `is_banned`).
