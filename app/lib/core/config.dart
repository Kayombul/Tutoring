import 'package:flutter/foundation.dart' show kIsWeb;

/// App-wide configuration. The API base URL differs by platform: web talks to
/// localhost, the Android emulator reaches the host machine via 10.0.2.2.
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
