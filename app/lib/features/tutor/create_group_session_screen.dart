import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';

/// Create a group tutoring session (V1). Course choices are restricted to courses the
/// signed-in tutor already teaches (their own tutor_specialization list) — passed in from
/// the caller rather than re-fetched here, since MyTutorProfile already has it.
class CreateGroupSessionScreen extends StatefulWidget {
  const CreateGroupSessionScreen({super.key, required this.courses, required this.universityId});
  final List<Course> courses;
  final String universityId;

  @override
  State<CreateGroupSessionScreen> createState() => _CreateGroupSessionScreenState();
}

class _CreateGroupSessionScreenState extends State<CreateGroupSessionScreen> {
  late final PeerApi _api = context.read<PeerApi>();

  String? _courseId;
  final _title = TextEditingController();
  final _description = TextEditingController();
  String _mode = 'online';
  List<Ref> _locations = [];
  String? _locationId;
  DateTime? _date;
  TimeOfDay? _time;
  final _duration = TextEditingController(text: '60');
  final _price = TextEditingController();
  final _maxSeats = TextEditingController(text: '10');

  bool _loadingLocations = true;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _loadLocations();
  }

  Future<void> _loadLocations() async {
    try {
      _locations = await _api.meetupLocations(widget.universityId);
    } finally {
      if (mounted) setState(() => _loadingLocations = false);
    }
  }

  @override
  void dispose() {
    _title.dispose();
    _description.dispose();
    _duration.dispose();
    _price.dispose();
    _maxSeats.dispose();
    super.dispose();
  }

  /// Mirrors CreateGroupSessionDto: 15 minutes to 7 hours. Checked here too so a typo is
  /// caught before the round trip, rather than coming back as a validation error.
  static const int _minDurationMinutes = 15;
  static const int _maxDurationMinutes = 420;

  int? get _durationMinutes => int.tryParse(_duration.text.trim());

  bool get _durationValid {
    final d = _durationMinutes;
    return d != null && d >= _minDurationMinutes && d <= _maxDurationMinutes;
  }

  DateTime? get _startAt => (_date == null || _time == null)
      ? null
      : DateTime(_date!.year, _date!.month, _date!.day, _time!.hour, _time!.minute);

  /// The date picker blocks past days, but the time picker does not know which day was
  /// chosen — so picking today and a time already gone produced a session that was
  /// 'in_progress' the moment it was created and could never be joined.
  bool get _startInFuture {
    final s = _startAt;
    return s != null && s.isAfter(DateTime.now());
  }

  bool get _canSubmit =>
      !_submitting &&
      _courseId != null &&
      _title.text.trim().isNotEmpty &&
      _date != null &&
      _time != null &&
      _startInFuture &&
      _durationValid &&
      (_mode == 'online' || _locationId != null);

  Future<void> _pickDate() async {
    final now = DateTime.now();
    final picked = await showDatePicker(
        context: context, initialDate: now, firstDate: now, lastDate: now.add(const Duration(days: 365)));
    if (picked != null) setState(() => _date = picked);
  }

  Future<void> _pickTime() async {
    final picked = await showTimePicker(context: context, initialTime: TimeOfDay.now());
    if (picked != null) setState(() => _time = picked);
  }

  Future<void> _submit() async {
    final start = _startAt!;
    setState(() => _submitting = true);
    try {
      await _api.createGroupSession(
        courseId: _courseId!,
        title: _title.text.trim(),
        description: _description.text.trim(),
        mode: _mode,
        meetupLocationId: _mode == 'in_person' ? _locationId : null,
        scheduledStartAt: start,
        durationMinutes: _durationMinutes!,
        pricePerStudent: double.parse(_price.text.trim()),
        maxSeats: int.parse(_maxSeats.text.trim()),
      );
      if (mounted) {
        showOk(context, 'Group session created');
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
    return Scaffold(
      appBar: AppBar(title: const Text('Create group session')),
      body: _loadingLocations
          ? const LoadingView()
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                const SectionLabel('Course'),
                DropdownButtonFormField<String>(
                  initialValue: _courseId,
                  isExpanded: true,
                  hint: const Text('Select course'),
                  items: [
                    for (final c in widget.courses) DropdownMenuItem(value: c.id, child: Text(c.label, overflow: TextOverflow.ellipsis)),
                  ],
                  onChanged: (v) => setState(() => _courseId = v),
                ),
                const SizedBox(height: 16),
                const SectionLabel('Title'),
                TextField(controller: _title, decoration: const InputDecoration(hintText: 'e.g. Calculus Revision')),
                const SizedBox(height: 16),
                const SectionLabel('Description (optional)'),
                TextField(controller: _description, minLines: 2, maxLines: 4),
                const SizedBox(height: 16),
                const SectionLabel('Mode'),
                SegmentedButton<String>(
                  segments: const [
                    ButtonSegment(value: 'online', label: Text('Online')),
                    ButtonSegment(value: 'in_person', label: Text('In-person')),
                  ],
                  selected: {_mode},
                  onSelectionChanged: (s) => setState(() => _mode = s.first),
                  showSelectedIcon: false,
                ),
                if (_mode == 'in_person' && _locations.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  DropdownButtonFormField<String>(
                    initialValue: _locationId,
                    isExpanded: true,
                    decoration: const InputDecoration(labelText: 'Meetup spot'),
                    items: [for (final l in _locations) DropdownMenuItem(value: l.id, child: Text(l.name))],
                    onChanged: (v) => setState(() => _locationId = v),
                  ),
                ],
                const SizedBox(height: 16),
                const SectionLabel('Date & time'),
                Row(children: [
                  Expanded(
                    child: OutlinedButton(
                      onPressed: _pickDate,
                      child: Text(_date == null ? 'Pick date' : '${_date!.year}-${_date!.month}-${_date!.day}'),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: OutlinedButton(
                      onPressed: _pickTime,
                      child: Text(_time == null ? 'Pick time' : _time!.format(context)),
                    ),
                  ),
                ]),
                if (_date != null && _time != null && !_startInFuture) ...[
                  const SizedBox(height: 8),
                  Text(
                    'That time has already passed — pick a later one.',
                    style: TextStyle(color: AppColors.danger, fontSize: 13),
                  ),
                ],
                const SizedBox(height: 16),
                Row(children: [
                  Expanded(
                    child: TextField(
                      controller: _duration,
                      keyboardType: TextInputType.number,
                      inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                      onChanged: (_) => setState(() {}),
                      decoration: InputDecoration(
                        labelText: 'Duration',
                        suffixText: 'min',
                        errorText: _duration.text.trim().isEmpty || _durationValid
                            ? null
                            : 'Between $_minDurationMinutes min and 7 hours',
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: TextField(
                      controller: _maxSeats,
                      keyboardType: TextInputType.number,
                      inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                      decoration: const InputDecoration(labelText: 'Max seats'),
                    ),
                  ),
                ]),
                const SizedBox(height: 12),
                TextField(
                  controller: _price,
                  keyboardType: TextInputType.number,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  decoration: const InputDecoration(labelText: 'Price per student', prefixText: 'K '),
                ),
              ],
            ),
      bottomNavigationBar: SafeArea(
        minimum: const EdgeInsets.all(16),
        child: FilledButton(
          onPressed: _canSubmit ? _submit : null,
          child: _submitting
              ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
              : const Text('Create session'),
        ),
      ),
    );
  }
}
