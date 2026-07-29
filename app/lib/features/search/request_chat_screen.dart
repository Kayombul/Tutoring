import 'dart:async';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../auth/auth_service.dart';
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
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    _load();
    _poll = Timer.periodic(const Duration(seconds: 4), (_) => _load());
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

  Future<void> _send() async {
    final body = _controller.text.trim();
    if (body.isEmpty) return;
    setState(() => _sending = true);
    try {
      await _api.sendRequestMessage(widget.interestId, body);
      _controller.clear();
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
                              child: Text(m.body),
                            ),
                          );
                        },
                      ),
          ),
          SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(8),
              child: Row(
                children: [
                  EmojiPickerButton(controller: _controller),
                  Expanded(child: TextField(controller: _controller, decoration: const InputDecoration(hintText: 'Message'))),
                  IconButton(onPressed: _sending ? null : _send, icon: const Icon(Icons.send_rounded)),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
