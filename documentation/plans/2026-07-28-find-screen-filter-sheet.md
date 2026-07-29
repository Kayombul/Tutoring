# Find-screen filter redesign — Implementation Plan

**Goal:** Collapse the Find tab's always-expanded secondary filters (Meetup spot,
Experience, Mode, Available-now) behind a single "Filters" toggle with a Done button,
per `documentation/specs/2026-07-28-find-screen-filter-sheet-design.md`. The
Tutors/Group-sessions toggle and Course-picker chain stay always visible.

**Tech Stack:** Flutter (provider + http), single-file change, no backend/data-model
changes.

## Global Constraints

- Flutter SDK: `D:\flutter\bin` on PATH (this machine); no HTTP-mocking test harness for
  `ApiClient`/`PeerApi` — verify with `flutter analyze` plus manual pixel-verification in
  both light and dark mode, not automated tests.
- Every existing filter control keeps triggering its search on change exactly as today —
  Done only collapses the panel, it is not an "Apply" gate.

---

### Task 1: Collapse secondary filters behind a Filters/Done toggle

**Files:**
- Modify: `app/lib/features/search/search_screen.dart`

**Interfaces:**
- No new consumes/produces — purely rearranges existing state and widgets within
  `_SearchScreenState`/`_pickerCard()`.

- [x] **Step 1: Add expansion state and the active-filter getter**

In `_SearchScreenState`, add alongside the other filter fields:

```dart
  bool _filtersExpanded = false;

  bool get _hasActiveFilters =>
      _locationId != null || _experienceLevel != 'any' || _mode != 'any' || _availableOnly;
```

- [x] **Step 2: Split `_pickerCard()` into always-visible and collapsible sections**

Replace `_pickerCard()`:

```dart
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
          const SizedBox(height: 4),
          Row(children: [
            Expanded(
              child: OutlinedButton.icon(
                onPressed: () => setState(() => _filtersExpanded = !_filtersExpanded),
                style: OutlinedButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                  backgroundColor: _filtersExpanded || _hasActiveFilters ? AppColors.tealDark.withValues(alpha: 0.12) : null,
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
```

- [x] **Step 2: Verify with static analysis** — `flutter analyze` on `search_screen.dart`: no issues found.

- [x] **Step 3: Manual pixel-verification** — verified on the Android emulator (`peertute_qa`), signed in as a student:
  - Card is visibly much shorter by default (Course picker + collapsed Filters row only).
  - Filters toggle expands the panel with Meetup spot/Experience/Mode/Available-now, toggle shows highlighted state while expanded.
  - Mode change re-triggers search as before (unchanged codepath).
  - Done collapses the panel.
  - Setting Mode=Online then collapsing shows the "Filters •" badge on the collapsed toggle.
  - Confirmed in both light and dark theme — both render cleanly.

- [ ] **Step 4: Commit**

```bash
git add app/lib/features/search/search_screen.dart
git commit -m "feat(app): collapse Find-tab secondary filters behind a Filters/Done toggle"
```
