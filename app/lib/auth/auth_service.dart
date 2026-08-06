import 'dart:async';
import 'package:flutter/foundation.dart';
import '../core/api_client.dart';
import '../core/models.dart';
import '../core/push_service.dart';
import 'models.dart';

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

/// Session + active-role state for the app. A single account can hold Student
/// and/or Tutor roles (FR-1.3); [activeRole] drives which experience is shown and
/// can be switched in-app for accounts that have both.
class AuthService extends ChangeNotifier {
  AuthService(this._api) {
    _api.onUnauthorized = _onSessionLost;
  }

  final ApiClient _api;

  AppUser? _user;
  bool _initializing = true;
  AppRole _activeRole = AppRole.student;
  // Bumped on every avatar upload/removal. The avatar image URL never changes
  // (it's always "my own current avatar"), so this is what tells the widget
  // displaying it to discard its cached bytes and refetch.
  int _avatarVersion = 0;

  AppUser? get user => _user;
  bool get initializing => _initializing;
  bool get isAuthenticated => _user != null;

  /// Guideline documents this user must accept before they can use PeerTute
  /// (URGENT_BUGS item 12). Empty means nothing is owed.
  ///
  /// Mirrored here rather than fetched by the gate screen because the router redirects on
  /// it, and a router redirect cannot await a network call. It is refreshed at every point
  /// the answer can change: session restore, sign-in, sign-up, and becoming a tutor.
  ///
  /// This is a *convenience*, not the enforcement. The server rejects gated endpoints with
  /// `guidelines_required` regardless of what the client believes, so a stale or tampered
  /// value here cannot get anyone past the gate.
  List<GuidelinesDoc> get outstandingGuidelines => List.unmodifiable(_outstandingGuidelines);
  List<GuidelinesDoc> _outstandingGuidelines = const [];
  bool get needsGuidelines => _outstandingGuidelines.isNotEmpty;
  AppRole get activeRole => _activeRole;
  bool get canSwitchRole => _user?.isTutor == true && _user?.isStudent == true;
  int get avatarVersion => _avatarVersion;

  /// Fetch the current user's avatar bytes, or null if none is set.
  Future<Uint8List?> fetchAvatarBytes() async {
    if (_user?.avatarUrl == null) return null;
    try {
      return await _api.getBytes(_user!.avatarUrl!);
    } on ApiException catch (e) {
      if (e.statusCode == 404) return null;
      rethrow;
    }
  }

  Future<void> updateAccount({String? name, String? phone}) async {
    final body = <String, dynamic>{};
    if (name != null) body['name'] = name;
    if (phone != null) body['phone'] = phone;
    final res = await _api.put('/auth/me', body) as Map<String, dynamic>;
    _user = AppUser.fromJson(res);
    notifyListeners();
  }

  Future<void> uploadAvatar({
    required List<int> bytes,
    required String filename,
    required String contentType,
  }) async {
    final res = await _api.postMultipart(
      '/auth/me/avatar',
      fileField: 'file',
      filename: filename,
      bytes: bytes,
      contentType: contentType,
    ) as Map<String, dynamic>;
    _user = AppUser.fromJson(res);
    _avatarVersion++;
    notifyListeners();
  }

  Future<void> removeAvatar() async {
    final res = await _api.delete('/auth/me/avatar') as Map<String, dynamic>;
    _user = AppUser.fromJson(res);
    _avatarVersion++;
    notifyListeners();
  }

  /// Restore a session on launch, if any.
  Future<void> bootstrap() async {
    if (_api.hasSession) {
      try {
        _user = AppUser.fromJson(await _api.get('/auth/me') as Map<String, dynamic>);
        await _loadOutstandingGuidelines();
        unawaited(PushService.instance.registerForCurrentUser(_api));
      } catch (_) {
        await _api.clearTokens();
        _user = null;
        _outstandingGuidelines = const [];
      }
    }
    _initializing = false;
    notifyListeners();
  }

  /// Refreshes what the signed-in user still has to agree to.
  ///
  /// A failure here deliberately leaves the previous value alone rather than clearing it.
  /// Treating a network blip as "nothing outstanding" would drop the gate for the rest of
  /// the session; the server would still refuse every gated call, so the user would get a
  /// working-looking app where nothing works.
  Future<void> _loadOutstandingGuidelines() async {
    try {
      final res = await _api.get('/me/guidelines/outstanding') as Map<String, dynamic>;
      _outstandingGuidelines = (res['items'] as List)
          .map((e) => GuidelinesDoc.fromJson(e as Map<String, dynamic>))
          .toList();
    } catch (_) {
      // Keep the last known value.
    }
  }

  /// Records agreement to one document and re-reads what remains, so a user who owes both
  /// the user and tutor guidelines is walked through them one after the other.
  Future<void> acceptGuidelines(GuidelinesDoc doc) async {
    await _api.post('/me/guidelines/accept', {'audience': doc.audience, 'version': doc.version});
    await _loadOutstandingGuidelines();
    notifyListeners();
  }

  Future<void> signUp({
    required String email,
    required String password,
    required String name,
    required String phone,
  }) async {
    final res = await _api.post('/auth/signup', {
      'email': email,
      'password': password,
      'name': name,
      'phone': phone,
    }) as Map<String, dynamic>;
    await _applyAuthResult(res);
  }

  Future<void> logIn({required String email, required String password}) async {
    final res = await _api.post('/auth/login', {
      'email': email,
      'password': password,
    }) as Map<String, dynamic>;
    await _applyAuthResult(res);
  }

  /// Asks for a password-reset email (URGENT_BUGS item 3).
  ///
  /// Returns whether the *mail transport* is configured, not whether an account exists —
  /// the server deliberately answers the same way for an unknown address so this endpoint
  /// can't be used to discover who has a PeerTute account.
  Future<bool> requestPasswordReset(String email) async {
    final res = await _api.post('/auth/forgot-password', {'email': email}) as Map<String, dynamic>;
    return res['delivered'] as bool? ?? false;
  }

  /// Sets a new password from an emailed token. Does not sign the user in: the server
  /// revokes every existing session on reset, so signing in afresh is the honest next step
  /// and confirms the new password actually works.
  Future<void> resetPassword({required String token, required String password}) async {
    await _api.post('/auth/reset-password', {'token': token, 'password': password});
  }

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

  Future<void> logOut() async {
    final rt = _api.refreshToken;
    _user = null;
    _outstandingGuidelines = const [];
    _activeRole = AppRole.student;
    notifyListeners();
    if (rt != null) {
      try {
        await _api.post('/auth/logout', {'refreshToken': rt});
      } catch (_) {/* best effort */}
    }
    await PushService.instance.unregister(_api);
    await _api.clearTokens();
  }

  /// Soft-deletes the account server-side (anonymized, login blocked, history kept intact
  /// for the other party — see AuthService.deleteAccount on the API) and clears the local
  /// session. Throws ApiException(409) if there's an active/pending session to resolve first.
  Future<void> deleteAccount() async {
    await _api.delete('/auth/me');
    _user = null;
    _outstandingGuidelines = const [];
    _activeRole = AppRole.student;
    await PushService.instance.unregister(_api);
    await _api.clearTokens();
    notifyListeners();
  }

  void setActiveRole(AppRole role) {
    if (_activeRole == role) return;
    _activeRole = role;
    notifyListeners();
  }

  /// Re-fetch the account (e.g. after registering as a tutor) and, if the user just
  /// became a tutor, switch them into the tutor experience. Also resyncs (and rotates)
  /// the session token so any role change just made server-side is reflected in the
  /// access token immediately, not just in local state — call sites should be aware
  /// this rotates the refresh token pair, same as any other call to `/auth/refresh`.
  Future<void> refreshUser() async {
    final wasTutor = _user?.isTutor ?? false;
    await _api.refreshSession(); // best-effort; failure here shouldn't block the /auth/me read
    _user = AppUser.fromJson(await _api.get('/auth/me') as Map<String, dynamic>);
    if (!wasTutor && _user!.isTutor) _activeRole = AppRole.tutor;
    // Becoming a tutor raises the tutor guidelines gate. This is the call site that makes
    // "pops up once, after becoming a tutor" happen — BecomeTutorScreen already calls
    // refreshUser() on success, so the gate appears on the very next frame.
    await _loadOutstandingGuidelines();
    notifyListeners();
  }

  Future<void> _applyAuthResult(Map<String, dynamic> res) async {
    await _api.setTokens(res['accessToken'] as String, res['refreshToken'] as String);
    _user = AppUser.fromJson(res['user'] as Map<String, dynamic>);
    _activeRole = _user!.isTutor && !_user!.isStudent ? AppRole.tutor : AppRole.student;
    await _loadOutstandingGuidelines();
    unawaited(PushService.instance.registerForCurrentUser(_api));
    notifyListeners();
  }

  void _onSessionLost() {
    _user = null;
    _outstandingGuidelines = const [];
    notifyListeners();
  }
}
