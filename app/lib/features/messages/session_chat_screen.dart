import 'dart:async';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../auth/auth_service.dart';
import '../onboarding/coach_keys.dart';
import '../onboarding/coachmark.dart';
import '../../core/config.dart';
import '../../core/entitlements_controller.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';

/// Session-scoped chat (FR-5.1). Loads the thread, then polls the `after` cursor for new
/// messages — near-realtime without a socket. Negotiate price and place here (FR-2.5).
class SessionChatScreen extends StatefulWidget {
  const SessionChatScreen({super.key, required this.sessionId, required this.title});
  final String sessionId;
  final String title;

  @override
  State<SessionChatScreen> createState() => _SessionChatScreenState();
}

class _SessionChatScreenState extends State<SessionChatScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  late final String _myId = context.read<AuthService>().user!.id;
  final _input = TextEditingController();
  final _scroll = ScrollController();
  final List<Message> _messages = [];
  Timer? _poll;
  bool _loading = true;
  String? _error;
  bool _sending = false;
  PlatformFile? _pendingFile;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      unawaited(Coachmarks.showOnce(context, id: 'chat', steps: [
        CoachStep(
          key: CoachKeys.attach,
          title: 'Send the actual problem',
          body: 'Attach a past paper, the assignment sheet, or a photo of the question. A '
              'session starts far better when the tutor has already seen it.',
        ),
      ]));
    });
    _load();
    _poll = Timer.periodic(AppConfig.chatPollInterval, (_) => _fetchNew());
  }

  @override
  void dispose() {
    _poll?.cancel();
    _input.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final msgs = await _api.messages(widget.sessionId);
      if (!mounted) return;
      setState(() {
        _messages
          ..clear()
          ..addAll(msgs);
        _loading = false;
        _error = null;
      });
      _scrollToBottom();
    } catch (e) {
      if (mounted) setState(() { _loading = false; _error = e.toString(); });
    }
  }

  Future<void> _fetchNew() async {
    if (_messages.isEmpty) return _load();
    try {
      final newer = await _api.messages(widget.sessionId, after: _messages.last.id);
      // Drop anything already on screen. Sending triggers a full reload while this poll is
      // in flight: the poll asks for "everything after <id captured before the reload>", so
      // when the reload lands first the poll then appends the same message a second time and
      // the sender sees their own text twice. Filtering by id makes the append idempotent,
      // which holds however the two races resolve.
      final seen = _messages.map((m) => m.id).toSet();
      final fresh = newer.where((m) => !seen.contains(m.id)).toList();
      if (fresh.isNotEmpty && mounted) {
        setState(() => _messages.addAll(fresh));
        _scrollToBottom();
      }
    } catch (_) {/* transient */}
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

  Future<void> _send() async {
    final text = _input.text.trim();
    if ((text.isEmpty && _pendingFile == null) || _sending) return;
    setState(() => _sending = true);
    try {
      UploadedAttachment? attachment;
      final file = _pendingFile;
      if (file != null) {
        final ext = (file.extension ?? '').toLowerCase();
        attachment = await _api.uploadMessageAttachment(
          widget.sessionId,
          bytes: file.bytes!,
          filename: file.name,
          contentType: kAttachmentMimeByExt[ext] ?? 'application/octet-stream',
        );
      }
      final msg = await _api.sendMessage(widget.sessionId, text, attachment: attachment);
      _input.clear();
      if (mounted) {
        setState(() {
          _messages.add(msg);
          _pendingFile = null;
        });
      }
      _scrollToBottom();
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) _scroll.jumpTo(_scroll.position.maxScrollExtent);
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(widget.title)),
      body: Column(children: [
        Expanded(child: _body()),
        _composer(),
      ]),
    );
  }

  Widget _body() {
    if (_loading) return const LoadingView();
    if (_error != null && _messages.isEmpty) return ErrorView(_error!, onRetry: _load);
    if (_messages.isEmpty) {
      return const EmptyView(
          icon: Icons.chat_bubble_outline_rounded, title: 'No messages yet', message: 'Say hello and agree on the details.');
    }
    return ListView.builder(
      controller: _scroll,
      padding: const EdgeInsets.all(16),
      itemCount: _messages.length,
      itemBuilder: (_, i) => _bubble(_messages[i]),
    );
  }

  Widget _bubble(Message m) {
    final mine = m.senderId == _myId;
    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        margin: const EdgeInsets.only(bottom: 8),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.74),
        decoration: BoxDecoration(
          color: mine ? AppColors.teal : AppColors.card,
          borderRadius: BorderRadius.only(
            topLeft: const Radius.circular(16),
            topRight: const Radius.circular(16),
            bottomLeft: Radius.circular(mine ? 16 : 4),
            bottomRight: Radius.circular(mine ? 4 : 16),
          ),
          border: mine ? null : Border.all(color: AppColors.line),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (m.attachment != null) ...[
            AttachmentBubble(
              attachment: m.attachment!,
              fetchBytes: () => _api.fetchMessageAttachmentBytes(widget.sessionId, m.id),
              mine: mine,
            ),
            if (m.body.isNotEmpty) const SizedBox(height: 6),
          ],
          if (m.body.isNotEmpty)
            Text(m.body, style: TextStyle(color: mine ? Colors.white : AppColors.ink, height: 1.3)),
          const SizedBox(height: 3),
          Text(DateFormat.jm().format(m.createdAt),
              style: TextStyle(fontSize: 10.5, color: mine ? Colors.white70 : AppColors.inkSoft)),
        ]),
      ),
    );
  }

  Widget _composer() {
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 6, 12, 8),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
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
              key: CoachKeys.attach,
              onPressed: _sending ? null : _pickAttachment,
              icon: const Icon(Icons.attach_file_rounded),
            ),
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
        ]),
      ),
    );
  }
}
