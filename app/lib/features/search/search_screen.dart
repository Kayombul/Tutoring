import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../onboarding/coach_keys.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import 'group_session_detail_screen.dart';
import 'request_detail_screen.dart';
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

  List<Ref> _locations = [];
  String? _uniId, _courseId, _courseLabel, _locationId;
  bool _availableOnly = false;
  String _mode = 'any';
  String _experienceLevel = 'any';
  bool _filtersExpanded = false;

  /// Share of the viewport the course/filter card may occupy before it starts scrolling
  /// inside itself. Collapsed it is far shorter than this and the cap never binds; it only
  /// takes effect with the filter panel open on a short viewport — a small phone, or any
  /// phone with the keyboard up, which is exactly the case that overflowed.
  double get _pickerMaxHeightFraction => _filtersExpanded ? 0.7 : 1.0;
  final int _courseFieldGen = 0;

  bool get _hasActiveFilters =>
      _locationId != null || _experienceLevel != 'any' || _mode != 'any' || _availableOnly;

  bool _loadingPicker = true;
  String? _pickerError;

  bool _searching = false;
  String? _searchError;
  Paged<TutorSummary>? _results;

  bool _showGroupSessions = false;
  bool _loadingGroupSessions = false;
  String? _groupSessionsError;
  Paged<GroupSessionSummary>? _groupSessionResults;

  Future<StudentDashboard>? _dashboardFuture;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loadingPicker = true;
      _pickerError = null;
    });
    try {
      final unis = await _api.universities();
      _uniId = unis.isNotEmpty ? unis.first.id : null;
      if (_uniId != null) _locations = await _api.meetupLocations(_uniId!);
    } catch (e) {
      _pickerError = e.toString();
    } finally {
      if (mounted) setState(() => _loadingPicker = false);
    }
  }

  Future<void> _selectCourse(String id, String label) async {
    setState(() {
      _courseId = id;
      _courseLabel = label;
    });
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
    if (_pickerError != null) return ErrorView(_pickerError!, onRetry: _load);

    // The picker card is a non-flex child, so a Column hands it unbounded height and it
    // overflows rather than shrinking. With the keyboard up and the filters expanded it
    // is taller than the whole remaining viewport, so bound it explicitly and let it
    // scroll inside that bound instead of clipping content the user can't reach.
    //
    // The bound is a *fraction* of the viewport, not all of it. Bounding it at the full
    // height stops the overflow but replaces it with a quieter failure: the picker takes
    // everything, Expanded below resolves to zero, and the user gets a search screen
    // showing no results and no explanation. Reserving a share for the results keeps the
    // thing being searched for on screen, which is the point of the screen.
    return LayoutBuilder(
      builder: (context, constraints) {
        final pickerMaxHeight = constraints.maxHeight * _pickerMaxHeightFraction;
        return Column(
          children: [
            ConstrainedBox(
              constraints: BoxConstraints(maxHeight: pickerMaxHeight),
              // Keeps the focused field scrolled into view as the keyboard opens.
              child: SingleChildScrollView(
                padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom > 0 ? 8 : 0),
                child: _pickerCard(),
              ),
            ),
            Expanded(child: _showGroupSessions ? _groupSessionsResultsArea() : _resultsArea()),
          ],
        );
      },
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
          Padding(
            key: CoachKeys.courseField,
            padding: const EdgeInsets.only(bottom: 4),
            child: AutocompleteField(
              key: ValueKey(_courseFieldGen),
              label: 'Course',
              placeholder: 'e.g. CS110 - Programming I',
              initialText: _courseLabel,
              suggest: _api.suggestCourses,
              // No `resolve` here deliberately — a search filter must never create a new
              // catalog entry just because the typed text doesn't match anything; it
              // should only ever act on an explicitly-picked suggestion.
              onResolved: (item) => _selectCourse(item.id, item.label),
            ),
          ),
          const SizedBox(height: 4),
          Row(key: CoachKeys.filters, children: [
            Expanded(
              child: OutlinedButton.icon(
                onPressed: () => setState(() => _filtersExpanded = !_filtersExpanded),
                style: OutlinedButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                  backgroundColor:
                      _filtersExpanded || _hasActiveFilters ? AppColors.tealDark.withValues(alpha: 0.12) : null,
                ),
                icon: Icon(_filtersExpanded ? Icons.expand_less_rounded : Icons.tune_rounded, size: 18),
                label: Text(_hasActiveFilters ? 'Filters •' : 'Filters'),
              ),
            ),
          ]),
          if (_filtersExpanded) ...[
            const SizedBox(height: 10),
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
            const SizedBox(height: 4),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: () => setState(() => _filtersExpanded = false),
                child: const Text('Done'),
              ),
            ),
          ],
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

  void _loadDashboard() {
    setState(() {
      _dashboardFuture = _api.studentDashboard();
    });
  }

  Widget _resultsArea() {
    if (_courseId == null) {
      _dashboardFuture ??= _api.studentDashboard();
      return _StudentDashboard(future: _dashboardFuture!, onRefresh: _loadDashboard);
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
        // Extra room at the bottom for the "post a request" FAB the shell floats over this
        // tab — without it the last card sits permanently underneath and can't be tapped.
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 88),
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
        // Extra room at the bottom for the "post a request" FAB the shell floats over this
        // tab — without it the last card sits permanently underneath and can't be tapped.
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 88),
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
    final api = context.read<PeerApi>();
    return Card(
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(children: [
            InitialsAvatar(
              tutor.name,
              radius: 24,
              avatarLoader: () => api.fetchUserAvatarBytes(tutor.id),
              avatarKey: tutor.id,
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Flexible(child: Text(tutor.name, style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700), overflow: TextOverflow.ellipsis)),
                  if (tutor.hasProBadge) const ProBadge(),
                  const Spacer(),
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

/// Featured-carousel version of a tutor card, for the dashboard's "Recommended tutors"
/// row only — the main search-results list keeps using `_TutorCard` unchanged.
class _RecommendedTutorCard extends StatelessWidget {
  const _RecommendedTutorCard({required this.tutor});
  final TutorSummary tutor;

  @override
  Widget build(BuildContext context) {
    final api = context.read<PeerApi>();
    final course = tutor.course;
    return _CarouselCardFrame(
      avatar: InitialsAvatar(
        tutor.name,
        radius: 26,
        avatarLoader: () => api.fetchUserAvatarBytes(tutor.id),
        avatarKey: tutor.id,
      ),
      badgeIcon: Icons.school_rounded,
      title: Text(tutor.name,
          maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
      // Names the course this recommendation is anchored to (the student's own recent
      // search history, or — cold start — the tutor's own first specialization), rather
      // than just the university, so the card explains *why* this tutor showed up here.
      subtitle: course != null ? course.label : (tutor.university?.name ?? 'PeerTute tutor'),
      footer: Row(children: [
        _CarouselStat(
          icon: Icons.star_rounded,
          text: tutor.reviewCount == 0 ? 'New' : tutor.averageRating.toStringAsFixed(1),
          color: AppColors.honey,
        ),
        const Spacer(),
        if (tutor.defaultRate != null)
          _CarouselStat(
            icon: Icons.payments_rounded,
            text: 'K${tutor.defaultRate!.toStringAsFixed(0)}',
            color: AppColors.tealDark,
          ),
      ]),
      onTap: course == null
          ? () {}
          : () => Navigator.of(context).push(MaterialPageRoute(
                builder: (_) => TutorDetailScreen(tutorId: tutor.id, courseId: course.id),
              )),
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

class _StudentDashboard extends StatelessWidget {
  const _StudentDashboard({required this.future, required this.onRefresh});
  final Future<StudentDashboard> future;
  final VoidCallback onRefresh;

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<StudentDashboard>(
      future: future,
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) return const LoadingView();
        if (snap.hasError) return ErrorView(snap.error.toString(), onRetry: onRefresh);
        final d = snap.data!;
        return RefreshIndicator(
          onRefresh: () async => onRefresh(),
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              _SectionHeader('My requests'),
              const _MyRequestsCard(),
              const SizedBox(height: 20),
              if (d.upcomingGroupSessions.isNotEmpty) ...[
                _SectionHeader('Upcoming group sessions'),
                for (final s in d.upcomingGroupSessions) _GroupSessionCard(session: s, onTap: () {}),
                const SizedBox(height: 20),
              ],
              if (d.recommendedTutors.isNotEmpty) ...[
                _SectionHeader('Recommended tutors'),
                _CardCarousel(
                  itemCount: d.recommendedTutors.length,
                  itemBuilder: (_, i) => _RecommendedTutorCard(tutor: d.recommendedTutors[i]),
                ),
                const SizedBox(height: 20),
              ],
              if (d.trendingCourses.isNotEmpty) ...[
                _SectionHeader('Trending courses'),
                Wrap(
                  spacing: 8,
                  children: [for (final tc in d.trendingCourses) Chip(label: Text('${tc.course.shortLabel} · ${tc.sessionCount}'))],
                ),
                const SizedBox(height: 20),
              ],
              if (d.testimonials.isNotEmpty) ...[
                _SectionHeader('Success stories'),
                for (final t in d.testimonials)
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('★' * t.rating),
                          const SizedBox(height: 4),
                          Text(t.comment),
                          const SizedBox(height: 4),
                          Text('— ${t.tutorName}${t.courseTitle != null ? ' · ${t.courseTitle}' : ''}', style: Theme.of(context).textTheme.bodySmall),
                        ],
                      ),
                    ),
                  ),
              ],
            ],
          ),
        );
      },
    );
  }
}

/// Shared frame for a horizontally-scrollable "featured" card: a circular avatar/icon
/// straddles the card's top edge (half above, half overlapping the content), with a
/// small badge stamped on its corner — the layout language from the design reference
/// for the dashboard's "My requests" and "Recommended tutors" carousels. Kept separate
/// from `_TutorCard` (the main search-results list), which is unaffected by this.
class _CarouselCardFrame extends StatelessWidget {
  const _CarouselCardFrame({
    required this.avatar,
    required this.badgeIcon,
    required this.title,
    required this.subtitle,
    required this.footer,
    required this.onTap,
  });

  final Widget avatar;
  final IconData badgeIcon;
  final Widget title;
  final String subtitle;
  final Widget footer;
  final VoidCallback onTap;

  static const double _avatarRadius = 26;
  static const double _cardWidth = 220;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: _cardWidth,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          Card(
            margin: const EdgeInsets.only(top: _avatarRadius),
            child: InkWell(
              borderRadius: BorderRadius.circular(16),
              onTap: onTap,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(14, _avatarRadius + 10, 14, 14),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    title,
                    const SizedBox(height: 3),
                    Text(subtitle,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5)),
                    const SizedBox(height: 10),
                    footer,
                  ],
                ),
              ),
            ),
          ),
          Positioned(
            top: 0,
            left: 14,
            child: Stack(
              clipBehavior: Clip.none,
              children: [
                avatar,
                Positioned(
                  right: -2,
                  bottom: -2,
                  child: Container(
                    padding: const EdgeInsets.all(3),
                    decoration: BoxDecoration(
                      color: AppColors.card,
                      shape: BoxShape.circle,
                      border: Border.all(color: AppColors.surface, width: 2),
                    ),
                    child: Icon(badgeIcon, size: 12, color: AppColors.teal),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Horizontal carousel of equal-height cards for the student dashboard.
///
/// Sizes itself to the tallest card instead of taking a hardcoded height: the cards are
/// text-driven, so a fixed height overflows by a few pixels the moment the device's font
/// scale or font metrics differ from the ones the design was drawn against — which is
/// what happened on real hardware. IntrinsicHeight costs an extra layout pass, which is
/// fine for the handful of items a dashboard carousel ever holds.
class _CardCarousel extends StatelessWidget {
  const _CardCarousel({required this.itemCount, required this.itemBuilder});
  final int itemCount;
  final Widget Function(BuildContext context, int index) itemBuilder;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      clipBehavior: Clip.none,
      child: IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (var i = 0; i < itemCount; i++) ...[
              if (i > 0) const SizedBox(width: 12),
              itemBuilder(context, i),
            ],
          ],
        ),
      ),
    );
  }
}

/// A stat pair for a `_CarouselCardFrame` footer, e.g. a star rating or a price.
class _CarouselStat extends StatelessWidget {
  const _CarouselStat({required this.icon, required this.text, required this.color});
  final IconData icon;
  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Row(mainAxisSize: MainAxisSize.min, children: [
      Icon(icon, size: 15, color: color),
      const SizedBox(width: 3),
      Text(text, style: TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5, color: color)),
    ]);
  }
}

class _SectionHeader extends StatelessWidget {
  const _SectionHeader(this.title);
  final String title;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Text(title, style: Theme.of(context).textTheme.titleMedium),
      );
}

/// Card showing the student's own tutoring requests (open + closed) with interested-tutor
/// counts. Posting a new one is the Find tab's floating action button (AppShell), not
/// this card — see AppShell._findTabRefreshKey for how this card picks up a newly
/// created request despite living outside the FAB's own widget subtree.
class _MyRequestsCard extends StatefulWidget {
  const _MyRequestsCard();
  @override
  State<_MyRequestsCard> createState() => _MyRequestsCardState();
}

class _MyRequestsCardState extends State<_MyRequestsCard> {
  late final PeerApi _api = context.read<PeerApi>();
  Future<Paged<TutoringRequest>>? _future;

  @override
  void initState() {
    super.initState();
    _load();
  }

  void _load() {
    setState(() {
      _future = _api.myTutoringRequests();
    });
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        FutureBuilder<Paged<TutoringRequest>>(
          future: _future,
          builder: (context, snap) {
            if (snap.connectionState != ConnectionState.done) return const LoadingView();
            if (snap.hasError) return ErrorView(snap.error.toString(), onRetry: _load);
            final items = snap.data?.items ?? [];
            if (items.isEmpty) {
              return const EmptyView(
                  icon: Icons.request_page_rounded,
                  title: 'No requests yet',
                  message: 'Post a request to let tutors know what you need help with.');
            }
            return _CardCarousel(
              itemCount: items.length,
              itemBuilder: (_, i) => _MyRequestCard(
                request: items[i],
                onTap: () async {
                  await Navigator.of(context)
                      .push(MaterialPageRoute(builder: (_) => RequestDetailScreen(request: items[i])));
                  _load();
                },
              ),
            );
          },
        ),
      ],
    );
  }
}

/// Featured-carousel card for the dashboard's "My requests" row.
class _MyRequestCard extends StatelessWidget {
  const _MyRequestCard({required this.request, required this.onTap});
  final TutoringRequest request;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return _CarouselCardFrame(
      avatar: CircleAvatar(
        radius: 26,
        backgroundColor: AppColors.teal.withValues(alpha: 0.15),
        child: Icon(Icons.menu_book_rounded, color: AppColors.teal, size: 24),
      ),
      badgeIcon: request.isOpen ? Icons.schedule_rounded : Icons.check_circle_rounded,
      title: Row(children: [
        Expanded(
          child: Text(request.course.code,
              maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
        ),
        StatusPill(request.isOpen ? 'open' : 'closed'),
      ]),
      subtitle: request.description,
      footer: Row(children: [
        _CarouselStat(
          icon: Icons.payments_rounded,
          text: 'K${request.budgetZmw.toStringAsFixed(0)}',
          color: AppColors.tealDark,
        ),
        const Spacer(),
        _CarouselStat(
          icon: Icons.people_alt_rounded,
          text: '${request.interestedTutors.length}',
          color: AppColors.inkSoft,
        ),
      ]),
      onTap: onTap,
    );
  }
}
