import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../auth/auth_service.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import '../messages/session_chat_screen.dart';
import 'review_sheet.dart';
import 'session_view.dart';

class SessionDetailScreen extends StatefulWidget {
  const SessionDetailScreen({super.key, required this.sessionId});
  final String sessionId;

  @override
  State<SessionDetailScreen> createState() => _SessionDetailScreenState();
}

class _SessionDetailScreenState extends State<SessionDetailScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  late final String _myId = context.read<AuthService>().user!.id;
  Session? _session;
  String? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _reload();
  }

  Future<void> _reload() async {
    try {
      final s = await _api.session(widget.sessionId);
      if (mounted) setState(() { _session = s; _error = null; });
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    }
  }

  Future<void> _run(Future<void> Function() action, String okMsg) async {
    setState(() => _busy = true);
    try {
      await action();
      await _reload();
      if (mounted) showOk(context, okMsg);
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = _session;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Session'),
        actions: [
          if (s != null)
            IconButton(
              tooltip: 'Messages',
              icon: const Icon(Icons.chat_bubble_outline_rounded),
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(
                builder: (_) => SessionChatScreen(sessionId: s.id, title: SessionView(s, _myId).counterpartyName),
              )),
            ),
        ],
      ),
      body: _error != null && s == null
          ? ErrorView(_error!, onRetry: _reload)
          : s == null
              ? const LoadingView()
              : _content(SessionView(s, _myId)),
    );
  }

  Widget _content(SessionView view) {
    final s = view.s;
    return Column(children: [
      Expanded(
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            _header(view),
            const SizedBox(height: 16),
            _phaseBanner(view),
            const SizedBox(height: 16),
            _timerCard(view),
            if (s.status == 'completed' || s.status == 'closed') ...[
              const SizedBox(height: 16),
              _paymentCard(view),
            ],
            if (s.meetupLocation != null || (s.locationNote?.isNotEmpty ?? false)) ...[
              const SizedBox(height: 16),
              _meetupCard(s),
            ],
            const SizedBox(height: 8),
          ],
        ),
      ),
      _actionBar(view),
    ]);
  }

  Widget _header(SessionView view) {
    final s = view.s;
    return Row(children: [
      InitialsAvatar(
        view.counterpartyName,
        radius: 26,
        avatarLoader: () => _api.fetchUserAvatarBytes(view.counterpartyId),
        avatarKey: view.counterpartyId,
      ),
      const SizedBox(width: 14),
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(view.counterpartyName, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
          Text(s.course.label, style: TextStyle(color: AppColors.inkSoft, fontSize: 13)),
        ]),
      ),
      StatusPill(s.status),
    ]);
  }

  Widget _phaseBanner(SessionView view) {
    final p = view.phase;
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppColors.teal.withValues(alpha: 0.07),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: AppColors.teal.withValues(alpha: 0.18)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(p.title, style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16, color: AppColors.tealDark)),
        const SizedBox(height: 4),
        Text(p.description, style: TextStyle(height: 1.4, color: AppColors.ink)),
      ]),
    );
  }

  /// The signature dual-timer: both parties' start/stop state side by side, so the
  /// mutual-confirmation trust mechanic is legible at a glance.
  Widget _timerCard(SessionView view) {
    final s = view.s;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('Session timer', style: TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 2),
          Text('Both timers must agree — the server locks the lower time if they differ.',
              style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5)),
          const SizedBox(height: 14),
          _timerRow('You', view.iAmStudent ? s.studentTimerStart : s.tutorTimerStart,
              view.iAmStudent ? s.studentTimerEnd : s.tutorTimerEnd),
          const Divider(height: 22),
          _timerRow(view.counterpartyName, view.iAmStudent ? s.tutorTimerStart : s.studentTimerStart,
              view.iAmStudent ? s.tutorTimerEnd : s.studentTimerEnd),
        ]),
      ),
    );
  }

  Widget _timerRow(String who, DateTime? start, DateTime? end) {
    final (icon, color, label) = switch ((start, end)) {
      (null, _) => (Icons.radio_button_unchecked_rounded, AppColors.inkSoft, 'Not started'),
      (final s?, null) => (Icons.play_circle_fill_rounded, AppColors.teal, 'Running · from ${DateFormat.jm().format(s)}'),
      (final s?, final e?) => (Icons.check_circle_rounded, AppColors.ok, 'Stopped · ${_duration(s, e)}'),
    };
    return Row(children: [
      Icon(icon, color: color, size: 22),
      const SizedBox(width: 12),
      Text(who, style: const TextStyle(fontWeight: FontWeight.w600)),
      const Spacer(),
      Text(label, style: TextStyle(color: color == AppColors.inkSoft ? AppColors.inkSoft : AppColors.ink, fontSize: 13)),
    ]);
  }

  String _duration(DateTime a, DateTime b) {
    final mins = b.difference(a).inMinutes;
    if (mins < 60) return '$mins min';
    return '${mins ~/ 60}h ${mins % 60}m';
  }

  Widget _paymentCard(SessionView view) {
    Widget row(String who, bool acked) => Row(children: [
          Icon(acked ? Icons.check_circle_rounded : Icons.radio_button_unchecked_rounded,
              color: acked ? AppColors.ok : AppColors.inkSoft, size: 20),
          const SizedBox(width: 10),
          Text(who),
          const Spacer(),
          Text(acked ? 'Confirmed' : 'Pending',
              style: TextStyle(color: acked ? AppColors.ok : AppColors.inkSoft, fontSize: 13, fontWeight: FontWeight.w600)),
        ]);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('Payment (off-platform)', style: TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 12),
          row('You', view.myPaymentAck),
          const SizedBox(height: 10),
          row(view.counterpartyName, view.otherPaymentAck),
        ]),
      ),
    );
  }

  Widget _meetupCard(Session s) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Row(children: [
          Icon(Icons.place_outlined, color: AppColors.teal),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(s.meetupLocation?.name ?? 'Meetup', style: const TextStyle(fontWeight: FontWeight.w600)),
              if (s.locationNote?.isNotEmpty ?? false)
                Text(s.locationNote!, style: TextStyle(color: AppColors.inkSoft, fontSize: 13)),
            ]),
          ),
        ]),
      ),
    );
  }

  Widget _actionBar(SessionView view) {
    final actions = view.actions;
    if (actions.isEmpty) return const SizedBox.shrink();
    return SafeArea(
      minimum: const EdgeInsets.fromLTRB(16, 8, 16, 16),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        for (final a in actions) ...[_button(a, view), const SizedBox(height: 8)],
      ]),
    );
  }

  Widget _button(SessionAction a, SessionView view) {
    final id = view.s.id;
    switch (a) {
      case SessionAction.startTimer:
        return _primary(Icons.play_arrow_rounded, 'Start my timer',
            () => _run(() => _api.startTimer(id), 'Timer started'));
      case SessionAction.stopTimer:
        return _primary(Icons.stop_rounded, view.disputed ? 'Re-stop to adjust' : 'Stop my timer',
            () => _run(() => _api.stopTimer(id), 'Timer stopped'));
      case SessionAction.acknowledgePayment:
        return _primary(Icons.check_rounded, 'Confirm payment settled',
            () => _run(() => _api.acknowledgePayment(id), 'Payment confirmed'));
      case SessionAction.review:
        return _primary(Icons.star_rounded, 'Leave a review', () => _openReview(view));
      case SessionAction.accept:
        return _primary(Icons.check_rounded, 'Accept request', () => _run(() => _api.accept(id), 'Session confirmed'));
      case SessionAction.decline:
        return _danger('Decline', () => _run(() => _api.decline(id), 'Request declined'));
      case SessionAction.cancel:
        return _danger('Cancel session', () => _confirmCancel(id));
    }
  }

  Widget _primary(IconData icon, String label, VoidCallback onTap) =>
      FilledButton.icon(onPressed: _busy ? null : onTap, icon: Icon(icon), label: Text(label));

  Widget _danger(String label, VoidCallback onTap) => OutlinedButton(
        onPressed: _busy ? null : onTap,
        style: OutlinedButton.styleFrom(foregroundColor: AppColors.danger, side: BorderSide(color: AppColors.dangerBg)),
        child: Text(label),
      );

  Future<void> _confirmCancel(String id) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('Cancel this session?'),
        content: const Text('This can’t be undone. You can always request another.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Keep it')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Cancel session'),
          ),
        ],
      ),
    );
    if (ok == true) await _run(() => _api.cancel(id), 'Session cancelled');
  }

  Future<void> _openReview(SessionView view) async {
    final submitted = await ReviewSheet.show(context, sessionId: view.s.id, targetName: view.counterpartyName);
    if (submitted == true) await _reload();
  }
}
