import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import 'report_sheet.dart';

/// Rate + review the other party after a closed session (FR-2.9). Returns true if a
/// review was submitted.
class ReviewSheet extends StatefulWidget {
  const ReviewSheet({
    super.key,
    required this.sessionId,
    required this.targetName,
    this.isGroupSession = false,
    this.targetId,
    this.autoEnded = false,
  });
  final String sessionId;
  final String targetName;
  final bool isGroupSession;

  /// Enables the report button (URGENT_BUGS item 9: the rating screen carries it). Null
  /// for group sessions, where "the other party" isn't a single person.
  final String? targetId;

  /// Softens the heading when the sheet was opened because the session ended by itself
  /// rather than because the user chose to review.
  final bool autoEnded;

  static Future<bool?> show(
    BuildContext context, {
    required String sessionId,
    required String targetName,
    bool isGroupSession = false,
    String? targetId,
    bool autoEnded = false,
  }) {
    return showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      backgroundColor: AppColors.surface,
      builder: (_) => ReviewSheet(
        sessionId: sessionId,
        targetName: targetName,
        isGroupSession: isGroupSession,
        targetId: targetId,
        autoEnded: autoEnded,
      ),
    );
  }

  @override
  State<ReviewSheet> createState() => _ReviewSheetState();
}

class _ReviewSheetState extends State<ReviewSheet> {
  /// 0 means "not rated yet", not "zero stars" — the API accepts 1–5 only.
  ///
  /// This used to open pre-filled at 5. A default that is also the best possible score makes
  /// every rating suspect: someone who taps Submit without reading has just published five
  /// stars they never chose, and the tutor's average is built out of those. Starting empty
  /// costs one tap and means a rating on a profile was actually meant.
  int _rating = 0;
  final _comment = TextEditingController();
  bool _submitting = false;

  @override
  void dispose() {
    _comment.dispose();
    super.dispose();
  }

  Future<void> _openReport() async {
    final filed = await ReportSheet.show(
      context,
      targetId: widget.targetId!,
      targetName: widget.targetName,
      sessionId: widget.isGroupSession ? null : widget.sessionId,
    );
    // A filed report closes the rating sheet too — having just reported someone, being
    // left staring at "how many stars?" is the wrong thing to ask next.
    if (filed == true && mounted) Navigator.of(context).pop(false);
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
          Text(widget.autoEnded ? 'Session ended' : 'Rate ${widget.targetName}',
              style: Theme.of(context).textTheme.titleLarge),
          if (widget.autoEnded) ...[
            const SizedBox(height: 6),
            Text(
              'This session ended automatically because it wasn’t confirmed by both of you. '
              'Rating ${widget.targetName} is optional — you can close this.',
              style: TextStyle(color: AppColors.inkSoft, fontSize: 13, height: 1.4),
            ),
          ],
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
          if (_rating == 0)
            Center(
              child: Text(
                'Tap a star to rate',
                style: TextStyle(color: AppColors.inkSoft, fontSize: 13),
              ),
            ),
          const SizedBox(height: 8),
          TextField(
            controller: _comment,
            minLines: 2,
            maxLines: 4,
            decoration: const InputDecoration(labelText: 'Comment (optional)', hintText: 'How did the session go?'),
          ),
          const SizedBox(height: 18),
          FilledButton(
            // Disabled until a star is chosen: the API rejects 0, so submitting unrated would
            // otherwise come back as a validation error the user cannot act on.
            onPressed: (_submitting || _rating == 0) ? null : _submit,
            child: _submitting
                ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
                : const Text('Submit review'),
          ),
          // Item 9 puts the report button on the rating screen, and item 12's guidelines
          // are what it enforces — this is the moment someone actually remembers what went
          // wrong. Understated on purpose: reporting is the rare path, not the expected one.
          if (widget.targetId != null) ...[
            const SizedBox(height: 4),
            TextButton.icon(
              onPressed: _submitting ? null : _openReport,
              icon: Icon(Icons.flag_outlined, size: 18, color: AppColors.danger),
              label: Text('Report ${widget.targetName}', style: TextStyle(color: AppColors.danger)),
            ),
          ],
          // Rating is never mandatory (item 9). Spelled out so the sheet doesn't read as a
          // gate the user has to satisfy before getting on with their day.
          if (widget.autoEnded)
            TextButton(
              onPressed: _submitting ? null : () => Navigator.of(context).pop(false),
              child: const Text('Not now'),
            ),
        ],
      ),
    );
  }
}
