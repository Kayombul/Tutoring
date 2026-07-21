import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import 'request_chat_screen.dart';

/// Student's view of one of their own budget requests: the interested-tutor list (each
/// opens its own private chat) and a close action.
class RequestDetailScreen extends StatefulWidget {
  const RequestDetailScreen({super.key, required this.request});
  final TutoringRequest request;

  @override
  State<RequestDetailScreen> createState() => _RequestDetailScreenState();
}

class _RequestDetailScreenState extends State<RequestDetailScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  late TutoringRequest _request = widget.request;
  bool _closing = false;

  Future<void> _close() async {
    setState(() => _closing = true);
    try {
      final updated = await _api.closeTutoringRequest(_request.id);
      setState(() => _request = updated);
      if (mounted) showOk(context, 'Request closed');
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _closing = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final r = _request;
    return Scaffold(
      appBar: AppBar(title: Text(r.course.code)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(r.description, style: Theme.of(context).textTheme.bodyLarge),
          const SizedBox(height: 8),
          Text('Budget: K${r.budgetZmw.toStringAsFixed(0)}'),
          if (r.deadline != null) Text('Needed by: ${r.deadline}'),
          Text(r.isOpen ? 'Status: Open' : 'Status: Closed'),
          const SizedBox(height: 16),
          if (r.isOpen)
            OutlinedButton(
              onPressed: _closing ? null : _close,
              child: _closing ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Text('Close request'),
            ),
          const SizedBox(height: 20),
          Text('Interested tutors', style: Theme.of(context).textTheme.titleMedium),
          if (r.interestedTutors.isEmpty)
            const Padding(padding: EdgeInsets.only(top: 8), child: Text('No tutors have expressed interest yet.'))
          else
            for (final it in r.interestedTutors)
              Card(
                child: ListTile(
                  title: Text(it.tutor.name),
                  subtitle: Text('★ ${it.tutor.averageRating.toStringAsFixed(1)} (${it.tutor.reviewCount})'),
                  trailing: const Icon(Icons.chevron_right_rounded),
                  onTap: () => Navigator.of(context).push(MaterialPageRoute(
                    builder: (_) => RequestChatScreen(interestId: it.interestId, tutorName: it.tutor.name),
                  )),
                ),
              ),
        ],
      ),
    );
  }
}
