import 'dart:async';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../auth/auth_service.dart';
import '../../core/config.dart';
import '../../core/entitlements_controller.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';

/// The private negotiation chat between a student and one interested tutor on a budget
/// request. Reuses the same bubble UI pattern as the one-on-one/group session chats.
class RequestChatScreen extends StatefulWidget {
  const RequestChatScreen({super.key, required this.interestId, required this.tutorName});
  final String interestId;
  final String tutorName;

  @override
  State<RequestChatScreen> createState() => _RequestChatScreenState();
}

class _RequestChatScreenState extends State<RequestChatScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  late final String _myId = context.read<AuthService>().user!.id;
  List<RequestMessage> _messages = [];
  bool _loading = true;
  bool _sending = false;
  final _controller = TextEditingController();
  PlatformFile? _pendingFile;
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    _load();
    _poll = Timer.periodic(AppConfig.chatPollInterval, (_) => _load());
  }

  @override
  void dispose() {
    _poll?.cancel();
    _controller.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final msgs = await _api.requestMessages(widget.interestId);
      if (mounted) setState(() { _messages = msgs; _loading = false; });
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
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
    final body = _controller.text.trim();
    if (body.isEmpty && _pendingFile == null) return;
    setState(() => _sending = true);
    try {
      UploadedAttachment? attachment;
      final file = _pendingFile;
      if (file != null) {
        final ext = (file.extension ?? '').toLowerCase();
        attachment = await _api.uploadRequestMessageAttachment(
          widget.interestId,
          bytes: file.bytes!,
          filename: file.name,
          contentType: kAttachmentMimeByExt[ext] ?? 'application/octet-stream',
        );
      }
      await _api.sendRequestMessage(widget.interestId, body, attachment: attachment);
      _controller.clear();
      if (mounted) setState(() => _pendingFile = null);
      await _load();
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(widget.tutorName)),
      body: Column(
        children: [
          Expanded(
            child: _loading
                ? const LoadingView()
                : _messages.isEmpty
                    ? const EmptyView(icon: Icons.chat_bubble_outline_rounded, title: 'No messages yet', message: 'Say hello to get started.')
                    : ListView.builder(
                        padding: const EdgeInsets.all(12),
                        itemCount: _messages.length,
                        itemBuilder: (_, i) {
                          final m = _messages[i];
                          final isMe = m.senderId == _myId;
                          return Align(
                            alignment: isMe ? Alignment.centerRight : Alignment.centerLeft,
                            child: Container(
                              margin: const EdgeInsets.symmetric(vertical: 4),
                              padding: const EdgeInsets.all(10),
                              decoration: BoxDecoration(
                                color: isMe ? Theme.of(context).colorScheme.primaryContainer : Theme.of(context).colorScheme.surfaceContainerHighest,
                                borderRadius: BorderRadius.circular(12),
                              ),
                              child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                                if (m.attachment != null) ...[
                                  AttachmentBubble(
                                    attachment: m.attachment!,
                                    fetchBytes: () => _api.fetchRequestMessageAttachmentBytes(widget.interestId, m.id),
                                  ),
                                  if (m.body.isNotEmpty) const SizedBox(height: 6),
                                ],
                                if (m.body.isNotEmpty) Text(m.body),
                              ]),
                            ),
                          );
                        },
                      ),
          ),
          SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(8),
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
                Row(
                  children: [
                    IconButton(onPressed: _sending ? null : _pickAttachment, icon: const Icon(Icons.attach_file_rounded)),
                    EmojiPickerButton(controller: _controller),
                    Expanded(child: TextField(controller: _controller, decoration: const InputDecoration(hintText: 'Message'))),
                    IconButton(onPressed: _sending ? null : _send, icon: const Icon(Icons.send_rounded)),
                  ],
                ),
              ]),
            ),
          ),
        ],
      ),
    );
  }
}
