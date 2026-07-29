import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';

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

  @override
  void dispose() {
    _descriptionCtrl.dispose();
    _budgetCtrl.dispose();
    super.dispose();
  }

  bool get _canSubmit =>
      _courseId != null && _descriptionCtrl.text.trim().isNotEmpty && double.tryParse(_budgetCtrl.text.trim()) != null;

  Future<void> _submit() async {
    setState(() => _submitting = true);
    try {
      await _api.createTutoringRequest(
        courseId: _courseId!,
        description: _descriptionCtrl.text.trim(),
        budgetZmw: double.parse(_budgetCtrl.text.trim()),
        deadline: _deadline == null ? null : DateFormat('yyyy-MM-dd').format(_deadline!),
        yearOfStudy: _yearOfStudy,
      );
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
