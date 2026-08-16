import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../auth/auth_service.dart';
import '../../auth/models.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import '../../theme/theme_controller.dart';
import 'edit_profile_screen.dart';
import 'plan_screen.dart';
import '../tutor/become_tutor_screen.dart';
import '../tutor/edit_teaching_screen.dart';
import '../tutor/subscription_screen.dart';
import '../tutor/testimonial_screen.dart';
import '../tutor/tutor_analytics_screen.dart';
import '../tutor/verification_screen.dart';

class ProfileScreen extends StatelessWidget {
  const ProfileScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthService>();
    final theme = context.watch<ThemeController>();
    final user = auth.user;
    if (user == null) return const SizedBox.shrink();

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(18),
            child: Row(children: [
              InitialsAvatar(
                user.name,
                radius: 28,
                avatarLoader: auth.fetchAvatarBytes,
                avatarKey: auth.avatarVersion,
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(user.name, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 2),
                  Text(user.email, style: TextStyle(color: AppColors.inkSoft)),
                  Text(user.phone, style: TextStyle(color: AppColors.inkSoft, fontSize: 13)),
                ]),
              ),
              IconButton(
                icon: const Icon(Icons.edit_outlined),
                tooltip: 'Edit profile',
                onPressed: () => Navigator.of(context).push(
                    MaterialPageRoute(builder: (_) => const EditProfileScreen())),
              ),
            ]),
          ),
        ),
        const SizedBox(height: 20),
        const SectionLabel('Your roles'),
        Card(
          child: Column(children: [
            _roleTile(context, auth, AppRole.student, 'Student', 'Find tutors and book sessions',
                Icons.menu_book_rounded, enabled: user.isStudent),
            const Divider(height: 1),
            _roleTile(context, auth, AppRole.tutor, 'Tutor', 'Teach and manage your sessions',
                Icons.workspace_premium_rounded, enabled: user.isTutor),
          ]),
        ),
        if (!user.isTutor) ...[
          const SizedBox(height: 12),
          OutlinedButton.icon(
            onPressed: () => Navigator.of(context).push(
                MaterialPageRoute(builder: (_) => const BecomeTutorScreen())),
            icon: const Icon(Icons.add_rounded),
            label: const Text('Become a tutor'),
          ),
        ],
        const SizedBox(height: 24),
        const SectionLabel('Plan'),
        Card(
          child: ListTile(
            leading: Icon(Icons.workspace_premium_rounded, color: AppColors.teal),
            title: const Text('Plans'),
            // Students never had a billing screen before item 14; this is their only route
            // to one, so it sits outside the tutor-only block below.
            subtitle: const Text('Attachments, limits & premium features'),
            trailing: const Icon(Icons.chevron_right_rounded),
            onTap: () => Navigator.of(context).push(
                MaterialPageRoute(builder: (_) => const PlanScreen())),
          ),
        ),
        if (user.isTutor) ...[
          const SizedBox(height: 24),
          const SectionLabel('Tutoring'),
          Card(
            child: Column(children: [
              ListTile(
                leading: Icon(Icons.menu_book_rounded, color: AppColors.teal),
                title: const Text('Courses & rates'),
                subtitle: const Text('What you teach, pricing & bio'),
                trailing: const Icon(Icons.chevron_right_rounded),
                onTap: () => Navigator.of(context).push(
                    MaterialPageRoute(builder: (_) => const EditTeachingScreen())),
              ),
              const Divider(height: 1),
              ListTile(
                leading: Icon(Icons.verified_rounded, color: AppColors.teal),
                title: const Text('Verification'),
                subtitle: const Text('Go live in search'),
                trailing: const Icon(Icons.chevron_right_rounded),
                onTap: () => Navigator.of(context).push(
                    MaterialPageRoute(builder: (_) => const VerificationScreen())),
              ),
              const Divider(height: 1),
              ListTile(
                leading: Icon(Icons.card_membership_rounded, color: AppColors.teal),
                title: const Text('Subscription'),
                subtitle: const Text('Plan, mobile money & billing'),
                trailing: const Icon(Icons.chevron_right_rounded),
                onTap: () => Navigator.of(context).push(
                    MaterialPageRoute(builder: (_) => const SubscriptionScreen())),
              ),
              const Divider(height: 1),
              ListTile(
                leading: Icon(Icons.insights_rounded, color: AppColors.teal),
                title: const Text('Analytics'),
                subtitle: const Text('Views, response time & ratings'),
                trailing: const Icon(Icons.chevron_right_rounded),
                onTap: () => Navigator.of(context).push(
                    MaterialPageRoute(builder: (_) => const TutorAnalyticsScreen())),
              ),
              const Divider(height: 1),
              ListTile(
                leading: Icon(Icons.format_quote_rounded, color: AppColors.teal),
                title: const Text('Testimonial'),
                subtitle: const Text('Feature a review on the Find tab'),
                trailing: const Icon(Icons.chevron_right_rounded),
                onTap: () => Navigator.of(context).push(
                    MaterialPageRoute(builder: (_) => const TestimonialScreen())),
              ),
            ]),
          ),
        ],
        const SizedBox(height: 24),
        const SectionLabel('Appearance'),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text('Theme', style: TextStyle(fontWeight: FontWeight.w600)),
                SegmentedButton<ThemeMode>(
                  style: SegmentedButton.styleFrom(
                    visualDensity: VisualDensity.compact,
                    textStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                  ),
                  segments: const [
                    ButtonSegment(value: ThemeMode.system, label: Text('System')),
                    ButtonSegment(value: ThemeMode.light, label: Text('Light')),
                    ButtonSegment(value: ThemeMode.dark, label: Text('Dark')),
                  ],
                  selected: {theme.mode},
                  onSelectionChanged: (s) => context.read<ThemeController>().setMode(s.first),
                  showSelectedIcon: false,
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 28),
        FilledButton.tonalIcon(
          style: FilledButton.styleFrom(
            backgroundColor: AppColors.dangerBg,
            foregroundColor: AppColors.danger,
          ),
          onPressed: () => context.read<AuthService>().logOut(),
          icon: const Icon(Icons.logout_rounded),
          label: const Text('Sign out'),
        ),
        const SizedBox(height: 10),
        OutlinedButton.icon(
          style: OutlinedButton.styleFrom(foregroundColor: AppColors.danger),
          onPressed: () => _confirmDeleteAccount(context),
          icon: const Icon(Icons.delete_forever_rounded),
          label: const Text('Delete account'),
        ),
      ],
    );
  }

  Future<void> _confirmDeleteAccount(BuildContext context) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Delete your account?'),
        content: const Text(
          'Your profile, name, and photo will be removed and you\'ll be signed out for good. '
          'Past bookings, reviews, and messages stay so the other party\'s history isn\'t affected. '
          'This can\'t be undone from within the app.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.of(dialogContext).pop(false), child: const Text('Cancel')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (confirmed != true || !context.mounted) return;

    try {
      await context.read<AuthService>().deleteAccount();
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  Widget _roleTile(BuildContext context, AuthService auth, AppRole role, String title,
      String subtitle, IconData icon,
      {required bool enabled}) {
    final active = auth.activeRole == role;
    return ListTile(
      leading: Icon(icon, color: enabled ? AppColors.teal : AppColors.line),
      title: Text(title, style: TextStyle(fontWeight: FontWeight.w600, color: enabled ? null : AppColors.inkSoft)),
      subtitle: Text(subtitle),
      trailing: !enabled
          ? Text('Not set up', style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5))
          : active
              ? const StatusPill('active')
              : TextButton(onPressed: () => auth.setActiveRole(role), child: const Text('Switch')),
      onTap: enabled && !active ? () => auth.setActiveRole(role) : null,
    );
  }
}
