import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';

/// Edit what and how you teach, after signing up (URGENT_BUGS item 5).
///
/// Courses were previously set once, at tutor registration, and then frozen — a tutor who
/// picked the wrong course code, dropped a course, or started teaching a new one had no way
/// to say so. The API could always do this (`PUT /me/tutor-profile/specializations` and
/// `PUT /me/tutor-profile`); nothing in the app ever called either. This screen is that
/// missing caller.
///
/// The rate/bio fields are here for the same reason and not as scope creep: they were
/// frozen at signup by the same omission, and they live behind the same two endpoints.
class EditTeachingScreen extends StatefulWidget {
  const EditTeachingScreen({super.key});
  @override
  State<EditTeachingScreen> createState() => _EditTeachingScreenState();
}

class _EditTeachingScreenState extends State<EditTeachingScreen> {
  late final PeerApi _api = context.read<PeerApi>();

  /// id -> display label, mirroring BecomeTutorScreen's picker.
  final Map<String, String> _courses = {};
  List<Ref> _locations = [];
  String? _locationId;
  int? _yearOfStudy;

  final _rate = TextEditingController();
  final _hours = TextEditingController();
  final _onlineRate = TextEditingController();
  final _bio = TextEditingController();

  /// Bumped to force a fresh AutocompleteField after a pick, so the text clears.
  int _courseFieldGen = 0;

  bool _loading = true;
  String? _error;
  bool _saving = false;

  /// The set as it arrived, so Save can skip the specializations call when untouched.
  Set<String> _initialCourseIds = {};

  @override
  void initState() {
    super.initState();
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
      final profile = await _api.myTutorProfile();
      _courses
        ..clear()
        ..addEntries(profile.specializations.map((c) => MapEntry(c.id, '${c.code} · ${c.title}')));
      _initialCourseIds = _courses.keys.toSet();
      _rate.text = profile.defaultRate?.toStringAsFixed(0) ?? '';
      _hours.text = profile.defaultHours?.toString() ?? '';
      _onlineRate.text = profile.onlineRate?.toStringAsFixed(0) ?? '';
      _bio.text = profile.bio ?? '';
      _yearOfStudy = profile.yearOfStudy;
      _locationId = profile.preferredMeetupLocation?.id;
      if (profile.university != null) {
        _locations = await _api.meetupLocations(profile.university!.id);
      }
    } catch (e) {
      _error = e.toString();
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  bool get _coursesChanged =>
      _courses.keys.toSet().length != _initialCourseIds.length ||
      !_courses.keys.toSet().containsAll(_initialCourseIds);

  Future<void> _save() async {
    // Guarded here as well as server-side: saving an empty set would remove the tutor from
    // search, the matching-requests feed and group-session creation all at once, and the
    // tutor would have no way to tell that is what happened.
    if (_courses.isEmpty) {
      showError(context, 'Keep at least one course — students find you by what you teach.');
      return;
    }
    setState(() => _saving = true);
    try {
      // Two endpoints, so two calls. Courses first: it is the one the tutor came here for,
      // and if the details call fails afterwards the course change has still landed.
      if (_coursesChanged) {
        await _api.setSpecializations(_courses.keys.toList());
        _initialCourseIds = _courses.keys.toSet();
      }
      await _api.updateTutorProfile(
        defaultRate: double.tryParse(_rate.text.trim()),
        defaultHours: int.tryParse(_hours.text.trim()),
        onlineRate: double.tryParse(_onlineRate.text.trim()),
        preferredMeetupLocationId: _locationId,
        bio: _bio.text.trim(),
        yearOfStudy: _yearOfStudy,
      );
      if (mounted) {
        showOk(context, 'Teaching details updated');
        Navigator.of(context).pop(true);
      }
    } catch (e) {
      if (mounted) {
        showError(context, e);
        setState(() => _saving = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Courses & rates')),
      body: _loading
          ? const LoadingView()
          : _error != null
              ? ErrorView(_error!, onRetry: _load)
              : _form(),
      bottomNavigationBar: _loading || _error != null
          ? null
          : SafeArea(
              minimum: const EdgeInsets.all(16),
              child: FilledButton(
                onPressed: _saving ? null : _save,
                child: _saving
                    ? const SizedBox(
                        height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
                    : const Text('Save changes'),
              ),
            ),
    );
  }

  Widget _form() {
    return ListView(
      // Bottom padding clears the pinned Save button plus the keyboard, so the bio field
      // stays visible while it is being typed into.
      padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + MediaQuery.viewInsetsOf(context).bottom),
      children: [
        const SectionLabel('Courses you teach'),
        if (_courses.isEmpty)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Text('You teach no courses right now — students can’t find you until you add one.',
                style: TextStyle(color: AppColors.danger, fontSize: 13)),
          )
        else ...[
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final entry in _courses.entries)
              InputChip(
                label: Text(entry.value),
                onDeleted: () => setState(() => _courses.remove(entry.key)),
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
            _courses[item.id] = item.label;
            _courseFieldGen++;
          }),
        ),
        const SizedBox(height: 20),
        const SectionLabel('Year you primarily teach at'),
        DropdownButtonFormField<int>(
          initialValue: _yearOfStudy,
          isExpanded: true,
          hint: const Text('Select year (optional)'),
          items: const [
            DropdownMenuItem(value: 1, child: Text('1st year')),
            DropdownMenuItem(value: 2, child: Text('2nd year')),
            DropdownMenuItem(value: 3, child: Text('3rd year')),
            DropdownMenuItem(value: 4, child: Text('4th year')),
            DropdownMenuItem(value: 5, child: Text('5th year')),
          ],
          onChanged: (v) => setState(() => _yearOfStudy = v),
        ),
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
          const SectionLabel('Preferred meetup spot'),
          DropdownButtonFormField<String>(
            initialValue: _locationId,
            isExpanded: true,
            items: [
              for (final l in _locations)
                DropdownMenuItem(value: l.id, child: Text(l.name, overflow: TextOverflow.ellipsis)),
            ],
            onChanged: (v) => setState(() => _locationId = v),
          ),
        ],
        const SizedBox(height: 20),
        const SectionLabel('About you'),
        TextField(
          controller: _bio,
          minLines: 3,
          maxLines: 5,
          maxLength: 1000,
          decoration: const InputDecoration(hintText: 'What do you teach, and what makes your sessions good?'),
        ),
      ],
    );
  }
}
