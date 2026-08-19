import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../onboarding/coach_keys.dart';
import '../../core/peer_api.dart';
import '../../shared/carousel.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import '../search/group_session_detail_screen.dart';
import '../search/request_chat_screen.dart';
import '../session/session_detail_screen.dart';
import 'create_group_session_screen.dart';
import 'verification_screen.dart';

/// Tutor Home: incoming booking requests to accept/decline, and active sessions.
class TutorHomeScreen extends StatefulWidget {
  const TutorHomeScreen({super.key});
  @override
  State<TutorHomeScreen> createState() => _TutorHomeScreenState();
}

class _TutorHomeScreenState extends State<TutorHomeScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  late Future<Paged<Session>> _future = _api.sessions(role: 'tutor');
  late Future<Paged<GroupSessionSummary>> _groupSessionsFuture = _api.myGroupSessions(role: 'tutor');
  late Future<Paged<TutoringRequest>> _matchingRequestsFuture = _api.matchingRequests();
  late Future<MyTutorProfile> _profileFuture = _api.myTutorProfile();
  bool _busy = false;

  /// Mirrored out of the profile so the banner, the create-group-session gate and the
  /// matching-requests empty state can all read it without three nested FutureBuilders.
  /// Null while loading — every consumer treats that as "say nothing yet".
  String? _verificationState;

  @override
  void initState() {
    super.initState();
    _loadVerificationState();
  }

  Future<void> _loadVerificationState() async {
    try {
      final profile = await _profileFuture;
      if (mounted) setState(() => _verificationState = profile.verificationState);
    } catch (_) {
      // Advisory only. A profile fetch failure must not take down Tutor Home, which is
      // still useful for existing bookings even if we can't say anything about verification.
    }
  }

  void _reload() {
    setState(() {
      _future = _api.sessions(role: 'tutor');
      _groupSessionsFuture = _api.myGroupSessions(role: 'tutor');
      _matchingRequestsFuture = _api.matchingRequests();
      _profileFuture = _api.myTutorProfile();
    });
    _loadVerificationState();
  }

  Future<void> _openVerification() async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const VerificationScreen()));
    _reload();
  }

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

  Future<void> _createGroupSession() async {
    final MyTutorProfile profile;
    try {
      profile = await _profileFuture;
    } catch (e) {
      if (mounted) showError(context, e);
      return;
    }
    if (!mounted) return;
    // The API rejects this outright for an unapproved tutor. Stop here rather than let the
    // tutor fill in a whole form and lose it to a 403 on submit.
    final allowed = await ensureVerified(
      context,
      state: profile.verificationState,
      action: 'create a group session',
      onGetVerified: _openVerification,
    );
    if (!allowed || !mounted) return;
    final created = await Navigator.of(context).push<bool>(MaterialPageRoute(
      builder: (_) => CreateGroupSessionScreen(
        courses: profile.specializations,
        universityId: profile.university?.id ?? '',
      ),
    ));
    if (created == true) _reload();
  }

  Future<void> _expressInterest(TutoringRequest r) async {
    setState(() => _busy = true);
    try {
      final result = await _api.expressInterest(r.id);
      if (!mounted) return;
      await Navigator.of(context).push(MaterialPageRoute(
        builder: (_) => RequestChatScreen(interestId: result['interestId']!, tutorName: r.description),
      ));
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

        return RefreshIndicator(
          onRefresh: () async => _reload(),
          child: ListView(padding: const EdgeInsets.all(16), children: [
            if (_verificationState != null)
              VerificationNotice(state: _verificationState!, onGetVerified: _openVerification),
            if (all.isEmpty)
              const EmptyView(
                  icon: Icons.inbox_rounded,
                  title: 'No sessions yet',
                  message: 'When students request a session, it will appear here.')
            else ...[
              if (requests.isNotEmpty) ...[
                KeyedSubtree(key: CoachKeys.pendingRequests, child: SectionLabel('Requests (${requests.length})')),
                ...requests.map(_requestCard),
                const SizedBox(height: 12),
              ],
              SectionLabel(active.isEmpty ? 'Active' : 'Active (${active.length})'),
              if (active.isEmpty)
                Text('Nothing active right now.', style: TextStyle(color: AppColors.inkSoft))
              else
                CardCarousel(
                  itemCount: active.length,
                  itemBuilder: (_, i) => _ActiveSessionCarouselCard(
                    session: active[i],
                    avatarLoader: () => _api.fetchUserAvatarBytes(active[i].student.id),
                    onTap: () async {
                      await Navigator.of(context).push(
                        MaterialPageRoute(builder: (_) => SessionDetailScreen(sessionId: active[i].id)),
                      );
                      _reload();
                    },
                  ),
                ),
            ],
            const SizedBox(height: 20),
            Row(children: [
              const Expanded(child: SectionLabel('Group sessions')),
              TextButton.icon(
                onPressed: _createGroupSession,
                icon: const Icon(Icons.add_circle_outline_rounded, size: 18),
                label: const Text('Create'),
              ),
            ]),
            FutureBuilder<Paged<GroupSessionSummary>>(
              future: _groupSessionsFuture,
              builder: (context, snap) {
                if (snap.connectionState != ConnectionState.done) return const LoadingView();
                if (snap.hasError) {
                  return ErrorView(snap.error.toString(),
                      onRetry: () => setState(() { _groupSessionsFuture = _api.myGroupSessions(role: 'tutor'); }));
                }
                final items = snap.data!.items;
                if (items.isEmpty) {
                  return Text('No group sessions yet — create one above.', style: TextStyle(color: AppColors.inkSoft));
                }
                // Same carousel the student dashboard uses for "My requests": one visual
                // language for "a row of things that belong to you", on both sides of the app.
                return CardCarousel(
                  itemCount: items.length,
                  itemBuilder: (_, i) => _GroupSessionCarouselCard(
                    session: items[i],
                    onTap: () async {
                      await Navigator.of(context).push(MaterialPageRoute(
                        builder: (_) => GroupSessionDetailScreen(groupSessionId: items[i].id),
                      ));
                      _reload();
                    },
                  ),
                );
              },
            ),
            const SizedBox(height: 20),
            KeyedSubtree(key: CoachKeys.matchingRequests, child: const SectionLabel('Matching requests')),
            FutureBuilder<Paged<TutoringRequest>>(
              future: _matchingRequestsFuture,
              builder: (context, snap) {
                if (snap.connectionState != ConnectionState.done) return const LoadingView();
                if (snap.hasError) {
                  return ErrorView(snap.error.toString(),
                      onRetry: () => setState(() { _matchingRequestsFuture = _api.matchingRequests(); }));
                }
                final items = snap.data!.items;
                if (items.isEmpty) {
                  // The API returns an empty page (not an error) for an unapproved tutor, so
                  // "none right now" would be a lie — say which of the two it actually is.
                  final blocked = _verificationState != null && _verificationState != 'approved';
                  return Text(
                    blocked
                        ? 'Student requests won’t reach you until your account is verified.'
                        : 'No matching requests right now.',
                    style: TextStyle(color: AppColors.inkSoft),
                  );
                }
                return Column(children: [
                  for (final r in items)
                    Card(
                      margin: const EdgeInsets.only(bottom: 12),
                      child: InkWell(
                        borderRadius: BorderRadius.circular(16),
                        onTap: _busy ? null : () => _expressInterest(r),
                        child: Padding(
                          padding: const EdgeInsets.all(14),
                          child: Row(children: [
                            Expanded(
                              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                Text(r.course.label,
                                    style: const TextStyle(fontWeight: FontWeight.w700)),
                                const SizedBox(height: 2),
                                Text(r.description, maxLines: 1, overflow: TextOverflow.ellipsis,
                                    style: TextStyle(color: AppColors.inkSoft, fontSize: 13)),
                                const SizedBox(height: 4),
                                Text('K${r.budgetZmw.toStringAsFixed(0)}',
                                    style: TextStyle(fontWeight: FontWeight.w700, color: AppColors.tealDark, fontSize: 13)),
                              ]),
                            ),
                            const SizedBox(width: 10),
                            if (r.alreadyInterested)
                              const StatusPill('interested')
                            else
                              FilledButton(
                                onPressed: _busy ? null : () => _expressInterest(r),
                                style: FilledButton.styleFrom(minimumSize: const Size(0, 36)),
                                child: const Text('Express interest'),
                              ),
                          ]),
                        ),
                      ),
                    ),
                ]);
              },
            ),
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
              InitialsAvatar(
                s.student.name,
                radius: 20,
                avatarLoader: () => _api.fetchUserAvatarBytes(s.student.id),
                avatarKey: s.student.id,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(s.student.name, style: const TextStyle(fontWeight: FontWeight.w700)),
                  Text(s.course.label, maxLines: 1, overflow: TextOverflow.ellipsis,
                      style: TextStyle(color: AppColors.inkSoft, fontSize: 13)),
                ]),
              ),
            ]),
            if (s.meetupLocation != null || (s.locationNote?.isNotEmpty ?? false)) ...[
              const SizedBox(height: 8),
              Row(children: [
                Icon(Icons.place_outlined, size: 16, color: AppColors.inkSoft),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    [s.meetupLocation?.name, s.locationNote].where((e) => e != null && e.isNotEmpty).join(' · '),
                    style: TextStyle(color: AppColors.inkSoft, fontSize: 13),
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

}

/// Carousel card for a tutor's own group session — the tutor-side counterpart of the
/// student dashboard's "My requests" card, built on the same frame so the two dashboards
/// read as one product.
class _GroupSessionCarouselCard extends StatelessWidget {
  const _GroupSessionCarouselCard({required this.session, required this.onTap});
  final GroupSessionSummary session;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final full = session.seatsTaken >= session.maxSeats;
    return CarouselCardFrame(
      avatar: CircleAvatar(
        radius: 26,
        backgroundColor: AppColors.teal.withValues(alpha: 0.15),
        child: Icon(Icons.groups_rounded, color: AppColors.teal, size: 24),
      ),
      badgeIcon: full ? Icons.check_circle_rounded : Icons.event_available_rounded,
      title: Row(children: [
        Expanded(
          child: Text(session.course.shortLabel,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
        ),
        StatusPill(session.status),
      ]),
      subtitle: session.title,
      footer: Row(children: [
        CarouselStat(
          icon: Icons.people_alt_rounded,
          text: '${session.seatsTaken}/${session.maxSeats}',
          // A full session is good news for a tutor, so mark it rather than leaving it to
          // be read off two small numbers.
          color: full ? AppColors.tealDark : AppColors.inkSoft,
        ),
        const Spacer(),
        CarouselStat(
          icon: Icons.payments_rounded,
          text: 'K${session.pricePerStudent.toStringAsFixed(0)}',
          color: AppColors.tealDark,
        ),
      ]),
      onTap: onTap,
    );
  }
}

/// Carousel card for a session already under way — same frame as the group-session and
/// "My requests" cards, so the tutor dashboard reads as one surface rather than a stack of
/// differently-shaped lists.
class _ActiveSessionCarouselCard extends StatelessWidget {
  const _ActiveSessionCarouselCard({
    required this.session,
    required this.avatarLoader,
    required this.onTap,
  });
  final Session session;
  final Future<Uint8List?> Function() avatarLoader;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final running = session.status == 'in_progress';
    return CarouselCardFrame(
      avatar: InitialsAvatar(
        session.student.name,
        radius: 26,
        avatarLoader: avatarLoader,
        avatarKey: session.student.id,
      ),
      // A running session is the one thing on this dashboard that is happening *now*, so it
      // gets the icon that says so rather than the generic calendar tick.
      badgeIcon: running ? Icons.play_circle_fill_rounded : Icons.event_available_rounded,
      title: Row(children: [
        Expanded(
          child: Text(session.student.name,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
        ),
        StatusPill(session.status),
      ]),
      subtitle: session.course.shortLabel,
      footer: CarouselStat(
        icon: Icons.schedule_rounded,
        text: DateFormat.MMMd().add_jm().format(session.createdAt),
        color: AppColors.inkSoft,
      ),
      onTap: onTap,
    );
  }
}
