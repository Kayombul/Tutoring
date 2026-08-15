/// App-wide configuration.
///
/// The API base URL defaults to localhost on every platform. For web that is direct;
/// for a phone or an emulator it works through an adb reverse tunnel, set up per device:
///
///     adb -s <device> reverse tcp:3000 tcp:3000
///
/// which makes the device's own localhost:3000 resolve to the dev machine. This used to
/// default to 10.0.2.2 (the Android *emulator's* alias for the host), but that address
/// does not route from physical hardware, so any real-device run that forgot the
/// --dart-define below failed with a connection timeout that looked like a server fault.
/// A tunnel works for emulators too, so one default now covers every case.
///
/// Override with --dart-define=API_BASE_URL=... to point at a hosted API, or at this
/// machine's LAN address when testing without adb.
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
    return 'http://localhost:$apiPort/api';
  }
}
