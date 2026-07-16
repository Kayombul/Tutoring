import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'config.dart';

/// Thrown for any non-2xx API response. [message] is safe to show to users.
class ApiException implements Exception {
  ApiException(this.statusCode, this.message);
  final int statusCode;
  final String message;
  @override
  String toString() => message;
}

/// HTTP client for the PeerTute API. Holds the access + refresh tokens (persisted
/// in SharedPreferences), attaches the bearer token, and transparently refreshes
/// once on a 401 before giving up. Mirrors the admin app's client contract.
class ApiClient {
  ApiClient(this._prefs) {
    _access = _prefs.getString(_kAccess);
    _refresh = _prefs.getString(_kRefresh);
  }

  final SharedPreferences _prefs;
  static const _kAccess = 'pt_access';
  static const _kRefresh = 'pt_refresh';

  String? _access;
  String? _refresh;
  Future<bool>? _refreshing;

  /// Called when the session can no longer be recovered (refresh failed).
  void Function()? onUnauthorized;

  bool get hasSession => _refresh != null;
  String? get refreshToken => _refresh;

  Future<void> setTokens(String access, String refresh) async {
    _access = access;
    _refresh = refresh;
    await _prefs.setString(_kAccess, access);
    await _prefs.setString(_kRefresh, refresh);
  }

  Future<void> clearTokens() async {
    _access = null;
    _refresh = null;
    await _prefs.remove(_kAccess);
    await _prefs.remove(_kRefresh);
  }

  Future<dynamic> get(String path) => _send('GET', path);
  Future<dynamic> post(String path, [Object? body]) => _send('POST', path, body);
  Future<dynamic> put(String path, [Object? body]) => _send('PUT', path, body);

  Future<dynamic> _send(String method, String path, [Object? body, bool retry = true]) async {
    final res = await _raw(method, path, body, withAuth: true);

    if (res.statusCode == 401 && retry && _refresh != null) {
      if (await _tryRefresh()) return _send(method, path, body, false);
      await clearTokens();
      onUnauthorized?.call();
      throw ApiException(401, 'Your session has expired. Please sign in again.');
    }
    if (res.statusCode >= 400) throw _errorFrom(res);
    if (res.body.isEmpty) return null;
    return jsonDecode(res.body);
  }

  Future<http.Response> _raw(String method, String path, Object? body,
      {required bool withAuth}) {
    final uri = Uri.parse('${AppConfig.apiBaseUrl}$path');
    final headers = <String, String>{};
    if (body != null) headers['Content-Type'] = 'application/json';
    if (withAuth && _access != null) headers['Authorization'] = 'Bearer $_access';
    final encoded = body != null ? jsonEncode(body) : null;

    switch (method) {
      case 'POST':
        return http.post(uri, headers: headers, body: encoded);
      case 'PUT':
        return http.put(uri, headers: headers, body: encoded);
      default:
        return http.get(uri, headers: headers);
    }
  }

  Future<bool> _tryRefresh() {
    // Collapse concurrent refreshes into one in-flight request.
    return _refreshing ??= _doRefresh().whenComplete(() => _refreshing = null);
  }

  Future<bool> _doRefresh() async {
    final rt = _refresh;
    if (rt == null) return false;
    try {
      final res = await _raw('POST', '/auth/refresh', {'refreshToken': rt}, withAuth: false);
      if (res.statusCode >= 400) return false;
      final json = jsonDecode(res.body) as Map<String, dynamic>;
      await setTokens(json['accessToken'] as String, json['refreshToken'] as String);
      return true;
    } catch (_) {
      return false;
    }
  }

  ApiException _errorFrom(http.Response res) {
    String message = 'Something went wrong (${res.statusCode})';
    try {
      final json = jsonDecode(res.body);
      final m = json['message'];
      if (m is List) {
        message = m.join(', ');
      } else if (m is String) {
        message = m;
      }
    } catch (_) {/* non-JSON body */}
    return ApiException(res.statusCode, message);
  }
}
