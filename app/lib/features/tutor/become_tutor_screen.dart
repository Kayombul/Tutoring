import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../../auth/auth_service.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';

/// Become a tutor (FR-3.1): choose the courses you teach, set a rate, and go. The tutor
/// still needs verification (separate step) before appearing in search.
class BecomeTutorScreen extends StatefulWidget {
  const BecomeTutorScreen({super.key});
  @override
  State<BecomeTutorScreen> createState() => _BecomeTutorScreenState();
}

class _BecomeTutorScreenState extends State<BecomeTutorScreen> {
  late final PeerApi _api = context.read<PeerApi>();

  List<Ref> _unis = [];
  List<Ref> _schools = [];
  List<Ref> _programs = [];
  List<Course> _courses = [];
  String? _uniId, _schoolId, _programId;
  final Set<String> _selectedCourses = {};

  final _rate = TextEditingController();
  final _hours = TextEditingController(text: '2');
  final _hourlyRate = TextEditingController();
  final _onlineRate = TextEditingController();
  final _bio = TextEditingController();

  bool _loading = true;
  String? _error;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _loadUnis();
  }

  @override
  void dispose() {
    _rate.dispose();
    _hours.dispose();
    _hourlyRate.dispose();
    _onlineRate.dispose();
    _bio.dispose();
    super.dispose();
  }

  Future<void> _loadUnis() async {
    setState(() { _loading = true; _error = null; });
    try {
      _unis = await _api.universities();
      if (_unis.length == 1) await _selectUni(_unis.first.id, notify: false);
    } catch (e) {
      _error = e.toString();
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _selectUni(String id, {bool notify = true}) async {
    _uniId = id;
    _schoolId = _programId = null;
    _programs = [];
    _courses = [];
    _selectedCourses.clear();
    _schools = await _api.schools(id);
    if (_schools.length == 1) await _selectSchool(_schools.first.id, notify: false);
    if (notify && mounted) setState(() {});
  }

  Future<void> _selectSchool(String id, {bool notify = true}) async {
    _schoolId = id;
    _programId = null;
    _courses = [];
    _selectedCourses.clear();
    _programs = await _api.programs(id);
    if (_programs.length == 1) await _selectProgram(_programs.first.id, notify: false);
    if (notify && mounted) setState(() {});
  }

  Future<void> _selectProgram(String id, {bool notify = true}) async {
    _programId = id;
    _selectedCourses.clear();
    _courses = await _api.courses(id);
    if (notify && mounted) setState(() {});
  }

  bool get _canSubmit => _uniId != null && _selectedCourses.isNotEmpty && !_submitting;

  Future<void> _submit() async {
    final auth = context.read<AuthService>();
    setState(() => _submitting = true);
    try {
      await _api.registerTutor(
        universityId: _uniId!,
        defaultRate: double.tryParse(_rate.text.trim()),
        defaultHours: int.tryParse(_hours.text.trim()),
        hourlyRate: double.tryParse(_hourlyRate.text.trim()),
        onlineRate: double.tryParse(_onlineRate.text.trim()),
        bio: _bio.text.trim(),
        courseIds: _selectedCourses.toList(),
      );
      await auth.refreshUser();
      if (mounted) {
        showOk(context, 'You’re a tutor now — submit verification to go live');
        Navigator.of(context).pop();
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
    return Scaffold(
      appBar: AppBar(title: const Text('Become a tutor')),
      body: _loading
          ? const LoadingView()
          : _error != null
              ? ErrorView(_error!, onRetry: _loadUnis)
              : _form(),
      bottomNavigationBar: SafeArea(
        minimum: const EdgeInsets.all(16),
        child: FilledButton(
          onPressed: _canSubmit ? _submit : null,
          child: _submitting
              ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
              : const Text('Create tutor profile'),
        ),
      ),
    );
  }

  Widget _form() {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        if (_unis.length > 1) ...[
          const SectionLabel('University'),
          _dropdown(_uniId, _unis.map((u) => (u.id, u.name)).toList(), (v) => _selectUni(v!)),
          const SizedBox(height: 16),
        ],
        if (_schools.length > 1) ...[
          const SectionLabel('School'),
          _dropdown(_schoolId, _schools.map((s) => (s.id, s.name)).toList(), (v) => _selectSchool(v!)),
          const SizedBox(height: 16),
        ],
        if (_programs.length > 1) ...[
          const SectionLabel('Program'),
          _dropdown(_programId, _programs.map((p) => (p.id, p.name)).toList(), (v) => _selectProgram(v!)),
          const SizedBox(height: 16),
        ],
        const SectionLabel('Courses you teach'),
        if (_courses.isEmpty)
          Text('Pick a program to choose courses.', style: TextStyle(color: AppColors.inkSoft))
        else
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final c in _courses)
              FilterChip(
                label: Text(c.code),
                selected: _selectedCourses.contains(c.id),
                onSelected: (sel) => setState(() => sel ? _selectedCourses.add(c.id) : _selectedCourses.remove(c.id)),
                showCheckmark: true,
                selectedColor: AppColors.teal.withValues(alpha: 0.16),
              ),
          ]),
        const SizedBox(height: 20),
        const SectionLabel('Your rate'),
        Row(children: [
          Expanded(
            child: TextField(
              controller: _rate,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: const InputDecoration(labelText: 'Rate', prefixText: 'K ', suffixText: '/ hr'),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: TextField(
              controller: _hours,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: const InputDecoration(labelText: 'Usual length', suffixText: 'hrs'),
            ),
          ),
        ]),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(
            child: TextField(
              controller: _hourlyRate,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: const InputDecoration(labelText: 'Hourly rate (optional)', prefixText: 'K ', suffixText: '/ hr'),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: TextField(
              controller: _onlineRate,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: const InputDecoration(labelText: 'Online rate (optional)', prefixText: 'K ', suffixText: '/ hr'),
            ),
          ),
        ]),
        const SizedBox(height: 20),
        const SectionLabel('About you'),
        TextField(
          controller: _bio,
          minLines: 3,
          maxLines: 5,
          decoration: const InputDecoration(hintText: 'What do you teach, and what makes your sessions good?'),
        ),
      ],
    );
  }

  Widget _dropdown(String? value, List<(String, String)> items, ValueChanged<String?> onChanged) {
    return DropdownButtonFormField<String>(
      initialValue: value,
      isExpanded: true,
      items: [for (final (id, name) in items) DropdownMenuItem(value: id, child: Text(name, overflow: TextOverflow.ellipsis))],
      onChanged: onChanged,
    );
  }
}
