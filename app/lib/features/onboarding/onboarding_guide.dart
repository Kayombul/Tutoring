import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../../auth/models.dart';
import '../../theme/app_theme.dart';

/// One-time "how this app works" walkthrough, shown the first time an account reaches the
/// main shell.
///
/// Keyed per user id rather than per install: two people sharing a phone — which is normal on
/// a campus — should each get the guide once, and the second one should not silently miss it
/// because the first already dismissed it.
///
/// Stored locally rather than on the server. A reinstall showing it again is a much smaller
/// cost than a migration and an endpoint, and the guide is cheap to sit through.
class OnboardingGuide {
  static const _version = 'v1';

  /// Keyed per role as well as per user.
  ///
  /// Everyone signs up as a student, so a single per-user flag meant the student guide always
  /// won the race and the tutor guide could never fire for anyone — becoming a tutor happens
  /// later, by which time the flag was already set. Two flags, two first-times.
  static String _key(String userId, AppRole role) =>
      'onboarding_seen_${_version}_${role.name}_$userId';

  static Future<bool> hasSeen(String userId, AppRole role) async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getBool(_key(userId, role)) ?? false;
  }

  static Future<void> markSeen(String userId, AppRole role) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_key(userId, role), true);
  }

  /// Show once, then never again for this account. Safe to call on every shell mount.
  ///
  /// Marked as seen when it opens, not when it finishes: someone who dismisses it early has
  /// made their choice, and re-showing it on the next launch would read as a bug.
  static Future<void> showIfFirstTime(
    BuildContext context, {
    required String userId,
    required AppRole role,
  }) async {
    if (await hasSeen(userId, role)) return;
    if (!context.mounted) return;
    await markSeen(userId, role);
    if (!context.mounted) return;
    await showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (_) => _GuideDialog(role: role),
    );
  }
}

class _Page {
  const _Page(this.icon, this.title, this.body);
  final IconData icon;
  final String title;
  final String body;
}

/// Content is role-aware because the first tab genuinely differs: a student lands on Find, a
/// tutor lands on Home. Describing the wrong one is worse than no guide at all.
List<_Page> _pagesFor(AppRole role) {
  final isTutor = role == AppRole.tutor;
  return [
    _Page(
      Icons.school_rounded,
      'Welcome to PeerTute',
      isTutor
          ? 'Tutor students on your campus in the courses you know well. Here is a quick tour — '
              'it only shows once.'
          : 'Find students on your campus who already passed the course you are taking. Here is '
              'a quick tour — it only shows once.',
    ),
    _Page(
      isTutor ? Icons.dashboard_rounded : Icons.search_rounded,
      isTutor ? 'Home' : 'Find a tutor',
      isTutor
          ? 'Your dashboard: booking requests waiting on you, upcoming sessions, and how your '
              'profile is performing. Start here each day.'
          : 'Search by course to see tutors who teach it, with their rates and ratings. Tap a '
              'tutor to see their profile and book a session.',
    ),
    if (!isTutor)
      const _Page(
        Icons.campaign_rounded,
        'Or post a request',
        'No tutor free for your course? Post what you need and your budget, and tutors come to '
            'you. The button sits at the bottom-right of the Find tab.',
      ),
    const _Page(
      Icons.event_note_rounded,
      'Sessions and the timer',
      'When you meet, both of you start the timer — it only runs once you BOTH confirm, so '
          'nobody is charged for time that did not happen. Either side can stop it, and the '
          'other is asked to confirm before the session closes.',
    ),
    const _Page(
      Icons.chat_bubble_outline_rounded,
      'Messages',
      'Every booking gets its own chat. Share past papers, assignment sheets or a photo of the '
          'question so the session starts with the problem already understood.',
    ),
    _Page(
      Icons.person_outline_rounded,
      'Profile',
      isTutor
          ? 'Edit the courses you teach and your rates, and manage your plan. You can switch '
              'between Student and Tutor at the top of the screen at any time.'
          : 'Manage your account here — and when you are ready to earn, "Become a tutor" is on '
              'this tab too.',
    ),
    const _Page(
      Icons.shield_moon_rounded,
      'Stay safe',
      'Meet in public places on campus. If anything feels wrong, use the report button on the '
          'session — reports go straight to our staff and the other person is never told.',
    ),
  ];
}

class _GuideDialog extends StatefulWidget {
  const _GuideDialog({required this.role});
  final AppRole role;

  @override
  State<_GuideDialog> createState() => _GuideDialogState();
}

class _GuideDialogState extends State<_GuideDialog> {
  final _controller = PageController();
  int _index = 0;
  late final List<_Page> _pages = _pagesFor(widget.role);

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  bool get _isLast => _index == _pages.length - 1;

  void _next() {
    if (_isLast) {
      Navigator.of(context).pop();
      return;
    }
    _controller.nextPage(
      duration: const Duration(milliseconds: 220),
      curve: Curves.easeOut,
    );
  }

  @override
  Widget build(BuildContext context) {
    return Dialog(
      insetPadding: const EdgeInsets.symmetric(horizontal: 24, vertical: 40),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
      child: ConstrainedBox(
        // Bounded rather than sized to content: the body text length varies per page, and an
        // unbounded dialog would resize on every swipe.
        constraints: const BoxConstraints(maxWidth: 420, maxHeight: 460),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 20, 20, 12),
          child: Column(
            children: [
              Expanded(
                child: PageView.builder(
                  controller: _controller,
                  itemCount: _pages.length,
                  onPageChanged: (i) => setState(() => _index = i),
                  itemBuilder: (_, i) {
                    final p = _pages[i];
                    return Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Container(
                          width: 68,
                          height: 68,
                          decoration: BoxDecoration(
                            gradient: LinearGradient(
                              colors: [AppColors.teal, AppColors.tealDark],
                            ),
                            borderRadius: BorderRadius.circular(19),
                          ),
                          child: Icon(p.icon, color: Colors.white, size: 34),
                        ),
                        const SizedBox(height: 20),
                        Text(
                          p.title,
                          textAlign: TextAlign.center,
                          style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800),
                        ),
                        const SizedBox(height: 10),
                        Text(
                          p.body,
                          textAlign: TextAlign.center,
                          style: TextStyle(color: AppColors.inkSoft, height: 1.45),
                        ),
                      ],
                    );
                  },
                ),
              ),
              const SizedBox(height: 8),
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  for (var i = 0; i < _pages.length; i++)
                    AnimatedContainer(
                      duration: const Duration(milliseconds: 180),
                      margin: const EdgeInsets.symmetric(horizontal: 3),
                      width: i == _index ? 18 : 6,
                      height: 6,
                      decoration: BoxDecoration(
                        color: i == _index ? AppColors.teal : AppColors.inkSoft.withValues(alpha: 0.3),
                        borderRadius: BorderRadius.circular(3),
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 6),
              Row(
                children: [
                  // Always skippable. A guide someone cannot escape is worse than no guide,
                  // and it is the first thing they meet after signing up.
                  TextButton(
                    onPressed: () => Navigator.of(context).pop(),
                    child: Text(_isLast ? '' : 'Skip'),
                  ),
                  const Spacer(),
                  FilledButton(
                    onPressed: _next,
                    child: Text(_isLast ? 'Get started' : 'Next'),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
