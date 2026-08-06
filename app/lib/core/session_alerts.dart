import 'dart:typed_data';

import 'package:flutter_local_notifications/flutter_local_notifications.dart';

/// Interrupting alerts for session-timer events (URGENT_BUGS items 8 and 9).
///
/// Item 9 asks for a notification "with a 3-second vibration and a notification sound"
/// when one party stops the timer. These are the only notifications in PeerTute that are
/// allowed to be this loud, and they earn it: the recipient is standing in front of the
/// other person with a timer running and money attached to it, and a silent badge they
/// notice twenty minutes later is worse than useless — the 30-minute auto-end will have
/// fired by then.
///
/// The vibration lives on the Android *channel*, not on the individual notification.
/// Android has ignored per-notification vibration since O; the channel owns it. That has
/// one consequence worth knowing: **channel settings are frozen at creation**. Changing
/// the pattern later has no effect on a device that already created the channel, so the
/// channel id below is versioned. If the pattern ever changes, bump the id — otherwise
/// existing installs keep the old behaviour with no sign anything was wrong.
class SessionAlerts {
  const SessionAlerts._();

  /// Bump the `_v1` suffix when changing vibration or sound (see the class comment).
  static const String channelId = 'peertute_session_urgent_v1';
  static const String channelName = 'Session timer alerts';
  static const String channelDescription =
      'Alerts when the other person starts or stops a session timer, or a session ends by itself.';

  /// Notification types that get this treatment. Everything else stays on the default
  /// channel — if all notifications buzz for three seconds, none of them mean anything.
  static const Set<String> urgentTypes = {
    'session_start_awaiting',
    'session_stop_awaiting',
    'session_auto_ended',
  };

  static bool isUrgent(String? type) => type != null && urgentTypes.contains(type);

  /// `[delay, vibrate]` in milliseconds — no wait, then a single continuous 3-second buzz,
  /// which is what item 9 specifies. A pattern rather than `enableVibration` alone because
  /// the default is a short double-buzz.
  static final Int64List _vibrationPattern = Int64List.fromList([0, 3000]);

  static NotificationDetails details() => NotificationDetails(
        android: AndroidNotificationDetails(
          channelId,
          channelName,
          channelDescription: channelDescription,
          // max + high is what lets Android show this as a heads-up banner over whatever
          // the user is doing. Importance is the channel's; priority is the notification's,
          // and pre-O devices read the latter.
          importance: Importance.max,
          priority: Priority.high,
          playSound: true,
          enableVibration: true,
          vibrationPattern: _vibrationPattern,
          category: AndroidNotificationCategory.event,
        ),
      );

  /// Creates the channel up front so its vibration and sound exist before the first alert.
  /// Android creates a channel implicitly on first use, but doing it eagerly means the
  /// user can find and adjust it in system settings before ever being buzzed by it.
  static Future<void> ensureChannel(FlutterLocalNotificationsPlugin plugin) async {
    final android = plugin
        .resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
    if (android == null) return;
    await android.createNotificationChannel(AndroidNotificationChannel(
      channelId,
      channelName,
      description: channelDescription,
      importance: Importance.max,
      playSound: true,
      enableVibration: true,
      vibrationPattern: _vibrationPattern,
    ));
  }
}
