import 'package:flutter/foundation.dart';
import '../core/api_client.dart';
import 'models.dart';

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

  AppUser? get user => _user;
  bool get initializing => _initializing;
  bool get isAuthenticated => _user != null;
  AppRole get activeRole => _activeRole;
  bool get canSwitchRole => _user?.isTutor == true && _user?.isStudent == true;

  /// Restore a session on launch, if any.
  Future<void> bootstrap() async {
    if (_api.hasSession) {
      try {
        _user = AppUser.fromJson(await _api.get('/auth/me') as Map<String, dynamic>);
      } catch (_) {
        await _api.clearTokens();
        _user = null;
      }
    }
    _initializing = false;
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

  Future<void> logOut() async {
    final rt = _api.refreshToken;
    _user = null;
    _activeRole = AppRole.student;
    notifyListeners();
    if (rt != null) {
      try {
        await _api.post('/auth/logout', {'refreshToken': rt});
      } catch (_) {/* best effort */}
    }
    await _api.clearTokens();
  }

  void setActiveRole(AppRole role) {
    if (_activeRole == role) return;
    _activeRole = role;
    notifyListeners();
  }

  /// Re-fetch the account (e.g. after registering as a tutor) and, if the user just
  /// became a tutor, switch them into the tutor experience.
  Future<void> refreshUser() async {
    final wasTutor = _user?.isTutor ?? false;
    _user = AppUser.fromJson(await _api.get('/auth/me') as Map<String, dynamic>);
    if (!wasTutor && _user!.isTutor) _activeRole = AppRole.tutor;
    notifyListeners();
  }

  Future<void> _applyAuthResult(Map<String, dynamic> res) async {
    await _api.setTokens(res['accessToken'] as String, res['refreshToken'] as String);
    _user = AppUser.fromJson(res['user'] as Map<String, dynamic>);
    _activeRole = _user!.isTutor && !_user!.isStudent ? AppRole.tutor : AppRole.student;
    notifyListeners();
  }

  void _onSessionLost() {
    _user = null;
    notifyListeners();
  }
}
