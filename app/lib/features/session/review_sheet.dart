import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';

/// Rate + review the other party after a closed session (FR-2.9). Returns true if a
/// review was submitted.
class ReviewSheet extends StatefulWidget {
  const ReviewSheet({
    super.key,
    required this.sessionId,
    required this.targetName,
    this.isGroupSession = false,
  });
  final String sessionId;
  final String targetName;
  final bool isGroupSession;

  static Future<bool?> show(
    BuildContext context, {
    required String sessionId,
    required String targetName,
    bool isGroupSession = false,
  }) {
    return showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      backgroundColor: AppColors.surface,
      builder: (_) => ReviewSheet(sessionId: sessionId, targetName: targetName, isGroupSession: isGroupSession),
    );
  }

  @override
  State<ReviewSheet> createState() => _ReviewSheetState();
}

class _ReviewSheetState extends State<ReviewSheet> {
  int _rating = 5;
  final _comment = TextEditingController();
  bool _submitting = false;

  @override
  void dispose() {
    _comment.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() => _submitting = true);
    try {
      if (widget.isGroupSession) {
        await context.read<PeerApi>().createGroupReview(widget.sessionId, _rating, _comment.text.trim());
      } else {
        await context.read<PeerApi>().createReview(widget.sessionId, _rating, _comment.text.trim());
      }
      if (mounted) {
        showOk(context, 'Thanks for your review');
        Navigator.of(context).pop(true);
      }
    } catch (e) {
      if (mounted) {
        showError(context, e);
        setState(() => _submitting = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.only(
        left: 20, right: 20, top: 4, bottom: MediaQuery.of(context).viewInsets.bottom + 20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Rate ${widget.targetName}', style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 16),
          Row(mainAxisAlignment: MainAxisAlignment.center, children: [
            for (int i = 1; i <= 5; i++)
              IconButton(
                iconSize: 40,
                padding: const EdgeInsets.symmetric(horizontal: 2),
                onPressed: () => setState(() => _rating = i),
                icon: Icon(i <= _rating ? Icons.star_rounded : Icons.star_outline_rounded, color: AppColors.honey),
              ),
          ]),
          const SizedBox(height: 8),
          TextField(
            controller: _comment,
            minLines: 2,
            maxLines: 4,
            decoration: const InputDecoration(labelText: 'Comment (optional)', hintText: 'How did the session go?'),
          ),
          const SizedBox(height: 18),
          FilledButton(
            onPressed: _submitting ? null : _submit,
            child: _submitting
                ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
                : const Text('Submit review'),
          ),
        ],
      ),
    );
  }
}
