import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';

class GroupSessionDetailScreen extends StatefulWidget {
  const GroupSessionDetailScreen({super.key, required this.groupSessionId});
  final String groupSessionId;

  @override
  State<GroupSessionDetailScreen> createState() => _GroupSessionDetailScreenState();
}

class _GroupSessionDetailScreenState extends State<GroupSessionDetailScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  late Future<GroupSessionDetail> _future = _api.groupSession(widget.groupSessionId);
  bool _joining = false;

  void _reload() => setState(() => _future = _api.groupSession(widget.groupSessionId));

  Future<void> _join() async {
    setState(() => _joining = true);
    try {
      await _api.joinGroupSession(widget.groupSessionId);
      if (mounted) {
        showOk(context, 'You\'re in! See you at the session.');
        _reload();
      }
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _joining = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Group session')),
      body: FutureBuilder<GroupSessionDetail>(
        future: _future,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) return const LoadingView();
          if (snap.hasError) {
            return ErrorView(snap.error.toString(), onRetry: _reload);
          }
          final s = snap.data!;
          return Column(children: [
            Expanded(child: _body(s)),
            _actionBar(s),
          ]);
        },
      ),
    );
  }

  Widget _body(GroupSessionDetail s) {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Row(children: [
          Expanded(child: Text(s.title, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800))),
          StatusPill(s.status),
        ]),
        const SizedBox(height: 4),
        Text('${s.tutor.name} · ${s.course.label}', style: TextStyle(color: AppColors.inkSoft)),
        const SizedBox(height: 18),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              _infoRow(Icons.event_rounded, DateFormat.yMMMd().add_jm().format(s.scheduledStartAt)),
              const SizedBox(height: 8),
              _infoRow(Icons.timer_outlined, '${s.durationMinutes} minutes'),
              const SizedBox(height: 8),
              _infoRow(
                  s.mode == 'online' ? Icons.videocam_outlined : Icons.place_outlined,
                  s.mode == 'online' ? 'Online' : (s.meetupLocation?.name ?? 'In-person')),
              const SizedBox(height: 8),
              _infoRow(Icons.payments_outlined, 'K${s.pricePerStudent.toStringAsFixed(0)} per student'),
              const SizedBox(height: 8),
              _infoRow(Icons.groups_outlined, '${s.seatsTaken}/${s.maxSeats} seats taken'),
            ]),
          ),
        ),
        if (s.description != null && s.description!.isNotEmpty) ...[
          const SizedBox(height: 20),
          const SectionLabel('About this session'),
          Text(s.description!, style: const TextStyle(height: 1.45)),
        ],
        if (s.participants != null) ...[
          const SizedBox(height: 20),
          SectionLabel('Participants (${s.participants!.length})'),
          for (final p in s.participants!)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Row(children: [
                InitialsAvatar(p.name, radius: 16),
                const SizedBox(width: 10),
                Text(p.name, style: const TextStyle(fontWeight: FontWeight.w600)),
              ]),
            ),
        ],
        const SizedBox(height: 8),
      ],
    );
  }

  Widget _infoRow(IconData icon, String text) => Row(children: [
        Icon(icon, size: 18, color: AppColors.inkSoft),
        const SizedBox(width: 8),
        Expanded(child: Text(text)),
      ]);

  Widget _actionBar(GroupSessionDetail s) {
    if (s.isTutor || s.isParticipant || s.status != 'upcoming') {
      return const SizedBox.shrink();
    }
    return SafeArea(
      minimum: const EdgeInsets.all(16),
      child: FilledButton.icon(
        onPressed: _joining ? null : _join,
        icon: _joining
            ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2.2, color: Colors.white))
            : const Icon(Icons.check_circle_outline_rounded),
        label: Text(_joining ? 'Joining…' : 'Join session'),
      ),
    );
  }
}
