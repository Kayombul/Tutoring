import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../../auth/auth_service.dart';
import '../onboarding/coach_keys.dart';
import '../onboarding/coachmark.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';

/// Become a tutor (FR-3.1): choose the courses you teach, set a rate, and go. The tutor
/// still needs verification (separate step) before appearing in search.
///
/// University/School/Program pickers are gone (single-campus launch — the university is
/// resolved silently; program was never actually stored on a tutor profile, it only ever
/// existed to narrow the course dropdown, which course autocomplete no longer needs). See
/// documentation/specs/2026-07-28-input-experience-redesign-design.md.
class BecomeTutorScreen extends StatefulWidget {
  const BecomeTutorScreen({super.key});
  @override
  State<BecomeTutorScreen> createState() => _BecomeTutorScreenState();
}

class _BecomeTutorScreenState extends State<BecomeTutorScreen> {
  late final PeerApi _api = context.read<PeerApi>();

  List<Ref> _locations = [];
  String? _uniId, _locationId;
  int? _yearOfStudy;
  final Map<String, String> _selectedCourses = {}; // id -> label
  int _courseFieldGen = 0;

  final _rate = TextEditingController();
  final _hours = TextEditingController(text: '2');
  final _onlineRate = TextEditingController();
  final _bio = TextEditingController();

  bool _loading = true;
  String? _error;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      unawaited(Coachmarks.showOnce(context, id: 'become_tutor', steps: [
        CoachStep(
          key: CoachKeys.tutorCourses,
          title: 'Type the code with the name',
          body: 'Write it the way it appears on your timetable — "CS460 - Internet Technology". '
              'If the course is not listed yet, typing it adds it, and students searching that '
              'code will find you.',
        ),
      ]));
    });
    _load();
  }

  @override
  void dispose() {
    _rate.dispose();
    _hours.dispose();
    _onlineRate.dispose();
    _bio.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final unis = await _api.universities();
      _uniId = unis.isNotEmpty ? unis.first.id : null;
      if (_uniId != null) _locations = await _api.meetupLocations(_uniId!);
    } catch (e) {
      _error = e.toString();
    } finally {
      if (mounted) setState(() => _loading = false);
    }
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
        onlineRate: double.tryParse(_onlineRate.text.trim()),
        preferredMeetupLocationId: _locationId,
        bio: _bio.text.trim(),
        courseIds: _selectedCourses.keys.toList(),
        yearOfStudy: _yearOfStudy,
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
              ? ErrorView(_error!, onRetry: _load)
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
        KeyedSubtree(key: CoachKeys.tutorCourses, child: const SectionLabel('Courses you teach')),
        if (_selectedCourses.isNotEmpty) ...[
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final entry in _selectedCourses.entries)
              InputChip(
                label: Text(entry.value),
                onDeleted: () => setState(() => _selectedCourses.remove(entry.key)),
              ),
          ]),
          const SizedBox(height: 10),
        ],
        AutocompleteField(
          key: ValueKey(_courseFieldGen),
          label: 'Add a course',
          placeholder: 'e.g. CS110 - Programming I',
          suggest: _api.suggestCourses,
          resolve: _api.resolveCourse,
          onResolved: (item) => setState(() {
            _selectedCourses[item.id] = item.label;
            _courseFieldGen++;
          }),
        ),
        const SizedBox(height: 20),
        const SectionLabel('Year you primarily teach at'),
        _yearDropdown(_yearOfStudy, (v) => setState(() => _yearOfStudy = v)),
        const SizedBox(height: 20),
        const SectionLabel('Pricing'),
        Row(children: [
          Expanded(
            child: TextField(
              controller: _rate,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: const InputDecoration(labelText: 'In-person session price', prefixText: 'K '),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: TextField(
              controller: _hours,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: const InputDecoration(labelText: 'Typical session length', suffixText: 'hrs'),
            ),
          ),
        ]),
        const SizedBox(height: 12),
        TextField(
          controller: _onlineRate,
          keyboardType: TextInputType.number,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
          decoration: const InputDecoration(labelText: 'Online session price (optional)', prefixText: 'K '),
        ),
        if (_locations.isNotEmpty) ...[
          const SizedBox(height: 20),
          const SectionLabel('Preferred meetup spot (optional)'),
          _dropdown(_locationId, _locations.map((l) => (l.id, l.name)).toList(), (v) => setState(() => _locationId = v)),
        ],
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

  Widget _yearDropdown(int? value, ValueChanged<int?> onChanged) {
    const labels = {1: '1st year', 2: '2nd year', 3: '3rd year', 4: '4th year', 5: '5th year'};
    return DropdownButtonFormField<int>(
      initialValue: value,
      isExpanded: true,
      hint: const Text('Select year (optional)'),
      items: [for (final e in labels.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
      onChanged: onChanged,
    );
  }
}
