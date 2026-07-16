import 'package:flutter/foundation.dart' show kIsWeb;

/// App-wide configuration. The API base URL differs by platform: web talks to
/// localhost, the Android emulator reaches the host machine via 10.0.2.2.
class AppConfig {
  static const int apiPort = 3000;

  static String get apiBaseUrl {
    if (kIsWeb) return 'http://localhost:$apiPort/api';
    return 'http://10.0.2.2:$apiPort/api';
  }
}
