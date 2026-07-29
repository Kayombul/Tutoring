# Messages tab redesign — Implementation Plan

**Status: DONE.** All 6 tasks built and verified (backend e2e: 15/15 new + 131/131 full
suite pass; `flutter analyze`: clean; manual pixel-verification on the Android emulator
for both student and tutor roles, all four tabs, emoji picker insertion, dark mode).
One deviation from plan worth flagging: while fixing the reported chat-loading bug in
`messages_screen.dart`, the exact same root-cause bug (`setState(() => x = someFuture)` —
an assignment expression whose value is a `Future`, which Flutter's `setState` rejects at
runtime) was found in **6 more pre-existing locations** across the app
(`search_screen.dart` ×2, `tutor_detail_screen.dart`, `sessions_screen.dart`,
`tutor_home_screen.dart` ×2, `verification_screen.dart`, `group_session_detail_screen.dart`)
and fixed alongside this work, since they're the same mechanical one-line fix. Not part
of the original plan scope but too cheap and too clearly the same landmine to leave in.

**Goal:** Replace the Messages tab's reused `SessionsScreen(chatMode: true)` with a
tabbed inbox (All / Direct / Groups / Requests) that surfaces all three chat types,
groups repeat one-on-one conversations by counterparty, and adds a lightweight emoji
picker to all three chat composers. Per
`documentation/specs/2026-07-28-messages-tab-redesign-design.md`.

**Tech Stack:** NestJS 11 + PostgreSQL 16 + Prisma 7 (queries-only) for `api/`; Flutter
(provider + http) for `app/`. One new backend endpoint (tutor's own request-interest
list); everything else is Flutter-only, reusing existing endpoints.

## Global Constraints

- Flutter SDK: `D:\flutter\bin` on PATH (this machine). Verify Flutter changes with
  `flutter analyze` plus manual pixel-verification in both light and dark mode — no
  HTTP-mocking test harness exists for `ApiClient`/`PeerApi`.
- Backend e2e tests run as real HTTP against a running server
  (`api/test/*.e2e-spec.ts`); Postgres must be up and the server rebuilt+restarted
  before running them.
- No new pub dependency for the emoji picker — a small curated grid widget only.
- `SessionsScreen`'s `chatMode` flag stays in the codebase (still technically load-bearing
  as a constructor param) but after this plan nothing calls it with `true` anymore —
  don't add a new `chatMode: true` call site.

---

### Task 1: Backend — tutor's own request-interest list

**Files:**
- Modify: `api/src/tutoring-requests/tutoring-requests.service.ts`
- Modify: `api/src/tutoring-requests/tutoring-requests.controller.ts`
- Test: `api/test/tutoring-requests.e2e-spec.ts`

**Interfaces:**
- Consumes: `PrismaService` (`this.prisma.request_interest.findMany`), `toBigId` from
  `api/src/common/ids.ts`, the existing `ListMyTutoringRequestsDto` (page/pageSize).
- Produces: `GET /api/tutoring-requests/my-interests` → `{ items: [{ interestId,
  request: { id, course: {id, code, title}, budgetZmw, isOpen }, student: {id, name},
  createdAt }], page, pageSize, total }`. Task 3 (Flutter data layer) parses this shape.

- [ ] **Step 1: Write the failing e2e test**

Open `api/test/tutoring-requests.e2e-spec.ts`. Add a new `describe` block (or extend the
existing one if it already has a tutor+student pair set up — check first) that:

1. Signs up a student and a tutor, walks the academic hierarchy, registers the tutor for
   the resolved course, approves verification directly via `db.query` (same pattern
   every other e2e spec in this project uses).
2. Creates a request as the student.
3. Has the tutor call `POST /api/tutoring-requests/:id/interest` to express interest,
   capturing `interestId`.
4. Closes the request as the student (`PATCH /api/tutoring-requests/:id/close`).
5. Calls `GET /api/tutoring-requests/my-interests` as the tutor and asserts:
   - the response includes the interest with matching `interestId`
   - `request.isOpen` is `false` (proving this endpoint works for closed requests, which
     `matching` deliberately excludes — this is the actual gap being fixed)
   - `student.name` matches
6. Signs up a second tutor (no interest expressed) and asserts their
   `my-interests` call returns an empty `items` array — confirms this is scoped to the
   calling tutor, not global.

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/tutoring-requests.e2e-spec.ts
```
Expected: FAIL — 404, since the route doesn't exist yet.

- [ ] **Step 3: Implement the service method**

In `tutoring-requests.service.ts`, add after `matching()`:

```ts
  /** This tutor's own request-interest threads, any request state (open or closed) —
   *  unlike matching(), which only surfaces open requests and never exposes interestId
   *  even for the tutor's own interest (to avoid leaking other tutors' identities on the
   *  same request). This endpoint is scoped to the caller's own interests only, so that
   *  privacy boundary doesn't apply here. */
  async myInterests(tutorId: string, dto: ListMyTutoringRequestsDto) {
    const tid = toBigId(tutorId);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.request_interest.count({ where: { tutor_id: tid } }),
      this.prisma.request_interest.findMany({
        where: { tutor_id: tid },
        include: {
          tutoring_request: {
            include: { course: true, app_user: { select: { id: true, name: true } } },
          },
        },
        orderBy: { created_at: 'desc' },
        skip: (dto.page - 1) * dto.pageSize,
        take: dto.pageSize,
      }),
    ]);
    return {
      items: rows.map((ri) => ({
        interestId: ri.id.toString(),
        request: {
          id: ri.tutoring_request.id.toString(),
          course: {
            id: ri.tutoring_request.course.id.toString(),
            code: ri.tutoring_request.course.code,
            title: ri.tutoring_request.course.title,
          },
          budgetZmw: Number(ri.tutoring_request.budget_zmw),
          isOpen: ri.tutoring_request.closed_at === null,
        },
        student: {
          id: ri.tutoring_request.app_user.id.toString(),
          name: ri.tutoring_request.app_user.name,
        },
        createdAt: ri.created_at.toISOString(),
      })),
      page: dto.page,
      pageSize: dto.pageSize,
      total,
    };
  }
```

Note: `tutoring_request.app_user` here is the **student** relation (the FK on
`tutoring_request` is `student_id` → `app_user`) — confirm the exact Prisma relation
field name via `grep -n "model tutoring_request" -A 20 api/prisma/schema.prisma` before
writing the `include`; adjust the field name in the include/select above if introspection
named it something other than `app_user` (a single request only has one `app_user`
relation — the student — unlike `request_interest.app_user`, which is the tutor).

- [ ] **Step 4: Wire the controller route**

In `tutoring-requests.controller.ts`, add (placed before `matching` or after — either is
fine, just don't nest it under `interests/`):

```ts
  @Get('my-interests')
  myInterests(@CurrentUser() user: AuthUser, @Query() dto: ListMyTutoringRequestsDto) {
    return this.requests.myInterests(user.userId, dto);
  }
```

- [ ] **Step 5: Rebuild and restart the API server**

```bash
cd api && npm run build
```
Stop any running `node dist/main.js`, start it again.

- [ ] **Step 6: Run the test to verify it passes**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/tutoring-requests.e2e-spec.ts
```
Expected: PASS.

- [ ] **Step 7: Full e2e regression check**

```bash
cd api && npm run test:e2e
```
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add api/src/tutoring-requests/tutoring-requests.service.ts api/src/tutoring-requests/tutoring-requests.controller.ts api/test/tutoring-requests.e2e-spec.ts
git commit -m "feat(api): add tutor's own request-interest list endpoint"
```

---

### Task 2: Flutter — data layer for the new endpoint

**Files:**
- Modify: `app/lib/core/models.dart`
- Modify: `app/lib/core/peer_api.dart`

**Interfaces:**
- Produces: `MyRequestInterest` model + `PeerApi.myRequestInterests({int page})`. Task 5
  (Requests tab) consumes this.

- [ ] **Step 1: Add the model**

In `app/lib/core/models.dart`, add near `TutoringRequest`/`InterestedTutor`:

```dart
class MyRequestInterestRequest {
  MyRequestInterestRequest({required this.id, required this.course, required this.budgetZmw, required this.isOpen});
  final String id;
  final Course course;
  final double budgetZmw;
  final bool isOpen;

  factory MyRequestInterestRequest.fromJson(Map<String, dynamic> j) => MyRequestInterestRequest(
        id: j['id'] as String,
        course: Course.fromJson(j['course'] as Map<String, dynamic>),
        budgetZmw: (j['budgetZmw'] as num).toDouble(),
        isOpen: j['isOpen'] as bool,
      );
}

class MyRequestInterest {
  MyRequestInterest({required this.interestId, required this.request, required this.student, required this.createdAt});
  final String interestId;
  final MyRequestInterestRequest request;
  final Ref student;
  final DateTime createdAt;

  factory MyRequestInterest.fromJson(Map<String, dynamic> j) => MyRequestInterest(
        interestId: j['interestId'] as String,
        request: MyRequestInterestRequest.fromJson(j['request'] as Map<String, dynamic>),
        student: Ref.fromJson(j['student'] as Map<String, dynamic>),
        createdAt: DateTime.parse(j['createdAt'] as String),
      );
}
```

- [ ] **Step 2: Add the API method**

In `app/lib/core/peer_api.dart`, add after `matchingRequests`:

```dart
  Future<Paged<MyRequestInterest>> myRequestInterests({int page = 1, int pageSize = 20}) async {
    final r = await _api.get('/tutoring-requests/my-interests?page=$page&pageSize=$pageSize');
    return Paged.fromJson(r as Map<String, dynamic>, MyRequestInterest.fromJson);
  }
```

- [ ] **Step 3: Verify with static analysis**

```bash
cd app && flutter analyze
```
Expected: no new errors.

- [ ] **Step 4: Commit**

```bash
git add app/lib/core/models.dart app/lib/core/peer_api.dart
git commit -m "feat(app): add data layer for tutor's own request-interest list"
```

---

### Task 3: Flutter — shared emoji picker widget

**Files:**
- Modify: `app/lib/shared/widgets.dart`

**Interfaces:**
- Produces: `EmojiPickerButton` (a `StatelessWidget` or small stateless helper function)
  taking a `TextEditingController`. Task 6 wires it into all three composers.

- [ ] **Step 1: Add the widget**

In `app/lib/shared/widgets.dart`, add:

```dart
const _kCommonEmoji = [
  '😀', '😂', '🥲', '😊', '😍', '🤔', '😅', '😢', '😭', '😡',
  '👍', '👎', '🙏', '👏', '💪', '🤝', '✌️', '🤞', '👋', '🙌',
  '❤️', '🔥', '🎉', '✅', '❌', '⭐', '💡', '📌', '⏰', '📚',
  '😴', '🤯', '😎', '🥳', '😬', '🙄', '😇', '🤗', '😱', '🫡',
];

/// A small in-place emoji picker: tapping the icon opens a popup grid; picking an emoji
/// inserts it into [controller] at the current cursor position (not just appended) and
/// keeps focus in the field. No third-party package — a curated common-emoji set only.
class EmojiPickerButton extends StatelessWidget {
  const EmojiPickerButton({super.key, required this.controller});
  final TextEditingController controller;

  void _insert(String emoji) {
    final sel = controller.selection;
    final text = controller.text;
    final start = sel.start < 0 ? text.length : sel.start;
    final end = sel.end < 0 ? text.length : sel.end;
    final newText = text.replaceRange(start, end, emoji);
    controller.text = newText;
    final cursor = start + emoji.length;
    controller.selection = TextSelection.collapsed(offset: cursor);
  }

  @override
  Widget build(BuildContext context) {
    return IconButton(
      icon: const Icon(Icons.emoji_emotions_outlined),
      onPressed: () {
        showModalBottomSheet<void>(
          context: context,
          builder: (sheetContext) => SafeArea(
            child: GridView.count(
              crossAxisCount: 8,
              shrinkWrap: true,
              padding: const EdgeInsets.all(12),
              children: [
                for (final e in _kCommonEmoji)
                  InkWell(
                    onTap: () {
                      _insert(e);
                      Navigator.of(sheetContext).pop();
                    },
                    child: Center(child: Text(e, style: const TextStyle(fontSize: 22))),
                  ),
              ],
            ),
          ),
        );
      },
    );
  }
}
```

- [ ] **Step 2: Verify with static analysis**

```bash
cd app && flutter analyze
```
Expected: no new errors.

- [ ] **Step 3: Commit**

```bash
git add app/lib/shared/widgets.dart
git commit -m "feat(app): add shared emoji picker button widget"
```

---

### Task 4: Flutter — the tabbed MessagesScreen (Direct + Groups tabs)

**Files:**
- Create: `app/lib/features/messages/messages_screen.dart`
- Modify: `app/lib/features/shell/app_shell.dart`

**Interfaces:**
- Consumes: `PeerApi.sessions`, `PeerApi.myGroupSessions` (both existing),
  `AuthService.user`/`activeRole` (existing), `SessionChatScreen`,
  `GroupSessionDetailScreen` (existing, unchanged).
- Produces: `MessagesScreen` widget, wired into `app_shell.dart` in place of
  `SessionsScreen(chatMode: true)`. Task 5 adds the Requests/All tabs into the same file.

- [ ] **Step 1: Scaffold the tabbed screen with Direct and Groups only**

Create `app/lib/features/messages/messages_screen.dart`:

```dart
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
import 'session_chat_screen.dart';

/// One row in the Direct tab: every session with the same counterparty collapsed into
/// a single conversation entry, opening the most recent session's thread.
class _DirectConversation {
  _DirectConversation({required this.counterparty, required this.latest, required this.priorCount});
  final Ref counterparty;
  final Session latest;
  final int priorCount;
}

class MessagesScreen extends StatefulWidget {
  const MessagesScreen({super.key});
  @override
  State<MessagesScreen> createState() => _MessagesScreenState();
}

class _MessagesScreenState extends State<MessagesScreen> with SingleTickerProviderStateMixin {
  late final PeerApi _api = context.read<PeerApi>();
  late final TabController _tabs = TabController(length: 4, vsync: this);

  String get _role => context.read<AuthService>().activeRole == AppRole.tutor ? 'tutor' : 'student';
  String get _myId => context.read<AuthService>().user!.id;

  Future<List<_DirectConversation>>? _directFuture;
  Future<Paged<GroupSessionSummary>>? _groupsFuture;

  @override
  void initState() {
    super.initState();
    _loadDirect();
    _loadGroups();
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
        final rows = byCounterparty.entries.map((e) {
          final sessions = e.value..sort((a, b) => b.createdAt.compareTo(a.createdAt));
          final counterparty = sessions.first.student.id == _myId ? sessions.first.tutor : sessions.first.student;
          return _DirectConversation(counterparty: counterparty, latest: sessions.first, priorCount: sessions.length - 1);
        }).toList();
        rows.sort((a, b) => b.latest.createdAt.compareTo(a.latest.createdAt));
        return rows;
      });
    });
  }

  void _loadGroups() {
    setState(() => _groupsFuture = _api.myGroupSessions(role: _role));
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
              const Center(child: Text('All — coming in the next step')),
              _directTab(),
              _groupsTab(),
              const Center(child: Text('Requests — coming in the next step')),
            ],
          ),
        ),
      ],
    );
  }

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
            InitialsAvatar(c.counterparty.name, radius: 22),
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
                        ? '${DateFormat.MMMd().add_jm().format(c.latest.createdAt)} · +$priorCount earlier'
                            .replaceFirst('priorCount', '${c.priorCount}')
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

  Widget _groupsTab() {
    return FutureBuilder<Paged<GroupSessionSummary>>(
      future: _groupsFuture,
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) return const LoadingView();
        if (snap.hasError) return ErrorView(snap.error.toString(), onRetry: _loadGroups);
        final items = snap.data?.items ?? [];
        if (items.isEmpty) {
          return const EmptyView(
              icon: Icons.groups_rounded, title: 'No group conversations yet', message: 'Join or create a group session to start one.');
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
}
```

(The `Requests` and `All` tab bodies are placeholders here — Task 5 replaces them.
`priorCount` string interpolation above uses `.replaceFirst` as a placeholder trick to
keep this step's diff mechanical; Task 5's version below writes it as a normal
interpolated string — either works, just don't leave the `replaceFirst` version as final.)

- [ ] **Step 2: Wire it into the shell**

In `app_shell.dart`, replace the Messages tab's widget and drop the now-unused import if
`SessionsScreen` isn't referenced elsewhere in that file (it likely still is, for the
Sessions tab):

```dart
      const _Tab('Messages', Icons.chat_bubble_outline_rounded, MessagesScreen()),
```

Add the import:
```dart
import '../messages/messages_screen.dart';
```

- [ ] **Step 3: Verify with static analysis**

```bash
cd app && flutter analyze
```
Expected: no new errors (ignore the placeholder tabs' plainness — Task 5 fills them in).

- [ ] **Step 4: Commit**

```bash
git add app/lib/features/messages/messages_screen.dart app/lib/features/shell/app_shell.dart
git commit -m "feat(app): add tabbed Messages screen with Direct and Groups tabs"
```

---

### Task 5: Flutter — Requests and All tabs

**Files:**
- Modify: `app/lib/features/messages/messages_screen.dart`

**Interfaces:**
- Consumes: `PeerApi.myTutoringRequests()`, `PeerApi.myRequestInterests()` (Task 2),
  `RequestChatScreen` (existing, unchanged).

- [ ] **Step 1: Add Requests-tab state and loading, branching on active role**

Add fields and a loader:

```dart
  Future<List<_RequestConversation>>? _requestsFuture;
```

Add a small row type near `_DirectConversation`:

```dart
class _RequestConversation {
  _RequestConversation({required this.interestId, required this.counterpartyName, required this.courseLabel, required this.budgetZmw, required this.isOpen, required this.createdAt});
  final String interestId;
  final String counterpartyName;
  final String courseLabel;
  final double budgetZmw;
  final bool isOpen;
  final DateTime createdAt;
}
```

Loader — student flattens `interestedTutors` per request; tutor reads the new endpoint:

```dart
  void _loadRequests() {
    setState(() {
      _requestsFuture = _role == 'tutor'
          ? _api.myRequestInterests().then((paged) => paged.items
              .map((r) => _RequestConversation(
                    interestId: r.interestId,
                    counterpartyName: r.student.name,
                    courseLabel: r.request.course.label,
                    budgetZmw: r.request.budgetZmw,
                    isOpen: r.request.isOpen,
                    createdAt: r.createdAt,
                  ))
              .toList())
          : _api.myTutoringRequests().then((paged) {
              final rows = <_RequestConversation>[];
              for (final r in paged.items) {
                for (final it in r.interestedTutors) {
                  rows.add(_RequestConversation(
                    interestId: it.interestId,
                    counterpartyName: it.tutor.name,
                    courseLabel: r.course.label,
                    budgetZmw: r.budgetZmw,
                    isOpen: r.isOpen,
                    createdAt: DateTime.parse(r.createdAt),
                  ));
                }
              }
              return rows;
            });
      _requestsFuture!.then((rows) => rows.sort((a, b) => b.createdAt.compareTo(a.createdAt)));
    });
  }
```

Call `_loadRequests()` in `initState()` alongside `_loadDirect()`/`_loadGroups()`.

- [ ] **Step 2: Build the Requests tab body**

```dart
  Widget _requestsTab() {
    return FutureBuilder<List<_RequestConversation>>(
      future: _requestsFuture,
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) return const LoadingView();
        if (snap.hasError) return ErrorView(snap.error.toString(), onRetry: _loadRequests);
        final items = snap.data ?? [];
        if (items.isEmpty) {
          return const EmptyView(
              icon: Icons.request_page_rounded, title: 'No request conversations yet', message: 'Post or express interest in a budget request to start one.');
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
            InitialsAvatar(r.counterpartyName, radius: 22),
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
```

Add the import: `import '../search/request_chat_screen.dart';`

- [ ] **Step 3: Build the All tab as a merge**

A small tagged union for the merged list:

```dart
enum _ConvoKind { direct, group, request }

class _AnyConvo {
  _AnyConvo({required this.kind, required this.timestamp, required this.builder});
  final _ConvoKind kind;
  final DateTime timestamp;
  final WidgetBuilder builder;
}
```

Build it inside `build()` (or a small helper) once all three futures are available —
simplest approach is a `FutureBuilder` over `Future.wait([_directFuture!, ...])`-style
combination, or just three nested `FutureBuilder`s and merge their snapshots when all
three are done. Implementer's call on exact plumbing; the requirement is: each of the
three lists' rows, tagged with a small leading icon (`Icons.person_rounded` for direct,
`Icons.groups_rounded` for group, `Icons.request_page_rounded` for request), merged and
sorted by `timestamp` descending, each row's `onTap` reusing the same navigation as its
home tab (`SessionChatScreen` / `GroupSessionDetailScreen` / `RequestChatScreen`).

- [ ] **Step 4: Replace the two placeholder tabs in `TabBarView`**

```dart
            children: [
              _allTab(),
              _directTab(),
              _groupsTab(),
              _requestsTab(),
            ],
```

- [ ] **Step 5: Verify with static analysis**

```bash
cd app && flutter analyze
```
Expected: no new errors.

- [ ] **Step 6: Manual pixel-verification**

Run the app (emulator or web), sign in as a student with at least one one-on-one
session, one group session, and one open request with an interested tutor; repeat as a
tutor with a closed request they expressed interest on (the actual gap Task 1 fixes).
Confirm:
- Direct tab groups multiple sessions with the same person into one row with a
  "+N earlier" marker.
- Groups tab lists group sessions, tapping opens the (already-fixed) Discussion chat.
- Requests tab shows the right rows for both roles, including the tutor's **closed**
  request conversation.
- All tab merges all three, sorted by recency, each with a distinguishing icon.
- Light and dark mode.

- [ ] **Step 7: Commit**

```bash
git add app/lib/features/messages/messages_screen.dart
git commit -m "feat(app): add Requests and All tabs to Messages screen"
```

---

### Task 6: Flutter — wire the emoji picker into all three composers

**Files:**
- Modify: `app/lib/features/messages/session_chat_screen.dart`
- Modify: `app/lib/features/search/group_session_detail_screen.dart`
- Modify: `app/lib/features/search/request_chat_screen.dart`

**Interfaces:**
- Consumes: `EmojiPickerButton` (Task 3).

- [ ] **Step 1: `session_chat_screen.dart`'s `_composer()`**

Add `EmojiPickerButton(controller: _input)` into the `Row`, right before the `Expanded`
`TextField` (so it reads: emoji button, text field, send button):

```dart
        child: Row(children: [
          EmojiPickerButton(controller: _input),
          Expanded(
            child: TextField(
              controller: _input,
              textInputAction: TextInputAction.send,
              onSubmitted: (_) => _send(),
              decoration: const InputDecoration(hintText: 'Message', isDense: true),
            ),
          ),
          const SizedBox(width: 8),
          IconButton.filled(
            onPressed: _sending ? null : _send,
            icon: const Icon(Icons.send_rounded),
            style: IconButton.styleFrom(backgroundColor: AppColors.teal),
          ),
        ]),
```

- [ ] **Step 2: `group_session_detail_screen.dart`'s discussion composer**

In `_body()`, the `Row` right after the messages list (`Expanded(child: TextField(...))`
+ send `IconButton`) — add `EmojiPickerButton(controller: _messageController)` before the
`Expanded`.

- [ ] **Step 3: `request_chat_screen.dart`'s composer**

In `build()`'s final `Row` (`Expanded(child: TextField(...))` + send `IconButton`) — add
`EmojiPickerButton(controller: _controller)` before the `Expanded`.

- [ ] **Step 4: Verify with static analysis**

```bash
cd app && flutter analyze
```
Expected: no new errors.

- [ ] **Step 5: Manual pixel-verification**

Open each of the three chat screens, tap the emoji button, confirm the grid pops up,
tap an emoji, confirm it's inserted at the cursor position (test by placing the cursor
mid-text, not just at the end) and the field keeps focus. Light and dark mode.

- [ ] **Step 6: Commit**

```bash
git add app/lib/features/messages/session_chat_screen.dart app/lib/features/search/group_session_detail_screen.dart app/lib/features/search/request_chat_screen.dart
git commit -m "feat(app): add emoji picker to all three chat composers"
```

---

## Final step: update the project status doc

After all six tasks are merged, append a "Feature — Messages tab redesign" entry to
`documentation/PROJECT_STATUS_2026-07-18.md`, following the structure of the existing
"Feature N" entries — including whatever the final whole-branch review actually found.
