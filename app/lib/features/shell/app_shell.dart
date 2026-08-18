import 'dart:async';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../auth/auth_service.dart';
import '../../core/entitlements_controller.dart';
import '../../auth/models.dart';
import '../../core/peer_api.dart';
import '../../core/push_service.dart';
import '../messages/messages_screen.dart';
import '../notifications/notifications_screen.dart';
import '../onboarding/coach_keys.dart';
import '../onboarding/coachmark.dart';
import '../onboarding/onboarding_guide.dart';
import '../profile/profile_screen.dart';
import '../search/create_request_screen.dart';
import '../search/search_screen.dart';
import '../session/sessions_screen.dart';
import '../tutor/tutor_home_screen.dart';

/// Signed-in home. Bottom navigation with a Student/Tutor role switch in the app bar
/// for accounts that hold both roles. Feature tabs are placeholders in this foundation
/// build and are filled in the Student and Tutor passes.
class AppShell extends StatefulWidget {
  const AppShell({super.key});
  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> with WidgetsBindingObserver {
  int _index = 0;

  /// Bumped after posting a budget request from the Find-tab FAB, to force
  /// SearchScreen (and its dashboard) to remount and refetch — it has no other way to
  /// know a request was created from outside its own widget subtree.
  int _findTabRefreshKey = 0;

  late final PeerApi _api = context.read<PeerApi>();
  int _unreadCount = 0;
  Timer? _unreadPoll;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    // Entitlements are per-account, so clear before refreshing: AppShell remounts on every
    // sign-in, and serving the previous account's cached tier — even for the moment before
    // the fetch lands — would show one user another user's plan.
    final entitlements = context.read<EntitlementsController>();
    entitlements.clear();
    unawaited(entitlements.refresh());

    // First-run walkthrough. Deferred to after the first frame so it opens over a drawn shell
    // rather than a blank screen, and so the user can see what is being described.
    WidgetsBinding.instance.addPostFrameCallback((_) => _maybeShowGuide());
    _refreshUnreadCount();
    // No existing screen polls at this level — added specifically because push notifications
    // alone can't update an in-foreground badge, and push isn't live until Firebase is
    // configured anyway (see documentation/specs/2026-08-01-notifications-design.md).
    _unreadPoll = Timer.periodic(const Duration(seconds: 30), (_) => _refreshUnreadCount());

    // Tapping a real system push (background/terminated) routes through the same
    // notificationDestination() an in-app row tap uses.
    PushService.instance.onNotificationTap = (data) {
      final type = data['type'];
      if (type == null) return;
      final destination = notificationDestination(type, data);
      if (destination != null) {
        Navigator.of(context).push(MaterialPageRoute(builder: (_) => destination));
      }
      _refreshUnreadCount();
    };
  }

  @override
  void dispose() {
    _unreadPoll?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    PushService.instance.onNotificationTap = null;
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refreshUnreadCount();
  }

  /// The spotlight tour for the tab currently on screen, if any.
  ///
  /// Runs after the welcome guide rather than alongside it: two overlays at once is a mess,
  /// and the guide explains what the tabs ARE before a tour explains what a button does.
  /// Deferred a frame so the tab's own widgets are laid out and have real positions.
  void _maybeShowTabTour() {
    if (!mounted) return;
    final isTutor = context.read<AuthService>().activeRole == AppRole.tutor;
    if (_index != 0) return; // only the first tab has a tour today

    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      if (isTutor) {
        unawaited(Coachmarks.showOnce(context, id: 'tutor_home', steps: [
          CoachStep(
            key: CoachKeys.pendingRequests,
            title: 'Requests come here',
            body: 'Students who want to book you appear here first. They expire after 12 hours, '
                'so a quick reply is the difference between a session and a missed one.',
          ),
          CoachStep(
            key: CoachKeys.matchingRequests,
            title: 'Students looking for help',
            body: 'Open requests in the courses you teach. Express interest and the student '
                'sees you — a good way to get your first sessions before anyone has rated you.',
          ),
        ]));
      } else {
        unawaited(Coachmarks.showOnce(context, id: 'find', steps: [
          CoachStep(
            key: CoachKeys.courseField,
            title: 'Start with your course',
            body: 'Type the course you need help with — the code or the name. Tutors who teach '
                'it appear below, with their rates.',
          ),
          CoachStep(
            key: CoachKeys.filters,
            title: 'Narrow it down',
            body: 'Filter by price, where they meet, online or in person, and how experienced '
                'they are.',
          ),
          CoachStep(
            key: CoachKeys.postRequest,
            title: 'Nobody free? Ask instead',
            body: 'Post what you need and your budget, and tutors come to you. Most students '
                'never find this on their own — it is often the faster route.',
            shape: BorderRadius.all(Radius.circular(28)),
          ),
        ]));
      }
    });
  }

  /// Shows the one-time guide for whichever role is active, if this account has not seen that
  /// role's guide yet. Safe to call repeatedly — OnboardingGuide checks its own flag.
  void _maybeShowGuide() {
    if (!mounted) return;
    final auth = context.read<AuthService>();
    final user = auth.user;
    if (user == null) return;
    unawaited(
      OnboardingGuide.showIfFirstTime(context, userId: user.id, role: auth.activeRole)
          .then((_) => _maybeShowTabTour()),
    );
  }

  Future<void> _refreshUnreadCount() async {
    try {
      final count = await _api.unreadNotificationCount();
      if (mounted) setState(() => _unreadCount = count);
    } catch (_) {
      // Best-effort — a failed poll just leaves the last-known badge count showing.
    }
  }

  Future<void> _openNotifications() async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const NotificationsScreen()));
    _refreshUnreadCount();
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthService>();
    final isTutor = auth.activeRole == AppRole.tutor;

    final tabs = <_Tab>[
      isTutor
          ? const _Tab('Home', Icons.dashboard_rounded, TutorHomeScreen())
          : _Tab('Find', Icons.search_rounded, SearchScreen(key: ValueKey(_findTabRefreshKey))),
      const _Tab('Sessions', Icons.event_note_rounded, SessionsScreen()),
      const _Tab('Messages', Icons.chat_bubble_outline_rounded, MessagesScreen()),
      const _Tab('Profile', Icons.person_outline_rounded, ProfileScreen()),
    ];

    final tab = tabs[_index];
    final showRequestFab = !isTutor && _index == 0;

    return Scaffold(
      appBar: AppBar(
        title: Text(tab.label == 'Profile' ? 'Profile' : 'PeerTute'),
        actions: [
          _NotificationBell(count: _unreadCount, onPressed: _openNotifications),
          if (auth.canSwitchRole)
            Padding(
              padding: const EdgeInsets.only(right: 12),
              child: _RoleSwitch(
                role: auth.activeRole,
                onChanged: (r) {
                  auth.setActiveRole(r);
                  // Fire the guide for the role being switched INTO. Becoming a tutor happens
                  // long after signup, so waiting for the next cold start would mean a new
                  // tutor's first tutor screen is unexplained.
                  _maybeShowGuide();
                  setState(() => _index = 0);
                },
              ),
            ),
        ],
      ),
      body: tab.body,
      floatingActionButton: showRequestFab
          ? FloatingActionButton(
              key: CoachKeys.postRequest,
              tooltip: 'Post a budget request',
              onPressed: () async {
                final created = await Navigator.of(context)
                    .push<bool>(MaterialPageRoute(builder: (_) => const CreateRequestScreen()));
                if (created == true) setState(() => _findTabRefreshKey++);
              },
              child: const Icon(Icons.add_rounded),
            )
          : null,
      bottomNavigationBar: NavigationBar(
        selectedIndex: _index,
        onDestinationSelected: (i) => setState(() => _index = i),
        destinations: [
          for (final t in tabs)
            NavigationDestination(icon: Icon(t.icon), label: t.label),
        ],
      ),
    );
  }
}

class _Tab {
  const _Tab(this.label, this.icon, this.body);
  final String label;
  final IconData icon;
  final Widget body;
}

class _NotificationBell extends StatelessWidget {
  const _NotificationBell({required this.count, required this.onPressed});
  final int count;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    return Stack(
      clipBehavior: Clip.none,
      alignment: Alignment.center,
      children: [
        IconButton(
          icon: const Icon(Icons.notifications_none_rounded),
          tooltip: 'Notifications',
          onPressed: onPressed,
        ),
        if (count > 0)
          Positioned(
            top: 6,
            right: 6,
            child: IgnorePointer(
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                constraints: const BoxConstraints(minWidth: 16),
                decoration: BoxDecoration(
                  color: Theme.of(context).colorScheme.error,
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Text(
                  count > 99 ? '99+' : '$count',
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w700),
                ),
              ),
            ),
          ),
      ],
    );
  }
}

class _RoleSwitch extends StatelessWidget {
  const _RoleSwitch({required this.role, required this.onChanged});
  final AppRole role;
  final ValueChanged<AppRole> onChanged;

  @override
  Widget build(BuildContext context) {
    return SegmentedButton<AppRole>(
      style: SegmentedButton.styleFrom(
        visualDensity: VisualDensity.compact,
        textStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
      ),
      segments: const [
        ButtonSegment(value: AppRole.student, label: Text('Student')),
        ButtonSegment(value: AppRole.tutor, label: Text('Tutor')),
      ],
      selected: {role},
      onSelectionChanged: (s) => onChanged(s.first),
      showSelectedIcon: false,
    );
  }
}

