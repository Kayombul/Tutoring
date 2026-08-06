import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';

/// Report another user (URGENT_BUGS item 10).
///
/// Layout is as specified: the suggested violations sit as tappable tabs **directly above
/// the input field and nowhere else**, then the free-text complaint, then Submit. The
/// ordering is the point — picking a category first frames what the reporter then writes,
/// and it is the category (not the free text) that the server turns into a strike weight.
///
/// Everything the admin console needs beyond this — who the session was with, where they
/// met, what was agreed, both parties' names and emails — is assembled server-side from
/// the session id and frozen onto the report. The reporter is not asked to retype facts
/// the system already holds, and cannot get them wrong.
///
/// The reported party is never notified that this happened. They may later receive a
/// strike notice (item 11), but that notice names no reporter, session or reason.
class ReportSheet extends StatefulWidget {
  const ReportSheet({
    super.key,
    required this.targetId,
    required this.targetName,
    this.sessionId,
  });

  final String targetId;
  final String targetName;

  /// Links the report to a session so the server can snapshot its detail. Omitted for a
  /// report raised outside any session, which the server records without a strike until
  /// staff review it.
  final String? sessionId;

  static Future<bool?> show(
    BuildContext context, {
    required String targetId,
    required String targetName,
    String? sessionId,
  }) {
    return showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      backgroundColor: AppColors.surface,
      builder: (_) => ReportSheet(targetId: targetId, targetName: targetName, sessionId: sessionId),
    );
  }

  @override
  State<ReportSheet> createState() => _ReportSheetState();
}

class _ReportSheetState extends State<ReportSheet> {
  late final PeerApi _api = context.read<PeerApi>();
  late Future<List<SuggestionItem>> _categories = _api.violationCategories();

  final _message = TextEditingController();
  String? _categoryId;
  bool _submitting = false;

  @override
  void dispose() {
    _message.dispose();
    super.dispose();
  }

  bool get _canSubmit =>
      _categoryId != null && _message.text.trim().length >= 3 && !_submitting;

  Future<void> _submit() async {
    setState(() => _submitting = true);
    try {
      await _api.fileReport(
        targetId: widget.targetId,
        violationCategory: _categoryId!,
        reason: _message.text.trim(),
        sessionId: widget.sessionId,
      );
      if (mounted) {
        showOk(context, 'Report sent to our team');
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
          left: 20, right: 20, top: 4, bottom: MediaQuery.viewInsetsOf(context).bottom + 20),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Report ${widget.targetName}', style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 6),
            Text(
              '${widget.targetName} is not told that you reported them. Our team sees your '
              'message along with the session details.',
              style: TextStyle(color: AppColors.inkSoft, fontSize: 13, height: 1.4),
            ),
            const SizedBox(height: 18),

            // --- violation tabs: directly above the input field, and only here ---
            FutureBuilder<List<SuggestionItem>>(
              future: _categories,
              builder: (context, snap) {
                if (snap.connectionState != ConnectionState.done) {
                  return const Padding(
                    padding: EdgeInsets.symmetric(vertical: 12),
                    child: Center(child: SizedBox(
                        height: 22, width: 22, child: CircularProgressIndicator(strokeWidth: 2.4))),
                  );
                }
                if (snap.hasError) {
                  return ErrorView(snap.error.toString(),
                      onRetry: () => setState(() => _categories = _api.violationCategories()));
                }
                return Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final c in snap.data!)
                      ChoiceChip(
                        label: Text(c.label),
                        selected: _categoryId == c.id,
                        onSelected: (_) => setState(() => _categoryId = c.id),
                      ),
                  ],
                );
              },
            ),
            const SizedBox(height: 12),

            TextField(
              controller: _message,
              minLines: 3,
              maxLines: 6,
              maxLength: 2000,
              textCapitalization: TextCapitalization.sentences,
              decoration: const InputDecoration(
                labelText: 'What happened?',
                hintText: 'Tell us what went wrong, in your own words.',
              ),
              // Keeps Submit's enabled state honest as the user types, since _canSubmit
              // reads the controller's text rather than mirroring it into state.
              onChanged: (_) => setState(() {}),
            ),
            const SizedBox(height: 6),
            FilledButton(
              onPressed: _canSubmit ? _submit : null,
              style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
              child: _submitting
                  ? const SizedBox(
                      height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
                  : const Text('Submit'),
            ),
          ],
        ),
      ),
    );
  }
}
