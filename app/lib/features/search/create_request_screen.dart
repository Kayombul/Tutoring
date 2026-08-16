import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../core/entitlements_controller.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';

/// Student creates a budget request: course, description, budget, optional deadline,
/// optional year of study. Course is a fuzzy-matched autocomplete field, not a
/// University/School/Program cascade (see
/// documentation/specs/2026-07-28-input-experience-redesign-design.md).
class CreateRequestScreen extends StatefulWidget {
  const CreateRequestScreen({super.key});
  @override
  State<CreateRequestScreen> createState() => _CreateRequestScreenState();
}

class _CreateRequestScreenState extends State<CreateRequestScreen> {
  late final PeerApi _api = context.read<PeerApi>();

  String? _courseId;
  String? _courseLabel;
  int? _yearOfStudy;
  final _descriptionCtrl = TextEditingController();
  final _budgetCtrl = TextEditingController();
  DateTime? _deadline;
  bool _submitting = false;

  /// Held locally until the request exists: attachments hang off a request id, and there is
  /// no id until it is posted. Picking first and uploading after keeps the student's mental
  /// model ("write the brief, add the files, post it") instead of forcing a two-step flow.
  final List<PlatformFile> _pendingFiles = [];

  @override
  void dispose() {
    _descriptionCtrl.dispose();
    _budgetCtrl.dispose();
    super.dispose();
  }

  bool get _canSubmit =>
      _courseId != null && _descriptionCtrl.text.trim().isNotEmpty && double.tryParse(_budgetCtrl.text.trim()) != null;

  Future<void> _pickFiles() async {
    final entitlements = context.read<EntitlementsController>().value;
    // Gate before the picker opens. Letting someone choose files and only then refusing
    // wastes their effort and reads as a bug rather than as a plan boundary.
    if (!entitlements.canAttachToRequests) {
      showUpgradeFor(
        context,
        requiredTier: 'student_plus',
        message: 'Attach past papers, assignments or screenshots so tutors understand the '
            'problem before they respond.',
      );
      return;
    }
    final r = await FilePicker.platform.pickFiles(
      type: FileType.custom,
      allowedExtensions: entitlements.allowedExtensions,
      allowMultiple: true,
      withData: true,
    );
    if (r != null && mounted) {
      setState(() {
        // Mirrors the server's MAX_REQUEST_ATTACHMENTS. Enforced there too — this only
        // avoids uploading files that are certain to be rejected.
        _pendingFiles.addAll(r.files.take(5 - _pendingFiles.length));
      });
    }
  }

  Future<void> _submit() async {
    setState(() => _submitting = true);
    try {
      final created = await _api.createTutoringRequest(
        courseId: _courseId!,
        description: _descriptionCtrl.text.trim(),
        budgetZmw: double.parse(_budgetCtrl.text.trim()),
        deadline: _deadline == null ? null : DateFormat('yyyy-MM-dd').format(_deadline!),
        yearOfStudy: _yearOfStudy,
      );
      // The request is already posted at this point, so a failed upload must not read as a
      // failed post — report it and still close, rather than leaving the student to wonder
      // whether they need to write the whole brief again.
      final failed = <String>[];
      for (final f in _pendingFiles) {
        try {
          await _api.addRequestBriefAttachment(
            created.id,
            bytes: f.bytes!,
            filename: f.name,
            contentType: kAttachmentMimeByExt[(f.extension ?? '').toLowerCase()] ??
                'application/octet-stream',
          );
        } catch (_) {
          failed.add(f.name);
        }
      }
      if (mounted && failed.isNotEmpty) {
        showError(context, 'Request posted, but these files did not upload: '
            '${failed.join(', ')}');
      }
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('New request')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          AutocompleteField(
            label: 'Course',
            placeholder: 'e.g. CS110 - Programming I',
            initialText: _courseLabel,
            suggest: _api.suggestCourses,
            resolve: _api.resolveCourse,
            onResolved: (item) => setState(() {
              _courseId = item.id;
              _courseLabel = item.label;
            }),
          ),
          const SizedBox(height: 16),
          _yearDropdown(_yearOfStudy, (v) => setState(() => _yearOfStudy = v)),
          const SizedBox(height: 12),
          TextField(
            controller: _descriptionCtrl,
            maxLines: 4,
            decoration: const InputDecoration(labelText: 'What do you need help with?', hintText: 'e.g. Need help with Statistics before Friday'),
            onChanged: (_) => setState(() {}),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _budgetCtrl,
            keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'Budget (ZMW)', prefixText: 'K '),
            onChanged: (_) => setState(() {}),
          ),
          const SizedBox(height: 12),
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(_deadline == null ? 'No deadline (optional)' : 'Needed by ${_deadline!.toLocal()}'.split(' ').first),
            trailing: TextButton(
              onPressed: () async {
                final picked = await showDatePicker(
                  context: context,
                  initialDate: DateTime.now(),
                  firstDate: DateTime.now(),
                  lastDate: DateTime.now().add(const Duration(days: 365)),
                );
                if (picked != null) setState(() => _deadline = picked);
              },
              child: const Text('Pick date'),
            ),
          ),
          const SizedBox(height: 20),
          Row(children: [
            Expanded(
              child: Text('Attachments',
                  style: TextStyle(fontWeight: FontWeight.w600, color: AppColors.ink)),
            ),
            TextButton.icon(
              onPressed: _submitting || _pendingFiles.length >= 5 ? null : _pickFiles,
              icon: const Icon(Icons.attach_file_rounded, size: 18),
              label: const Text('Add files'),
            ),
          ]),
          if (_pendingFiles.isEmpty)
            Text(
              'Optional. Past papers, assignment sheets or a screenshot of the problem.',
              style: TextStyle(color: AppColors.inkSoft, fontSize: 12),
            ),
          for (final f in _pendingFiles)
            ListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              leading: Icon(Icons.description_rounded, color: AppColors.teal),
              title: Text(f.name, maxLines: 1, overflow: TextOverflow.ellipsis),
              subtitle: Text('${(f.size / 1024).round()} KB'),
              trailing: IconButton(
                icon: const Icon(Icons.close_rounded),
                onPressed: _submitting ? null : () => setState(() => _pendingFiles.remove(f)),
              ),
            ),
          const SizedBox(height: 24),
          FilledButton(
            onPressed: _canSubmit && !_submitting ? _submit : null,
            child: _submitting ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Text('Post request'),
          ),
        ],
      ),
    );
  }

  Widget _yearDropdown(int? value, ValueChanged<int?> onChanged) {
    const labels = {1: '1st year', 2: '2nd year', 3: '3rd year', 4: '4th year', 5: '5th year'};
    return DropdownButtonFormField<int>(
      initialValue: value,
      isExpanded: true,
      decoration: const InputDecoration(labelText: 'Your year of study (optional)', isDense: true),
      items: [for (final e in labels.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
      onChanged: onChanged,
    );
  }
}
