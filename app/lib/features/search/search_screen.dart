import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import 'group_session_detail_screen.dart';
import 'tutor_detail_screen.dart';

/// Find tab: pick a course (the academic hierarchy auto-collapses when a level has a
/// single option) and browse tutors who teach it (FR-2.1 / FR-2.2).
class SearchScreen extends StatefulWidget {
  const SearchScreen({super.key});
  @override
  State<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends State<SearchScreen> {
  late final PeerApi _api = context.read<PeerApi>();

  static const _anyLocation = '__any__';

  List<Ref> _unis = [];
  List<Ref> _schools = [];
  List<Ref> _programs = [];
  List<Course> _courses = [];
  List<Ref> _locations = [];
  String? _uniId, _schoolId, _programId, _courseId, _locationId;
  bool _availableOnly = false;
  String _mode = 'any';
  String _experienceLevel = 'any';

  bool _loadingPicker = true;
  String? _pickerError;

  bool _searching = false;
  String? _searchError;
  Paged<TutorSummary>? _results;

  bool _showGroupSessions = false;
  bool _loadingGroupSessions = false;
  String? _groupSessionsError;
  Paged<GroupSessionSummary>? _groupSessionResults;

  @override
  void initState() {
    super.initState();
    _loadUnis();
  }

  Future<void> _loadUnis() async {
    setState(() {
      _loadingPicker = true;
      _pickerError = null;
    });
    try {
      _unis = await _api.universities();
      if (_unis.length == 1) {
        await _selectUni(_unis.first.id, notify: false);
      }
    } catch (e) {
      _pickerError = e.toString();
    } finally {
      if (mounted) setState(() => _loadingPicker = false);
    }
  }

  Future<void> _selectUni(String id, {bool notify = true}) async {
    _uniId = id;
    _schoolId = _programId = _courseId = null;
    _schools = _programs = [];
    _courses = [];
    _locationId = null;
    _results = null;
    _schools = await _api.schools(id);
    _locations = await _api.meetupLocations(id);
    if (_schools.length == 1) await _selectSchool(_schools.first.id, notify: false);
    if (_showGroupSessions) await _loadGroupSessions();
    if (notify && mounted) setState(() {});
  }

  Future<void> _selectSchool(String id, {bool notify = true}) async {
    _schoolId = id;
    _programId = _courseId = null;
    _programs = await _api.programs(id);
    _courses = [];
    _results = null;
    if (_programs.length == 1) await _selectProgram(_programs.first.id, notify: false);
    if (notify && mounted) setState(() {});
  }

  Future<void> _selectProgram(String id, {bool notify = true}) async {
    _programId = id;
    _courseId = null;
    _courses = await _api.courses(id);
    _results = null;
    if (notify && mounted) setState(() {});
  }

  Future<void> _selectCourse(String id) async {
    setState(() => _courseId = id);
    if (_showGroupSessions) {
      await _loadGroupSessions();
    } else {
      await _search();
    }
  }

  Future<void> _loadGroupSessions() async {
    setState(() {
      _loadingGroupSessions = true;
      _groupSessionsError = null;
    });
    try {
      _groupSessionResults = await _api.searchGroupSessions(courseId: _courseId, universityId: _uniId);
    } catch (e) {
      _groupSessionsError = e.toString();
    } finally {
      if (mounted) setState(() => _loadingGroupSessions = false);
    }
  }

  Future<void> _search() async {
    if (_courseId == null) return;
    setState(() {
      _searching = true;
      _searchError = null;
    });
    try {
      _results = await _api.searchTutors(
        courseId: _courseId,
        availableOnly: _availableOnly,
        meetupLocationId: _locationId,
        mode: _mode == 'any' ? null : _mode,
        experienceLevel: _experienceLevel == 'any' ? null : _experienceLevel,
      );
    } catch (e) {
      _searchError = e.toString();
    } finally {
      if (mounted) setState(() => _searching = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loadingPicker) return const LoadingView();
    if (_pickerError != null) return ErrorView(_pickerError!, onRetry: _loadUnis);

    return Column(
      children: [
        _pickerCard(),
        Expanded(child: _showGroupSessions ? _groupSessionsResultsArea() : _resultsArea()),
      ],
    );
  }

  Widget _pickerCard() {
    return Container(
      color: AppColors.card,
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: SegmentedButton<bool>(
              style: SegmentedButton.styleFrom(
                visualDensity: VisualDensity.compact,
                textStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
              ),
              segments: const [
                ButtonSegment(value: false, label: Text('Tutors')),
                ButtonSegment(value: true, label: Text('Group sessions')),
              ],
              selected: {_showGroupSessions},
              onSelectionChanged: (s) {
                setState(() => _showGroupSessions = s.first);
                if (_showGroupSessions) _loadGroupSessions();
              },
              showSelectedIcon: false,
            ),
          ),
          if (_unis.length > 1)
            _dropdown('University', _uniId, _unis.map((u) => (u.id, u.name)).toList(), (v) => _selectUni(v!)),
          if (_schools.length > 1)
            _dropdown('School', _schoolId, _schools.map((s) => (s.id, s.name)).toList(), (v) => _selectSchool(v!)),
          if (_programs.length > 1)
            _dropdown('Program', _programId, _programs.map((p) => (p.id, p.name)).toList(), (v) => _selectProgram(v!)),
          _dropdown('Course', _courseId, _courses.map((c) => (c.id, c.label)).toList(),
              _courses.isEmpty ? null : (v) => _selectCourse(v!)),
          if (_locations.isNotEmpty)
            _dropdown(
              'Meetup spot',
              _locationId ?? _anyLocation,
              [(_anyLocation, 'Any location'), ..._locations.map((l) => (l.id, l.name))],
              (v) {
                setState(() => _locationId = v == _anyLocation ? null : v);
                _search();
              },
            ),
          _dropdown(
            'Experience',
            _experienceLevel,
            const [
              ('any', 'Any experience'),
              ('new', 'New'),
              ('experienced', 'Experienced'),
              ('veteran', 'Veteran'),
              ('expert', 'Expert'),
              ('master_tutor', 'Master Tutor'),
            ],
            (v) {
              setState(() => _experienceLevel = v ?? 'any');
              _search();
            },
          ),
          const SizedBox(height: 6),
          Row(children: [
            const Text('Mode', style: TextStyle(fontSize: 13.5)),
            const Spacer(),
            SegmentedButton<String>(
              style: SegmentedButton.styleFrom(
                visualDensity: VisualDensity.compact,
                textStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
              ),
              segments: const [
                ButtonSegment(value: 'any', label: Text('Any')),
                ButtonSegment(value: 'in_person', label: Text('In-person')),
                ButtonSegment(value: 'online', label: Text('Online')),
              ],
              selected: {_mode},
              onSelectionChanged: (s) {
                setState(() => _mode = s.first);
                _search();
              },
              showSelectedIcon: false,
            ),
          ]),
          const SizedBox(height: 6),
          Row(children: [
            const Text('Available now only', style: TextStyle(fontSize: 13.5)),
            const Spacer(),
            Switch(
              value: _availableOnly,
              onChanged: (v) {
                setState(() => _availableOnly = v);
                _search();
              },
            ),
          ]),
        ],
      ),
    );
  }

  Widget _dropdown(String label, String? value, List<(String, String)> items,
      ValueChanged<String?>? onChanged) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: DropdownButtonFormField<String>(
        initialValue: value,
        isExpanded: true,
        decoration: InputDecoration(labelText: label, isDense: true),
        hint: Text('Select ${label.toLowerCase()}'),
        items: [for (final (id, name) in items) DropdownMenuItem(value: id, child: Text(name, overflow: TextOverflow.ellipsis))],
        onChanged: onChanged,
      ),
    );
  }

  Widget _resultsArea() {
    if (_courseId == null) {
      return const EmptyView(
          icon: Icons.search_rounded, title: 'Pick a course', message: 'Choose a course to see tutors who teach it.');
    }
    if (_searching) return const LoadingView();
    if (_searchError != null) return ErrorView(_searchError!, onRetry: _search);
    final items = _results?.items ?? [];
    if (items.isEmpty) {
      return const EmptyView(
          icon: Icons.person_search_rounded,
          title: 'No tutors yet',
          message: 'No verified tutors teach this course right now. Check back soon.');
    }
    return RefreshIndicator(
      onRefresh: _search,
      child: ListView.separated(
        padding: const EdgeInsets.all(16),
        itemCount: items.length,
        itemBuilder: (_, i) => _TutorCard(
          tutor: items[i],
          onTap: () => Navigator.of(context).push(MaterialPageRoute(
            builder: (_) => TutorDetailScreen(tutorId: items[i].id, courseId: _courseId!),
          )),
        ),
        separatorBuilder: (_, _) => const SizedBox(height: 12),
      ),
    );
  }

  Widget _groupSessionsResultsArea() {
    if (_loadingGroupSessions) return const LoadingView();
    if (_groupSessionsError != null) return ErrorView(_groupSessionsError!, onRetry: _loadGroupSessions);
    final items = _groupSessionResults?.items ?? [];
    if (items.isEmpty) {
      return const EmptyView(
          icon: Icons.groups_rounded,
          title: 'No group sessions yet',
          message: 'Check back soon, or pick a course above to narrow the list.');
    }
    return RefreshIndicator(
      onRefresh: _loadGroupSessions,
      child: ListView.separated(
        padding: const EdgeInsets.all(16),
        itemCount: items.length,
        itemBuilder: (_, i) => _GroupSessionCard(
          session: items[i],
          onTap: () async {
            await Navigator.of(context).push(MaterialPageRoute(
              builder: (_) => GroupSessionDetailScreen(groupSessionId: items[i].id),
            ));
            _loadGroupSessions();
          },
        ),
        separatorBuilder: (_, _) => const SizedBox(height: 12),
      ),
    );
  }
}

class _TutorCard extends StatelessWidget {
  const _TutorCard({required this.tutor, required this.onTap});
  final TutorSummary tutor;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(children: [
            InitialsAvatar(tutor.name, radius: 24),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Expanded(child: Text(tutor.name, style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700))),
                  if (tutor.occupied) const StatusPill('in_progress'),
                ]),
                const SizedBox(height: 4),
                Row(children: [
                  Icon(Icons.star_rounded, size: 17, color: AppColors.honey),
                  const SizedBox(width: 3),
                  Text(tutor.reviewCount == 0 ? 'New' : tutor.averageRating.toStringAsFixed(1),
                      style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5)),
                  if (tutor.reviewCount > 0)
                    Text('  (${tutor.reviewCount})', style: TextStyle(color: AppColors.inkSoft, fontSize: 13)),
                  const Spacer(),
                  if (tutor.defaultRate != null)
                    Text(
                        tutor.defaultHours != null
                            ? 'K${tutor.defaultRate!.toStringAsFixed(0)} • ${tutor.defaultHours}h session'
                            : 'K${tutor.defaultRate!.toStringAsFixed(0)}',
                        style: TextStyle(fontWeight: FontWeight.w700, color: AppColors.tealDark)),
                ]),
                const SizedBox(height: 4),
                ExperienceBadge(
                  experienceLevel: tutor.experienceLevel,
                  completedSessionCount: tutor.completedSessionCount,
                ),
                if (tutor.onlineRate != null) ...[
                  const SizedBox(height: 4),
                  Text('K${tutor.onlineRate!.toStringAsFixed(0)} online',
                      style: TextStyle(color: AppColors.inkSoft, fontSize: 12, fontWeight: FontWeight.w600)),
                ],
                if (tutor.defaultRate != null && tutor.preferredMeetupLocation != null) ...[
                  const SizedBox(height: 4),
                  Row(children: [
                    Icon(Icons.place_rounded, size: 14, color: AppColors.inkSoft),
                    const SizedBox(width: 3),
                    Text(tutor.preferredMeetupLocation!.name,
                        style: TextStyle(color: AppColors.inkSoft, fontSize: 12, fontWeight: FontWeight.w600)),
                  ]),
                ],
                if (tutor.bio != null && tutor.bio!.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  Text(tutor.bio!, maxLines: 2, overflow: TextOverflow.ellipsis,
                      style: TextStyle(color: AppColors.inkSoft, fontSize: 13, height: 1.35)),
                ],
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}

class _GroupSessionCard extends StatelessWidget {
  const _GroupSessionCard({required this.session, required this.onTap});
  final GroupSessionSummary session;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(child: Text(session.title, style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700))),
              StatusPill(session.status),
            ]),
            const SizedBox(height: 4),
            Text('${session.tutor.name} · ${session.course.code}', style: TextStyle(color: AppColors.inkSoft, fontSize: 13)),
            const SizedBox(height: 6),
            Row(children: [
              Icon(Icons.event_rounded, size: 15, color: AppColors.inkSoft),
              const SizedBox(width: 4),
              Text(DateFormat.MMMd().add_jm().format(session.scheduledStartAt), style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5)),
              const Spacer(),
              Text('K${session.pricePerStudent.toStringAsFixed(0)}/seat',
                  style: TextStyle(fontWeight: FontWeight.w700, color: AppColors.tealDark)),
            ]),
            const SizedBox(height: 4),
            Text('${session.seatsTaken}/${session.maxSeats} seats taken', style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5)),
          ]),
        ),
      ),
    );
  }
}
