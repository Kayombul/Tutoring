import 'dart:async';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/config.dart';
import '../../core/entitlements_controller.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import '../session/review_sheet.dart';

/// Group session detail + discussion thread. The thread polls for new messages on
/// AppConfig.chatPollInterval (see _fetchNewMessages()) the same way session_chat_screen.dart
/// and request_chat_screen.dart do — previously this screen had no live-update mechanism at
/// all, only loading messages once and relying on the sender's own post-send reload to see
/// anything new.
///
/// Polling must never show a spinner: the user is reading, and a refresh that blanks the
/// thread is worse than a refresh they do not notice.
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
  List<GroupMessage> _messages = [];
  bool _deleting = false;
  bool _messagesRequested = false;
  final _messageController = TextEditingController();
  bool _sendingMessage = false;
  PlatformFile? _pendingFile;
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    // Fetch the thread as soon as we know the viewer is entitled to it, rather than waiting
    // for build() to notice and schedule it after a frame. The discussion sits below the fold,
    // so by the time it is scrolled to, the messages are usually already there and nothing has
    // to visibly load.
    //
    // Still gated on participation: the endpoint is participant-only, and firing it for a
    // browsing non-participant is a guaranteed 403 on every open.
    _primeMessages();

    // Polls only once the first load has kicked off — a non-participant never sets
    // _messagesRequested, so this stays a harmless no-op for them rather than hitting the
    // participant-gated endpoint every tick.
    _poll = Timer.periodic(AppConfig.chatPollInterval, (_) => _fetchNewMessages());
  }

  @override
  void dispose() {
    _poll?.cancel();
    _messageController.dispose();
    super.dispose();
  }

  void _reload() {
    setState(() { _future = _api.groupSession(widget.groupSessionId); });
    // Re-prime against the NEW future. Joining a session is exactly this path: the viewer was
    // not a participant when the screen opened, so nothing had been primed, and without this
    // the discussion they just earned access to would never load.
    _primeMessages();
  }

  /// Starts fetching the thread as soon as the session detail says the viewer may read it.
  ///
  /// Gated on participation because the endpoint is participant-only — firing it for someone
  /// merely browsing the session is a guaranteed 403 on every open.
  void _primeMessages() {
    _future
        .then((s) {
          if (!mounted || !(s.isParticipant || s.isTutor)) return;
          _messagesRequested = true;
          unawaited(_loadMessages());
        })
        .catchError((_) {
          // The screen's own FutureBuilder already surfaces this failure.
        });
  }

  /// Fetches the whole thread. Never shows a spinner, by design.
  ///
  /// This screen is not a chat screen you wait on — it is a page you read, with a thread on
  /// it. A spinner here has to occupy space, and space that appears and disappears every two
  /// seconds pushes the message box up and down under the reader's thumb. There is no
  /// arrangement of a visible loading state that does not do that, so there is no visible
  /// loading state: the thread simply fills in when it arrives.
  ///
  /// Only rebuilds when the thread actually changed. An empty discussion polls forever, and
  /// repainting an identical frame every two seconds is pure cost.
  Future<void> _loadMessages() async {
    try {
      final fetched = await _api.groupMessages(widget.groupSessionId);
      final changed = fetched.length != _messages.length ||
          (fetched.isNotEmpty && _messages.isNotEmpty && fetched.last.id != _messages.last.id);
      _messages = fetched;
      if (changed && mounted) setState(() {});
    } catch (_) {
      // Best-effort: a failed message load shouldn't block viewing session details.
    }
  }

  /// Incremental poll — mirrors session_chat_screen.dart's _fetchNew(): fetch only what's
  /// newer than the last message we have, falling back to a full load if we don't have a
  /// baseline yet.
  Future<void> _fetchNewMessages() async {
    if (!_messagesRequested) return;
    if (_messages.isEmpty) return _loadMessages();
    try {
      final newer = await _api.groupMessages(widget.groupSessionId, after: _messages.last.id);
      // Drop anything already on screen — see session_chat_screen._fetchNew(). Sending kicks
      // off a full reload while this poll is in flight, and whichever lands second would
      // otherwise show the sender their own message twice.
      final seen = _messages.map((m) => m.id).toSet();
      final fresh = newer.where((m) => !seen.contains(m.id)).toList();
      if (fresh.isNotEmpty && mounted) {
        setState(() => _messages.addAll(fresh));
      }
    } catch (_) {
      // Transient — the next tick tries again.
    }
  }

  /// The facepile shows who is here at a glance; this is how you find out *who*. Without it
  /// the names would simply be gone, which matters when you are deciding whether to join a
  /// session or trying to work out who you are meeting.
  void _showParticipants(List<GroupSessionParticipant> participants) {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (_) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
          children: [
            SectionLabel('Participants (${participants.length})'),
            for (final p in participants)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: InitialsAvatar(
                  p.name,
                  radius: 18,
                  avatarLoader: () => _api.fetchUserAvatarBytes(p.id),
                  avatarKey: p.id,
                ),
                title: Text(p.name, style: const TextStyle(fontWeight: FontWeight.w600)),
              ),
          ],
        ),
      ),
    );
  }

  Future<void> _pickAttachment() async {
    final r = await FilePicker.platform.pickFiles(
      type: FileType.custom,
      // Offer only what this account may actually send, so a free user is not invited
      // to pick a .docx that the server will then refuse.
      allowedExtensions: context.read<EntitlementsController>().value.allowedExtensions,
      withData: true,
    );
    final f = r?.files.single;
    if (f != null && mounted) setState(() => _pendingFile = f);
  }

  Future<void> _sendMessage() async {
    final body = _messageController.text.trim();
    if (body.isEmpty && _pendingFile == null) return;
    setState(() => _sendingMessage = true);
    try {
      UploadedAttachment? attachment;
      final file = _pendingFile;
      if (file != null) {
        final ext = (file.extension ?? '').toLowerCase();
        attachment = await _api.uploadGroupMessageAttachment(
          widget.groupSessionId,
          bytes: file.bytes!,
          filename: file.name,
          contentType: kAttachmentMimeByExt[ext] ?? 'application/octet-stream',
        );
      }
      await _api.sendGroupMessage(widget.groupSessionId, body, attachment: attachment);
      _messageController.clear();
      if (mounted) setState(() => _pendingFile = null);
      // Silent: the send button already shows its own progress. Raising the thread spinner
      // here blanked the entire discussion on every message sent, which is the other half of
      // what read as constant buffering.
      await _loadMessages();
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _sendingMessage = false);
    }
  }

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
    // The future wraps the Scaffold rather than just the body, because the app bar's delete
    // action depends on whether the viewer owns this session.
    return FutureBuilder<GroupSessionDetail>(
      future: _future,
      builder: (context, snap) {
        final done = snap.connectionState == ConnectionState.done;
        final s = (done && !snap.hasError) ? snap.data : null;


        return Scaffold(
          appBar: AppBar(
            title: const Text('Group session'),
            actions: [
              if (s != null && s.isTutor)
                IconButton(
                  icon: const Icon(Icons.delete_outline_rounded),
                  tooltip: 'Delete session',
                  onPressed: _deleting ? null : () => _confirmDelete(s),
                ),
            ],
          ),
          body: !done
              ? const LoadingView()
              : snap.hasError
                  ? ErrorView(snap.error.toString(), onRetry: _reload)
                  : Column(children: [
                      Expanded(child: _body(s!)),
                      _actionBar(s),
                    ]),
        );
      },
    );
  }

  Future<void> _confirmDelete(GroupSessionDetail s) async {
    final joined = s.participants?.length ?? 0;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Delete this session?'),
        content: Text(
          joined > 0
              // The API refuses this outright; saying so here avoids sending the tutor into
              // a confirm dialog whose only possible outcome is an error.
              ? '$joined ${joined == 1 ? 'student has' : 'students have'} already joined, so this session '
                  'cannot be deleted. Message them in the discussion if it is not going ahead.'
              : 'This removes the session and its discussion. It cannot be undone.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('Cancel')),
          if (joined == 0)
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(true),
              style: TextButton.styleFrom(foregroundColor: AppColors.danger),
              child: const Text('Delete'),
            ),
        ],
      ),
    );
    if (ok != true || !mounted) return;

    setState(() => _deleting = true);
    try {
      await _api.deleteGroupSession(widget.groupSessionId);
      if (!mounted) return;
      showOk(context, 'Session deleted');
      Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) {
        showError(context, e);
        setState(() => _deleting = false);
      }
    }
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
        if (s.participants != null && s.participants!.isNotEmpty) ...[
          const SizedBox(height: 20),
          SectionLabel('Participants (${s.participants!.length})'),
          const SizedBox(height: 4),
          StackedAvatars(
            count: s.participants!.length,
            nameAt: (i) => s.participants![i].name,
            keyAt: (i) => s.participants![i].id,
            avatarLoaderAt: (i) => () => _api.fetchUserAvatarBytes(s.participants![i].id),
            onTap: () => _showParticipants(s.participants!),
          ),
        ],
        if (s.status == 'completed' && s.isParticipant) ...[
          const SizedBox(height: 12),
          OutlinedButton.icon(
            onPressed: () async {
              final left = await ReviewSheet.show(context, sessionId: s.id, targetName: s.tutor.name, isGroupSession: true);
              if (left == true) _reload();
            },
            icon: const Icon(Icons.star_outline_rounded),
            label: const Text('Rate this session'),
          ),
        ],
        if (s.isParticipant || s.isTutor) ...[
          const SizedBox(height: 20),
          SectionLabel('Discussion'),
          if (_messages.isEmpty)
            Text('No messages yet — say hello.', style: TextStyle(color: AppColors.inkSoft))
          else
            for (final m in _messages)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(m.senderName, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                  if (m.attachment != null) ...[
                    const SizedBox(height: 4),
                    AttachmentBubble(
                      attachment: m.attachment!,
                      fetchBytes: () => _api.fetchGroupMessageAttachmentBytes(widget.groupSessionId, m.id),
                    ),
                    if (m.body.isNotEmpty) const SizedBox(height: 4),
                  ],
                  if (m.body.isNotEmpty) Text(m.body, style: const TextStyle(height: 1.35)),
                ]),
              ),
          if (_pendingFile != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Align(
                alignment: Alignment.centerLeft,
                child: Chip(
                  avatar: const Icon(Icons.attach_file_rounded, size: 16),
                  label: Text(_pendingFile!.name, overflow: TextOverflow.ellipsis),
                  onDeleted: () => setState(() => _pendingFile = null),
                ),
              ),
            ),
          Row(children: [
            IconButton(
              onPressed: _sendingMessage ? null : _pickAttachment,
              icon: const Icon(Icons.attach_file_rounded),
            ),
            EmojiPickerButton(controller: _messageController),
            Expanded(
              child: TextField(
                controller: _messageController,
                decoration: const InputDecoration(hintText: 'Message the group…', isDense: true),
              ),
            ),
            const SizedBox(width: 8),
            IconButton(
              onPressed: _sendingMessage ? null : _sendMessage,
              icon: const Icon(Icons.send_rounded),
            ),
          ]),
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
