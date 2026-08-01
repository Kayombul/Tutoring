import 'dart:async';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import '../messages/session_chat_screen.dart';
import '../search/group_session_detail_screen.dart';
import '../search/request_chat_screen.dart';
import '../session/session_detail_screen.dart';
import '../tutor/subscription_screen.dart';

/// Given a notification's `type` and `data` payload, builds the screen a tap should
/// open — shared by an in-app row tap (NotificationsScreen) and a real push tap
/// (PushService.onNotificationTap, wired in AppShell), so the two never drift apart.
/// `title` is used only as a cosmetic AppBar label for request-thread destinations.
Widget? notificationDestination(String type, Map<String, String>? data, {String title = ''}) {
  switch (type) {
    case 'booking_requested':
    case 'booking_accepted':
    case 'booking_declined':
    case 'booking_cancelled':
    case 'booking_timeout':
    case 'review_received':
      final bookingId = data?['bookingId'] ?? data?['sessionId'];
      return bookingId == null ? null : SessionDetailScreen(sessionId: bookingId);
    case 'message_received':
      final sessionId = data?['sessionId'];
      return sessionId == null ? null : SessionChatScreen(sessionId: sessionId, title: title);
    case 'group_session_joined':
    case 'group_message_received':
    case 'group_session_reminder':
      final groupSessionId = data?['groupSessionId'];
      return groupSessionId == null ? null : GroupSessionDetailScreen(groupSessionId: groupSessionId);
    case 'request_interest':
    case 'request_message_received':
      final interestId = data?['interestId'];
      return interestId == null ? null : RequestChatScreen(interestId: interestId, tutorName: title);
    case 'subscription_grace':
    case 'subscription_lapsed':
      return const SubscriptionScreen();
    default:
      return null;
  }
}

/// The full notification list, opened from AppShell's bell icon. Tapping a row marks it
/// read and deep-links to the relevant screen using the notification's `data` payload.
class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});
  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  Future<NotificationsPage>? _future;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  void _load() => setState(() {
        _future = _api.listNotifications();
      });

  Future<void> _markAllRead() async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await _api.markAllNotificationsRead();
      _load();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _onTap(NotificationItem n) async {
    if (!n.read) {
      unawaited(_api.markNotificationRead(n.id));
    }
    final destination = notificationDestination(n.type, n.data, title: n.title);
    if (destination != null && mounted) {
      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => destination));
    }
    _load();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Notifications'),
        actions: [
          TextButton(
            onPressed: _busy ? null : _markAllRead,
            child: const Text('Mark all read'),
          ),
        ],
      ),
      body: FutureBuilder<NotificationsPage>(
        future: _future,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) return const LoadingView();
          if (snap.hasError) return ErrorView(snap.error.toString(), onRetry: _load);
          final items = snap.data?.items ?? [];
          if (items.isEmpty) {
            return const EmptyView(
              icon: Icons.notifications_none_rounded,
              title: 'No notifications yet',
              message: 'Booking updates, messages, and account alerts will show up here.',
            );
          }
          return RefreshIndicator(
            onRefresh: () async => _load(),
            child: ListView.separated(
              padding: const EdgeInsets.all(16),
              itemCount: items.length,
              itemBuilder: (_, i) => _row(items[i]),
              separatorBuilder: (_, _) => const SizedBox(height: 8),
            ),
          );
        },
      ),
    );
  }

  Widget _row(NotificationItem n) {
    return Material(
      color: n.read ? Colors.transparent : AppColors.teal.withValues(alpha: 0.08),
      borderRadius: BorderRadius.circular(14),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () => _onTap(n),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (!n.read)
                Padding(
                  padding: const EdgeInsets.only(top: 6, right: 10),
                  child: Container(
                    width: 8,
                    height: 8,
                    decoration: BoxDecoration(color: AppColors.teal, shape: BoxShape.circle),
                  ),
                ),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(n.title,
                        style: TextStyle(
                            fontWeight: n.read ? FontWeight.w600 : FontWeight.w800, fontSize: 15)),
                    const SizedBox(height: 4),
                    Text(n.body, style: TextStyle(color: AppColors.inkSoft, fontSize: 13)),
                    const SizedBox(height: 6),
                    Text(DateFormat.MMMd().add_jm().format(n.createdAt),
                        style: TextStyle(color: AppColors.inkSoft, fontSize: 12)),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
