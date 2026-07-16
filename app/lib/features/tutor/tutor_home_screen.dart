import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import '../session/session_detail_screen.dart';

/// Tutor Home: incoming booking requests to accept/decline, and active sessions.
class TutorHomeScreen extends StatefulWidget {
  const TutorHomeScreen({super.key});
  @override
  State<TutorHomeScreen> createState() => _TutorHomeScreenState();
}

class _TutorHomeScreenState extends State<TutorHomeScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  late Future<Paged<Session>> _future = _api.sessions(role: 'tutor');
  bool _busy = false;

  void _reload() => setState(() => _future = _api.sessions(role: 'tutor'));

  Future<void> _act(Future<void> Function() action, String ok) async {
    setState(() => _busy = true);
    try {
      await action();
      if (mounted) showOk(context, ok);
      _reload();
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<Paged<Session>>(
      future: _future,
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) return const LoadingView();
        if (snap.hasError) return ErrorView(snap.error.toString(), onRetry: _reload);
        final all = snap.data!.items;
        final requests = all.where((s) => s.status == 'requested').toList();
        final active = all.where((s) => ['confirmed', 'in_progress', 'completed'].contains(s.status)).toList();

        if (all.isEmpty) {
          return const EmptyView(
              icon: Icons.inbox_rounded,
              title: 'No sessions yet',
              message: 'When students request a session, it will appear here.');
        }
        return RefreshIndicator(
          onRefresh: () async => _reload(),
          child: ListView(padding: const EdgeInsets.all(16), children: [
            if (requests.isNotEmpty) ...[
              SectionLabel('Requests (${requests.length})'),
              ...requests.map(_requestCard),
              const SizedBox(height: 12),
            ],
            SectionLabel(active.isEmpty ? 'Active' : 'Active (${active.length})'),
            if (active.isEmpty)
              const Text('Nothing active right now.', style: TextStyle(color: AppColors.inkSoft))
            else
              ...active.map(_activeCard),
          ]),
        );
      },
    );
  }

  Widget _requestCard(Session s) {
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      child: Card(
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              InitialsAvatar(s.student.name, radius: 20),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(s.student.name, style: const TextStyle(fontWeight: FontWeight.w700)),
                  Text(s.course.label, maxLines: 1, overflow: TextOverflow.ellipsis,
                      style: const TextStyle(color: AppColors.inkSoft, fontSize: 13)),
                ]),
              ),
            ]),
            if (s.meetupLocation != null || (s.locationNote?.isNotEmpty ?? false)) ...[
              const SizedBox(height: 8),
              Row(children: [
                const Icon(Icons.place_outlined, size: 16, color: AppColors.inkSoft),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    [s.meetupLocation?.name, s.locationNote].where((e) => e != null && e.isNotEmpty).join(' · '),
                    style: const TextStyle(color: AppColors.inkSoft, fontSize: 13),
                  ),
                ),
              ]),
            ],
            const SizedBox(height: 12),
            Row(children: [
              Expanded(
                child: OutlinedButton(
                  onPressed: _busy ? null : () => _act(() => _api.decline(s.id), 'Request declined'),
                  style: OutlinedButton.styleFrom(foregroundColor: AppColors.danger, minimumSize: const Size(0, 44)),
                  child: const Text('Decline'),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: FilledButton(
                  onPressed: _busy ? null : () => _act(() => _api.accept(s.id), 'Session confirmed'),
                  style: FilledButton.styleFrom(minimumSize: const Size(0, 44)),
                  child: const Text('Accept'),
                ),
              ),
            ]),
          ]),
        ),
      ),
    );
  }

  Widget _activeCard(Session s) {
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      child: Card(
        child: InkWell(
          borderRadius: BorderRadius.circular(16),
          onTap: () async {
            await Navigator.of(context).push(MaterialPageRoute(builder: (_) => SessionDetailScreen(sessionId: s.id)));
            _reload();
          },
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Row(children: [
              InitialsAvatar(s.student.name, radius: 20),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Expanded(child: Text(s.student.name, style: const TextStyle(fontWeight: FontWeight.w700))),
                    StatusPill(s.status),
                  ]),
                  const SizedBox(height: 2),
                  Text('${s.course.code} · ${DateFormat.MMMd().add_jm().format(s.createdAt)}',
                      style: const TextStyle(color: AppColors.inkSoft, fontSize: 13)),
                ]),
              ),
              const Icon(Icons.chevron_right_rounded, color: AppColors.inkSoft),
            ]),
          ),
        ),
      ),
    );
  }
}
