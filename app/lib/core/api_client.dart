import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'config.dart';

/// Thrown for any non-2xx API response. [message] is safe to show to users.
class ApiException implements Exception {
  ApiException(this.statusCode, this.message, {this.code, this.requiredTier, this.reason});

  /// The HTTP status, or [networkFailure] when the request never completed at all.
  final int statusCode;
  final String message;

  /// Machine-readable error code from the server, when it sends one (e.g.
  /// `ENTITLEMENT_REQUIRED`). Present so the UI can react to *why* something failed rather
  /// than pattern-matching the human message, which is free to change.
  final String? code;

  /// For [isEntitlementRequired]: the plan tier that would allow what was just refused.
  /// Sent by the server rather than inferred here — the app must not guess which plan to
  /// sell, especially since the right answer differs for students and tutors.
  final String? requiredTier;

  /// Which rule refused, e.g. `file_too_large_for_tier`, `daily_limit_reached`.
  final String? reason;

  /// A refusal the user can act on by upgrading, as opposed to one they cannot.
  bool get isEntitlementRequired => code == 'ENTITLEMENT_REQUIRED';

  /// Sentinel [statusCode] for a request that timed out or never reached the server,
  /// so there is no real HTTP status to report. Distinguishable from any 4xx/5xx.
  static const int networkFailure = 0;

  bool get isNetworkFailure => statusCode == networkFailure;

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

  /// How long a single request may take before it's abandoned. Without a timeout a
  /// connection that never establishes — wrong API host, blocked port, dead Wi-Fi —
  /// leaves the caller awaiting forever, so the UI sits on a spinner with no error.
  static const _requestTimeout = Duration(seconds: 15);

  /// Uploads carry up to 15 MiB (see MessageAttachmentsService), which needs a far
  /// more generous budget than a JSON round trip on a slow campus connection.
  static const _uploadTimeout = Duration(seconds: 90);

  String? _access;
  String? _refresh;
  Future<bool>? _refreshing;

  /// Called when the session can no longer be recovered (refresh failed).
  void Function()? onUnauthorized;

  bool get hasSession => _refresh != null;
  String? get refreshToken => _refresh;

  /// Forces a token refresh (e.g. after a server-side change to the account's role
  /// claims, such as registering as a tutor). Returns false if there's no session or
  /// the refresh token is invalid — callers should treat this as best-effort and not
  /// block on it; the existing 401-triggered refresh-and-retry in [_send] remains the
  /// fallback safety net for any subsequent authenticated call.
  Future<bool> refreshSession() async {
    try {
      return await _tryRefresh();
    } on ApiException {
      return false; // best-effort by contract — never throws at the caller.
    }
  }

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
  Future<dynamic> patch(String path, [Object? body]) => _send('PATCH', path, body);
  Future<dynamic> delete(String path) => _send('DELETE', path);

  /// Fetch a binary response body (e.g. an avatar image), with the same auth +
  /// one-shot-refresh-retry contract as [_send].
  Future<Uint8List> getBytes(String path, [bool retry = true]) async {
    final res = await _raw('GET', path, null, withAuth: true);
    if (res.statusCode == 401 && retry && _refresh != null) {
      if (await _tryRefresh()) return getBytes(path, false);
      await clearTokens();
      onUnauthorized?.call();
      throw ApiException(401, 'Your session has expired. Please sign in again.');
    }
    if (res.statusCode >= 400) throw _errorFrom(res);
    return res.bodyBytes;
  }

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
    return _bounded(_uploadTimeout, () async {
      final streamed = await req.send();
      return http.Response.fromStream(streamed);
    });
  }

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

    return _bounded(_requestTimeout, () {
      switch (method) {
        case 'POST':
          return http.post(uri, headers: headers, body: encoded);
        case 'PUT':
          return http.put(uri, headers: headers, body: encoded);
        case 'PATCH':
          return http.patch(uri, headers: headers, body: encoded);
        case 'DELETE':
          return http.delete(uri, headers: headers, body: encoded);
        default:
          return http.get(uri, headers: headers);
      }
    });
  }

  /// Runs [send] under [timeout] and turns transport-level failures into an
  /// [ApiException] the UI can show, so callers only ever handle one error type.
  /// package:http wraps socket errors in ClientException on every platform, so this
  /// stays web-safe (no dart:io import).
  Future<http.Response> _bounded(
      Duration timeout, Future<http.Response> Function() send) async {
    try {
      return await send().timeout(timeout);
    } on TimeoutException {
      throw ApiException(ApiException.networkFailure,
          'The server took too long to respond. Check your connection and try again.');
    } on http.ClientException {
      throw ApiException(ApiException.networkFailure,
          "Couldn't reach the server. Check your connection and try again.");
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
    } on ApiException catch (e) {
      // A refresh that never reached the server says nothing about whether the token
      // is still valid. Returning false here would sign the user out over a dropped
      // connection, so let the network error surface and keep the session intact.
      if (e.isNetworkFailure) rethrow;
      return false;
    } catch (_) {
      return false;
    }
  }

  ApiException _errorFrom(http.Response res) {
    String message = 'Something went wrong (${res.statusCode})';
    String? code;
    String? requiredTier;
    String? reason;
    try {
      final json = jsonDecode(res.body);
      final m = json['message'];
      if (m is List) {
        message = m.join(', ');
      } else if (m is String) {
        message = m;
      }
      // Structured refusals (Nest puts the thrown object at the body root) carry enough for
      // the UI to offer a specific upgrade instead of a dead end.
      if (json is Map<String, dynamic>) {
        code = json['code'] as String?;
        requiredTier = json['requiredTier'] as String?;
        reason = json['reason'] as String?;
      }
    } catch (_) {/* non-JSON body */}
    return ApiException(res.statusCode, message, code: code, requiredTier: requiredTier, reason: reason);
  }
}
