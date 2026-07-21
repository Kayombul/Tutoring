import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';

/// Student creates a budget request: course, description, budget, optional deadline.
class CreateRequestScreen extends StatefulWidget {
  const CreateRequestScreen({super.key});
  @override
  State<CreateRequestScreen> createState() => _CreateRequestScreenState();
}

class _CreateRequestScreenState extends State<CreateRequestScreen> {
  late final PeerApi _api = context.read<PeerApi>();

  List<Ref> _unis = [];
  List<Ref> _schools = [];
  List<Ref> _programs = [];
  List<Course> _courses = [];
  String? _uniId, _schoolId, _programId, _courseId;
  final _descriptionCtrl = TextEditingController();
  final _budgetCtrl = TextEditingController();
  DateTime? _deadline;
  bool _loadingPicker = true;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _loadUnis();
  }

  @override
  void dispose() {
    _descriptionCtrl.dispose();
    _budgetCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadUnis() async {
    final unis = await _api.universities();
    setState(() {
      _unis = unis;
      _loadingPicker = false;
      if (unis.length == 1) {
        _uniId = unis.first.id;
        _loadSchools(unis.first.id);
      }
    });
  }

  Future<void> _loadSchools(String uniId) async {
    final schools = await _api.schools(uniId);
    setState(() {
      _schools = schools;
      _schoolId = null;
      _programs = [];
      _programId = null;
      _courses = [];
      _courseId = null;
      if (schools.length == 1) _loadPrograms(schools.first.id);
    });
  }

  Future<void> _loadPrograms(String schoolId) async {
    final programs = await _api.programs(schoolId);
    setState(() {
      _schoolId = schoolId;
      _programs = programs;
      _programId = null;
      _courses = [];
      _courseId = null;
      if (programs.length == 1) _loadCourses(programs.first.id);
    });
  }

  Future<void> _loadCourses(String programId) async {
    final courses = await _api.courses(programId);
    setState(() {
      _programId = programId;
      _courses = courses;
      _courseId = courses.length == 1 ? courses.first.id : null;
    });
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
      body: _loadingPicker
          ? const LoadingView()
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                _dropdown('University', _uniId, _unis.map((u) => (u.id, u.name)), (v) => v == null ? null : _loadSchools(v)),
                if (_schools.length > 1)
                  _dropdown('School', _schoolId, _schools.map((s) => (s.id, s.name)), (v) => v == null ? null : _loadPrograms(v)),
                if (_programs.length > 1)
                  _dropdown('Program', _programId, _programs.map((p) => (p.id, p.name)), (v) => v == null ? null : _loadCourses(v)),
                if (_courses.length > 1)
                  _dropdown('Course', _courseId, _courses.map((c) => (c.id, '${c.code} — ${c.title}')), (v) => setState(() => _courseId = v)),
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

  Widget _dropdown(String label, String? value, Iterable<(String, String)> items, void Function(String?) onChanged) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: DropdownButtonFormField<String>(
        initialValue: value,
        isExpanded: true,
        decoration: InputDecoration(labelText: label, isDense: true),
        items: [for (final (id, name) in items) DropdownMenuItem(value: id, child: Text(name, overflow: TextOverflow.ellipsis))],
        onChanged: onChanged,
      ),
    );
  }
}
