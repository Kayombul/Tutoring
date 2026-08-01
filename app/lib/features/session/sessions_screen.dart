import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../auth/auth_service.dart';
import '../../auth/models.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import '../messages/session_chat_screen.dart';
import 'session_detail_screen.dart';
import 'session_view.dart';

/// Sessions tab: the current user's bookings and history for the active role. In
/// [chatMode] (the Messages tab) tapping a session opens its chat thread instead.
class SessionsScreen extends StatefulWidget {
  const SessionsScreen({super.key, this.chatMode = false});
  final bool chatMode;
  @override
  State<SessionsScreen> createState() => _SessionsScreenState();
}

class _SessionsScreenState extends State<SessionsScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  late Future<Paged<Session>> _future;

  String get _role => context.read<AuthService>().activeRole == AppRole.tutor ? 'tutor' : 'student';

  @override
  void initState() {
    super.initState();
    _future = _api.sessions(role: _role);
  }

  void _reload() => setState(() { _future = _api.sessions(role: _role); });

  @override
  Widget build(BuildContext context) {
    final myId = context.read<AuthService>().user!.id;
    return FutureBuilder<Paged<Session>>(
      future: _future,
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) return const LoadingView();
        if (snap.hasError) return ErrorView(snap.error.toString(), onRetry: _reload);
        final items = snap.data!.items;
        if (items.isEmpty) {
          return EmptyView(
              icon: widget.chatMode ? Icons.chat_bubble_outline_rounded : Icons.event_note_rounded,
              title: widget.chatMode ? 'No conversations yet' : 'No sessions yet',
              message: 'Find a tutor and request a session — it will show up here.');
        }
        return RefreshIndicator(
          onRefresh: () async => _reload(),
          child: ListView.separated(
            padding: const EdgeInsets.all(16),
            itemCount: items.length,
            itemBuilder: (_, i) =>
                _SessionCard(session: items[i], myId: myId, chatMode: widget.chatMode, onChanged: _reload),
            separatorBuilder: (_, _) => const SizedBox(height: 12),
          ),
        );
      },
    );
  }
}

class _SessionCard extends StatelessWidget {
  const _SessionCard(
      {required this.session, required this.myId, required this.chatMode, required this.onChanged});
  final Session session;
  final String myId;
  final bool chatMode;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    final view = SessionView(session, myId);
    final api = context.read<PeerApi>();
    return Card(
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () async {
          await Navigator.of(context).push(MaterialPageRoute(
            builder: (_) => chatMode
                ? SessionChatScreen(sessionId: session.id, title: view.counterpartyName)
                : SessionDetailScreen(sessionId: session.id),
          ));
          onChanged();
        },
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(children: [
            InitialsAvatar(
              view.counterpartyName,
              radius: 22,
              avatarLoader: () => api.fetchUserAvatarBytes(view.counterpartyId),
              avatarKey: view.counterpartyId,
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Expanded(child: Text(view.counterpartyName, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15))),
                  StatusPill(session.status),
                ]),
                const SizedBox(height: 4),
                Text(session.course.label, maxLines: 1, overflow: TextOverflow.ellipsis,
                    style: TextStyle(color: AppColors.inkSoft, fontSize: 13)),
                const SizedBox(height: 4),
                Text('${view.phase.title} · ${DateFormat.MMMd().add_jm().format(session.createdAt)}',
                    style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5)),
              ]),
            ),
            Icon(Icons.chevron_right_rounded, color: AppColors.inkSoft),
          ]),
        ),
      ),
    );
  }
}
