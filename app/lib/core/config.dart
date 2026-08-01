import 'package:flutter/foundation.dart' show kIsWeb;

/// App-wide configuration. The API base URL differs by platform: web talks to
/// localhost, the Android emulator reaches the host machine via 10.0.2.2 — unless
/// overridden at build time for a real deployment (see below).
class AppConfig {
  static const int apiPort = 3000;

  // Public identifier (safe to commit) for the Web OAuth client — blank until the Google
  // Cloud Console credentials exist (see documentation/specs/2026-07-18-google-sign-in-design.md).
  static const String googleWebClientId = '';

  /// Set via --dart-define=API_BASE_URL=https://your-api.example.com/api when building a
  /// release for a real deployment (e.g. Firebase App Distribution). Empty by default, which
  /// keeps every existing dev workflow (emulator, web, `flutter run`) unchanged.
  static const String _apiBaseUrlOverride = String.fromEnvironment('API_BASE_URL');

  static String get apiBaseUrl {
    if (_apiBaseUrlOverride.isNotEmpty) return _apiBaseUrlOverride;
    if (kIsWeb) return 'http://localhost:$apiPort/api';
    return 'http://10.0.2.2:$apiPort/api';
  }
}
