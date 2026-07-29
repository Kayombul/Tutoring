import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../auth/auth_service.dart';
import '../../auth/models.dart';
import '../messages/messages_screen.dart';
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

class _AppShellState extends State<AppShell> {
  int _index = 0;

  /// Bumped after posting a budget request from the Find-tab FAB, to force
  /// SearchScreen (and its dashboard) to remount and refetch — it has no other way to
  /// know a request was created from outside its own widget subtree.
  int _findTabRefreshKey = 0;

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
          if (auth.canSwitchRole)
            Padding(
              padding: const EdgeInsets.only(right: 12),
              child: _RoleSwitch(
                role: auth.activeRole,
                onChanged: (r) {
                  auth.setActiveRole(r);
                  setState(() => _index = 0);
                },
              ),
            ),
        ],
      ),
      body: tab.body,
      floatingActionButton: showRequestFab
          ? FloatingActionButton(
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

