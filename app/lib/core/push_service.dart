import 'dart:async';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'api_client.dart';
import 'session_alerts.dart';

/// Wires real push delivery via FCM: device-token registration, foreground message
/// display, and background/terminated-tap deep-linking. `Firebase.initializeApp()`
/// only succeeds once the project owner supplies a real Firebase project
/// (`google-services.json` for the Android build, plus applying the Google Services
/// Gradle plugin — a deliberately separate manual step, since applying that plugin
/// without the file present breaks the Android build for everyone; see
/// documentation/specs/2026-08-01-notifications-design.md). Until then, every method
/// here is a safe no-op — nothing else in the app depends on push being live.
class PushService {
  PushService._();
  static final PushService instance = PushService._();

  final FlutterLocalNotificationsPlugin _local = FlutterLocalNotificationsPlugin();
  bool _initialized = false;
  bool _available = false;
  StreamSubscription<String>? _tokenRefreshSub;

  /// Called with a notification's `data` payload when the user taps a system push
  /// (background or terminated launch). The app wires this to the same
  /// "given this data, navigate somewhere" logic NotificationsScreen uses for an
  /// in-app row tap.
  void Function(Map<String, String> data)? onNotificationTap;

  Future<void> _ensureInitialized() async {
    if (_initialized) return;
    _initialized = true;
    try {
      await Firebase.initializeApp();
      await _local.initialize(
        settings: const InitializationSettings(
          android: AndroidInitializationSettings('@mipmap/ic_launcher'),
        ),
      );
      await SessionAlerts.ensureChannel(_local);
      _available = true;
    } catch (_) {
      // No Firebase project configured yet (or native setup incomplete) — push
      // stays inert. This is the expected state until the owner supplies credentials.
      _available = false;
    }
  }

  /// Call once login/signup/session-restore succeeds. Requests notification
  /// permission, registers the current device token, and wires message handling.
  Future<void> registerForCurrentUser(ApiClient api) async {
    await _ensureInitialized();
    if (!_available) return;
    try {
      await FirebaseMessaging.instance.requestPermission();
      final token = await FirebaseMessaging.instance.getToken();
      if (token != null) await _register(api, token);

      unawaited(_tokenRefreshSub?.cancel());
      _tokenRefreshSub = FirebaseMessaging.instance.onTokenRefresh.listen((t) => _register(api, t));

      FirebaseMessaging.onMessage.listen(_showForeground);
      FirebaseMessaging.onMessageOpenedApp.listen(_handleTap);
      final initial = await FirebaseMessaging.instance.getInitialMessage();
      if (initial != null) _handleTap(initial);
    } catch (_) {
      // Best-effort — a push-registration failure must never block sign-in.
    }
  }

  /// Call on logout, before tokens are cleared (unregistering needs a valid session).
  Future<void> unregister(ApiClient api) async {
    if (!_available) return;
    try {
      final token = await FirebaseMessaging.instance.getToken();
      if (token != null) await api.delete('/me/device-tokens/$token');
    } catch (_) {
      // Best-effort — logout must proceed regardless.
    }
    await _tokenRefreshSub?.cancel();
    _tokenRefreshSub = null;
  }

  Future<void> _register(ApiClient api, String token) async {
    try {
      await api.post('/me/device-tokens', {
        'token': token,
        'platform': defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android',
      });
    } catch (_) {
      // Best-effort.
    }
  }

  /// Foreground messages don't show a system banner on Android by default — show a
  /// local one so the user sees it while the app is open.
  ///
  /// Session-timer events route to the urgent channel (3-second vibration + sound,
  /// URGENT_BUGS item 9). Being in the foreground is exactly when this matters most: the
  /// user is often looking at the session screen with the other person in front of them.
  Future<void> _showForeground(RemoteMessage message) async {
    final n = message.notification;
    if (n == null) return;
    final type = message.data['type']?.toString();
    await _local.show(
      id: message.hashCode,
      title: n.title,
      body: n.body,
      notificationDetails: SessionAlerts.isUrgent(type)
          ? SessionAlerts.details()
          : const NotificationDetails(
              android: AndroidNotificationDetails('peertute_default', 'Notifications',
                  importance: Importance.high),
            ),
    );
  }

  void _handleTap(RemoteMessage message) {
    onNotificationTap?.call(message.data.map((k, v) => MapEntry(k, v.toString())));
  }
}
