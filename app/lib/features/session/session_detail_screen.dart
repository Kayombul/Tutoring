import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../auth/auth_service.dart';
import '../onboarding/coach_keys.dart';
import '../onboarding/coachmark.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import '../messages/session_chat_screen.dart';
import 'report_sheet.dart';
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

  /// Drives the elapsed clock, and re-polls so a change made by the *other* party — their
  /// start, their stop, or the server's auto-end — shows up without the user pulling to
  /// refresh. Chat is still polling too (the WebSocket migration is deferred), so this is
  /// consistent with how the rest of the app learns about the other side.
  Timer? _ticker;
  DateTime _lastPoll = DateTime.now();

  /// Guards the one-shot rating prompt so it can't reopen on every tick.
  bool _autoEndHandled = false;

  @override
  void initState() {
    super.initState();
    _reload();
    _ticker = Timer.periodic(const Duration(seconds: 1), (_) => _tick());
  }

  @override
  void dispose() {
    _ticker?.cancel();
    super.dispose();
  }

  void _tick() {
    if (!mounted) return;
    final s = _session;
    // Only repaint every second while there is a moving clock to repaint.
    if (s != null && s.effectiveStart != null && s.pausedAt == null && s.status == 'in_progress') {
      setState(() {});
    }
    // A live session is where a stale view is most costly — the whole point of items 8/9
    // is that each side learns what the other did. Poll faster while one is unresolved.
    final interval = (s != null && (s.status == 'in_progress' || s.status == 'confirmed'))
        ? const Duration(seconds: 10)
        : const Duration(seconds: 45);
    if (DateTime.now().difference(_lastPoll) >= interval) {
      _lastPoll = DateTime.now();
      unawaited(_reload());
    }
  }

  Future<void> _reload() async {
    try {
      final s = await _api.session(widget.sessionId);
      if (mounted) {
        setState(() { _session = s; _error = null; });
        _maybePromptRating(s);
        _maybeShowTimerTour(s);
      }
    } catch (e) {
      // Only surface a fetch failure when there is nothing on screen. A failed background
      // poll during a live session must not replace a working view with an error page.
      if (mounted && _session == null) setState(() => _error = e.toString());
    }
  }

  /// Item 9: when the session ends by itself, the party who stopped the timer is taken
  /// straight to the rating screen (which carries the report button); the other party is
  /// nudged by notification instead. Rating stays optional — this is a sheet the user can
  /// dismiss, never a gate.
  void _maybePromptRating(Session s) {
    if (_autoEndHandled || s.autoEndedAt == null) return;
    final view = SessionView(s, _myId);
    // `myStopped` is true for both parties after an auto-end, since the server fills in the
    // absent end time. The distinguishing fact is who stopped *first* — that timestamp is
    // strictly earlier than the auto-end instant the other side was given.
    final myEnd = view.iAmStudent ? s.studentTimerEnd : s.tutorTimerEnd;
    final iStopped = myEnd != null && s.pausedAt != null && !myEnd.isAfter(s.pausedAt!);
    if (!iStopped) return;
    _autoEndHandled = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _openReview(SessionView(s, _myId), autoEnded: true);
    });
  }

  /// Teaches the timer, at the moment it can actually be used.
  ///
  /// State-triggered rather than shown on first visit: a session is booked days before it is
  /// sat, so explaining the handshake on the booking screen teaches nothing. These fire when
  /// the button they describe is on screen and pressable.
  void _maybeShowTimerTour(dynamic session) {
    if (!mounted) return;
    final view = SessionView(session, _myId);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      if (CoachKeys.startTimer.currentContext != null) {
        unawaited(Coachmarks.showOnce(context, id: 'session_start', steps: [
          CoachStep(
            key: CoachKeys.startTimer,
            title: 'You both start it',
            body: 'Neither timer runs until you have both pressed start, so nobody is charged '
                'for time that did not happen. Press this when you are actually sitting down '
                'together.',
          ),
          CoachStep(
            key: CoachKeys.reportFlag,
            title: 'If something is wrong',
            body: 'Report from here at any time. The other person is never told, and it goes '
                'straight to our staff with the session details attached.',
          ),
        ]));
      } else if (view.timerStateFor(mine: true) == TimerState.running &&
          CoachKeys.stopTimer.currentContext != null) {
        unawaited(Coachmarks.showOnce(context, id: 'session_running', steps: [
          CoachStep(
            key: CoachKeys.stopTimer,
            title: 'Stopping pauses both',
            body: 'When either of you stops, both timers pause and the other person is asked to '
                'confirm. If they do not, the session closes on its own after 30 minutes and '
                'logs the time up to the stop.',
          ),
        ]));
      }
    });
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
          // Reachable at any point in the session, not only from the rating sheet — the
          // thing worth reporting often happens while the session is still running.
          if (s != null)
            IconButton(
              key: CoachKeys.reportFlag,
              tooltip: 'Report',
              icon: const Icon(Icons.flag_outlined),
              onPressed: () => _openReport(SessionView(s, _myId)),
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
    final running = s.effectiveStart != null && (s.status == 'in_progress' || s.status == 'confirmed');
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('Session timer', style: TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 2),
          Text('Neither timer runs until you both start, and both pause the moment either of you stops.',
              style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5)),
          if (running) ...[
            const SizedBox(height: 14),
            _elapsedClock(view),
          ],
          const SizedBox(height: 14),
          _timerRow('You', view.timerStateFor(mine: true), view.counterpartyName),
          const Divider(height: 22),
          // 'you', not their own name: this row is THEM, and they are waiting on the viewer.
          _timerRow(view.counterpartyName, view.timerStateFor(mine: false), 'you'),
        ]),
      ),
    );
  }

  /// The single elapsed figure both parties are looking at. Frozen at the first stop, so
  /// "your timer is paused" is something the user can see rather than only be told.
  Widget _elapsedClock(SessionView view) {
    final elapsed = view.s.elapsed(DateTime.now());
    final paused = view.paused;
    final h = elapsed.inHours;
    final text = h > 0
        ? '$h:${(elapsed.inMinutes % 60).toString().padLeft(2, '0')}:'
            '${(elapsed.inSeconds % 60).toString().padLeft(2, '0')}'
        : '${elapsed.inMinutes}:${(elapsed.inSeconds % 60).toString().padLeft(2, '0')}';
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(vertical: 12),
      decoration: BoxDecoration(
        color: (paused ? AppColors.warn : AppColors.teal).withValues(alpha: 0.10),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(children: [
        Text(text,
            style: TextStyle(
                fontSize: 30,
                fontWeight: FontWeight.w700,
                fontFeatures: const [FontFeature.tabularFigures()],
                color: paused ? AppColors.warn : AppColors.tealDark)),
        const SizedBox(height: 2),
        Text(paused ? 'Paused — waiting on confirmation' : 'Running',
            style: TextStyle(
                fontSize: 12, fontWeight: FontWeight.w600, color: paused ? AppColors.warn : AppColors.tealDark)),
      ]),
    );
  }

  /// [waitingOn] is who this row's person is waiting FOR — the viewer's row waits on the
  /// counterparty, and the counterparty's row waits on 'you'. Passing the row's own name
  /// here produced "Funchi Man · Ready · waiting for Funchi Man", which the ellipsis hid.
  Widget _timerRow(String who, TimerState state, String waitingOn) {
    final (icon, color, label) = switch (state) {
      TimerState.notStarted => (Icons.radio_button_unchecked_rounded, AppColors.inkSoft, 'Not started'),
      // Explicitly not "Running": before both sides start, no time is accruing for anyone.
      TimerState.awaitingOther =>
        (Icons.hourglass_top_rounded, AppColors.warn, 'Ready · waiting for $waitingOn'),
      TimerState.running => (Icons.play_circle_fill_rounded, AppColors.teal, 'Running'),
      TimerState.paused => (Icons.pause_circle_filled_rounded, AppColors.warn, 'Paused'),
      TimerState.stopped => (Icons.check_circle_rounded, AppColors.ok, 'Stopped'),
    };
    return Row(children: [
      Icon(icon, color: color, size: 22),
      const SizedBox(width: 12),
      Text(who, style: const TextStyle(fontWeight: FontWeight.w600)),
      const Spacer(),
      Flexible(
        child: Text(label,
            // Wraps rather than ellipsizing: a long counterparty name made the most
            // important status in the screen unreadable ("Ready · waiting fo…").
            maxLines: 2,
            softWrap: true,
            textAlign: TextAlign.end,
            style: TextStyle(color: color == AppColors.inkSoft ? AppColors.inkSoft : color, fontSize: 13)),
      ),
    ]);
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
            () => _run(() => _api.startTimer(id), 'Timer started'), key: CoachKeys.startTimer);
      case SessionAction.stopTimer:
        return _primary(Icons.stop_rounded, view.disputed ? 'Re-stop to adjust' : 'Stop my timer',
            () => _run(() => _api.stopTimer(id), 'Timer stopped'), key: CoachKeys.stopTimer);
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

  Widget _primary(IconData icon, String label, VoidCallback onTap, {Key? key}) =>
      FilledButton.icon(key: key, onPressed: _busy ? null : onTap, icon: Icon(icon), label: Text(label));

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

  Future<void> _openReview(SessionView view, {bool autoEnded = false}) async {
    final submitted = await ReviewSheet.show(
      context,
      sessionId: view.s.id,
      targetName: view.counterpartyName,
      targetId: view.counterpartyId,
      autoEnded: autoEnded,
    );
    if (submitted == true) await _reload();
  }

  Future<void> _openReport(SessionView view) async {
    await ReportSheet.show(
      context,
      targetId: view.counterpartyId,
      targetName: view.counterpartyName,
      sessionId: view.s.id,
    );
  }
}
