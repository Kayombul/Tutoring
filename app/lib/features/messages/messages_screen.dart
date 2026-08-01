import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../auth/auth_service.dart';
import '../../auth/models.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import '../search/group_session_detail_screen.dart';
import '../search/request_chat_screen.dart';
import 'session_chat_screen.dart';

/// Messages tab: a tabbed inbox (All / Direct / Groups / Requests) replacing the old
/// reuse of SessionsScreen(chatMode: true), which only ever showed one-on-one bookings,
/// one row per session rather than per person, and had no view onto group-session or
/// tutoring-request conversations at all.
class MessagesScreen extends StatefulWidget {
  const MessagesScreen({super.key});
  @override
  State<MessagesScreen> createState() => _MessagesScreenState();
}

/// One row in the Direct tab: every session with the same counterparty collapsed into
/// a single conversation entry, opening the most recent session's thread.
class _DirectConversation {
  _DirectConversation({required this.counterparty, required this.latest, required this.priorCount});
  final Ref counterparty;
  final Session latest;
  final int priorCount;
}

class _RequestConversation {
  _RequestConversation({
    required this.interestId,
    required this.counterpartyId,
    required this.counterpartyName,
    required this.courseLabel,
    required this.budgetZmw,
    required this.isOpen,
    required this.createdAt,
  });
  final String interestId;
  final String counterpartyId;
  final String counterpartyName;
  final String courseLabel;
  final double budgetZmw;
  final bool isOpen;
  final DateTime createdAt;
}

enum _ConvoKind { direct, group, request }

class _MessagesScreenState extends State<MessagesScreen> with SingleTickerProviderStateMixin {
  late final PeerApi _api = context.read<PeerApi>();
  late final TabController _tabs = TabController(length: 4, vsync: this);

  String get _role => context.read<AuthService>().activeRole == AppRole.tutor ? 'tutor' : 'student';
  String get _myId => context.read<AuthService>().user!.id;

  Future<List<_DirectConversation>>? _directFuture;
  Future<Paged<GroupSessionSummary>>? _groupsFuture;
  Future<List<_RequestConversation>>? _requestsFuture;

  @override
  void initState() {
    super.initState();
    _loadDirect();
    _loadGroups();
    _loadRequests();
  }

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  void _loadDirect() {
    setState(() {
      _directFuture = _api.sessions(role: _role).then((paged) {
        final byCounterparty = <String, List<Session>>{};
        for (final s in paged.items) {
          final counterparty = s.student.id == _myId ? s.tutor : s.student;
          byCounterparty.putIfAbsent(counterparty.id, () => []).add(s);
        }
        final rows = byCounterparty.values.map((sessions) {
          sessions.sort((a, b) => b.createdAt.compareTo(a.createdAt));
          final latest = sessions.first;
          final counterparty = latest.student.id == _myId ? latest.tutor : latest.student;
          return _DirectConversation(counterparty: counterparty, latest: latest, priorCount: sessions.length - 1);
        }).toList();
        rows.sort((a, b) => b.latest.createdAt.compareTo(a.latest.createdAt));
        return rows;
      });
    });
  }

  void _loadGroups() {
    setState(() {
      _groupsFuture = _api.myGroupSessions(role: _role);
    });
  }

  void _loadRequests() {
    setState(() {
      _requestsFuture = _role == 'tutor'
          ? _api.myRequestInterests().then((paged) => paged.items
              .map((r) => _RequestConversation(
                    interestId: r.interestId,
                    counterpartyId: r.student.id,
                    counterpartyName: r.student.name,
                    courseLabel: r.request.course.label,
                    budgetZmw: r.request.budgetZmw,
                    isOpen: r.request.isOpen,
                    createdAt: r.createdAt,
                  ))
              .toList()
            ..sort((a, b) => b.createdAt.compareTo(a.createdAt)))
          : _api.myTutoringRequests().then((paged) {
              final rows = <_RequestConversation>[];
              for (final r in paged.items) {
                for (final it in r.interestedTutors) {
                  rows.add(_RequestConversation(
                    interestId: it.interestId,
                    counterpartyId: it.tutor.id,
                    counterpartyName: it.tutor.name,
                    courseLabel: r.course.label,
                    budgetZmw: r.budgetZmw,
                    isOpen: r.isOpen,
                    createdAt: DateTime.parse(r.createdAt),
                  ));
                }
              }
              rows.sort((a, b) => b.createdAt.compareTo(a.createdAt));
              return rows;
            });
    });
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        TabBar(
          controller: _tabs,
          tabs: const [Tab(text: 'All'), Tab(text: 'Direct'), Tab(text: 'Groups'), Tab(text: 'Requests')],
        ),
        Expanded(
          child: TabBarView(
            controller: _tabs,
            children: [
              _allTab(),
              _directTab(),
              _groupsTab(),
              _requestsTab(),
            ],
          ),
        ),
      ],
    );
  }

  // --- Direct ---

  Widget _directTab() {
    return FutureBuilder<List<_DirectConversation>>(
      future: _directFuture,
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) return const LoadingView();
        if (snap.hasError) return ErrorView(snap.error.toString(), onRetry: _loadDirect);
        final items = snap.data ?? [];
        if (items.isEmpty) {
          return const EmptyView(
              icon: Icons.chat_bubble_outline_rounded,
              title: 'No conversations yet',
              message: 'Find a tutor and request a session — it will show up here.');
        }
        return RefreshIndicator(
          onRefresh: () async => _loadDirect(),
          child: ListView.separated(
            padding: const EdgeInsets.all(16),
            itemCount: items.length,
            itemBuilder: (_, i) => _directCard(items[i]),
            separatorBuilder: (_, _) => const SizedBox(height: 12),
          ),
        );
      },
    );
  }

  Widget _directCard(_DirectConversation c) {
    return Card(
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () async {
          await Navigator.of(context).push(MaterialPageRoute(
            builder: (_) => SessionChatScreen(sessionId: c.latest.id, title: c.counterparty.name),
          ));
          _loadDirect();
        },
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(children: [
            InitialsAvatar(
              c.counterparty.name,
              radius: 22,
              avatarLoader: () => _api.fetchUserAvatarBytes(c.counterparty.id),
              avatarKey: c.counterparty.id,
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Expanded(child: Text(c.counterparty.name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15))),
                  StatusPill(c.latest.status),
                ]),
                const SizedBox(height: 4),
                Text(c.latest.course.label, maxLines: 1, overflow: TextOverflow.ellipsis,
                    style: TextStyle(color: AppColors.inkSoft, fontSize: 13)),
                const SizedBox(height: 4),
                Text(
                    c.priorCount > 0
                        ? '${DateFormat.MMMd().add_jm().format(c.latest.createdAt)} · +${c.priorCount} earlier'
                        : DateFormat.MMMd().add_jm().format(c.latest.createdAt),
                    style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5)),
              ]),
            ),
            Icon(Icons.chevron_right_rounded, color: AppColors.inkSoft),
          ]),
        ),
      ),
    );
  }

  // --- Groups ---

  Widget _groupsTab() {
    return FutureBuilder<Paged<GroupSessionSummary>>(
      future: _groupsFuture,
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) return const LoadingView();
        if (snap.hasError) return ErrorView(snap.error.toString(), onRetry: _loadGroups);
        final items = snap.data?.items ?? [];
        if (items.isEmpty) {
          return const EmptyView(
              icon: Icons.groups_rounded,
              title: 'No group conversations yet',
              message: 'Join or create a group session to start one.');
        }
        return RefreshIndicator(
          onRefresh: () async => _loadGroups(),
          child: ListView.separated(
            padding: const EdgeInsets.all(16),
            itemCount: items.length,
            itemBuilder: (_, i) => _groupCard(items[i]),
            separatorBuilder: (_, _) => const SizedBox(height: 12),
          ),
        );
      },
    );
  }

  Widget _groupCard(GroupSessionSummary s) {
    return Card(
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () async {
          await Navigator.of(context).push(MaterialPageRoute(builder: (_) => GroupSessionDetailScreen(groupSessionId: s.id)));
          _loadGroups();
        },
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(child: Text(s.title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15))),
              StatusPill(s.status),
            ]),
            const SizedBox(height: 4),
            Text('${s.tutor.name} · ${s.course.code}', style: TextStyle(color: AppColors.inkSoft, fontSize: 13)),
            const SizedBox(height: 4),
            Text(DateFormat.MMMd().add_jm().format(s.scheduledStartAt), style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5)),
          ]),
        ),
      ),
    );
  }

  // --- Requests ---

  Widget _requestsTab() {
    return FutureBuilder<List<_RequestConversation>>(
      future: _requestsFuture,
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) return const LoadingView();
        if (snap.hasError) return ErrorView(snap.error.toString(), onRetry: _loadRequests);
        final items = snap.data ?? [];
        if (items.isEmpty) {
          return const EmptyView(
              icon: Icons.request_page_rounded,
              title: 'No request conversations yet',
              message: 'Post or express interest in a budget request to start one.');
        }
        return RefreshIndicator(
          onRefresh: () async => _loadRequests(),
          child: ListView.separated(
            padding: const EdgeInsets.all(16),
            itemCount: items.length,
            itemBuilder: (_, i) => _requestCard(items[i]),
            separatorBuilder: (_, _) => const SizedBox(height: 12),
          ),
        );
      },
    );
  }

  Widget _requestCard(_RequestConversation r) {
    return Card(
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () async {
          await Navigator.of(context).push(MaterialPageRoute(
            builder: (_) => RequestChatScreen(interestId: r.interestId, tutorName: r.counterpartyName),
          ));
          _loadRequests();
        },
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(children: [
            InitialsAvatar(
              r.counterpartyName,
              radius: 22,
              avatarLoader: () => _api.fetchUserAvatarBytes(r.counterpartyId),
              avatarKey: r.counterpartyId,
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Expanded(child: Text(r.counterpartyName, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15))),
                  StatusPill(r.isOpen ? 'open' : 'closed'),
                ]),
                const SizedBox(height: 4),
                Text('${r.courseLabel} · K${r.budgetZmw.toStringAsFixed(0)}', style: TextStyle(color: AppColors.inkSoft, fontSize: 13)),
                const SizedBox(height: 4),
                Text(DateFormat.MMMd().add_jm().format(r.createdAt), style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5)),
              ]),
            ),
            Icon(Icons.chevron_right_rounded, color: AppColors.inkSoft),
          ]),
        ),
      ),
    );
  }

  // --- All (merge) ---

  Widget _allTab() {
    return FutureBuilder<List<Object>>(
      future: Future.wait<Object>([
        _directFuture ?? Future.value(<_DirectConversation>[]),
        _groupsFuture ?? Future.value(Paged<GroupSessionSummary>(items: [], page: 1, pageSize: 0, total: 0)),
        _requestsFuture ?? Future.value(<_RequestConversation>[]),
      ]),
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) return const LoadingView();
        if (snap.hasError) {
          return ErrorView(snap.error.toString(), onRetry: () {
            _loadDirect();
            _loadGroups();
            _loadRequests();
          });
        }
        final direct = snap.data![0] as List<_DirectConversation>;
        final groups = (snap.data![1] as Paged<GroupSessionSummary>).items;
        final requests = snap.data![2] as List<_RequestConversation>;

        final rows = <(_ConvoKind, DateTime, Widget)>[
          for (final c in direct) (_ConvoKind.direct, c.latest.createdAt, _directCard(c)),
          for (final g in groups) (_ConvoKind.group, g.scheduledStartAt, _groupCard(g)),
          for (final r in requests) (_ConvoKind.request, r.createdAt, _requestCard(r)),
        ]..sort((a, b) => b.$2.compareTo(a.$2));

        if (rows.isEmpty) {
          return const EmptyView(
              icon: Icons.forum_outlined,
              title: 'No conversations yet',
              message: 'Session, group, and request chats will all show up here.');
        }

        return RefreshIndicator(
          onRefresh: () async {
            _loadDirect();
            _loadGroups();
            _loadRequests();
          },
          child: ListView.separated(
            padding: const EdgeInsets.all(16),
            itemCount: rows.length,
            itemBuilder: (_, i) => Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.only(top: 14, right: 4),
                  child: Icon(
                    switch (rows[i].$1) {
                      _ConvoKind.direct => Icons.person_rounded,
                      _ConvoKind.group => Icons.groups_rounded,
                      _ConvoKind.request => Icons.request_page_rounded,
                    },
                    size: 16,
                    color: AppColors.inkSoft,
                  ),
                ),
                Expanded(child: rows[i].$3),
              ],
            ),
            separatorBuilder: (_, _) => const SizedBox(height: 12),
          ),
        );
      },
    );
  }
}
