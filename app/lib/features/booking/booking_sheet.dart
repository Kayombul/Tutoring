import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';

/// Bottom sheet to request a session: choose a curated on-campus meetup spot (FR-2.6)
/// and optionally propose a study period and note. Returns the created [Session].
class BookingSheet extends StatefulWidget {
  const BookingSheet({super.key, required this.tutor, required this.courseId});
  final TutorDetail tutor;
  final String courseId;

  static Future<Session?> show(BuildContext context,
      {required TutorDetail tutor, required String courseId}) {
    return showModalBottomSheet<Session>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      backgroundColor: AppColors.surface,
      builder: (_) => BookingSheet(tutor: tutor, courseId: courseId),
    );
  }

  @override
  State<BookingSheet> createState() => _BookingSheetState();
}

class _BookingSheetState extends State<BookingSheet> {
  late final PeerApi _api = context.read<PeerApi>();
  final _note = TextEditingController();
  final _period = TextEditingController();
  List<Ref> _locations = [];
  String? _locationId;
  bool _loadingLocs = true;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _loadLocations();
  }

  @override
  void dispose() {
    _note.dispose();
    _period.dispose();
    super.dispose();
  }

  Future<void> _loadLocations() async {
    final uni = widget.tutor.university;
    if (uni == null) {
      setState(() => _loadingLocs = false);
      return;
    }
    try {
      _locations = await _api.meetupLocations(uni.id);
    } catch (_) {/* leave empty; location is optional */} finally {
      if (mounted) setState(() => _loadingLocs = false);
    }
  }

  Future<void> _submit() async {
    setState(() => _submitting = true);
    try {
      final session = await _api.createBooking(
        tutorId: widget.tutor.id,
        courseId: widget.courseId,
        meetupLocationId: _locationId,
        locationNote: _note.text.trim(),
        agreedPeriod: _period.text.trim(),
      );
      if (mounted) Navigator.of(context).pop(session);
    } catch (e) {
      if (mounted) {
        showError(context, e);
        setState(() => _submitting = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.only(
        left: 20, right: 20, top: 4, bottom: MediaQuery.of(context).viewInsets.bottom + 20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Request a session', style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 4),
          Text('with ${widget.tutor.name}', style: const TextStyle(color: AppColors.inkSoft)),
          const SizedBox(height: 20),
          const SectionLabel('Meet at'),
          if (_loadingLocs)
            const Padding(padding: EdgeInsets.all(8), child: LinearProgressIndicator())
          else if (_locations.isEmpty)
            const Text('No curated spots for this campus yet — add a note below.',
                style: TextStyle(color: AppColors.inkSoft, fontSize: 13))
          else
            DropdownButtonFormField<String>(
              initialValue: _locationId,
              isExpanded: true,
              decoration: const InputDecoration(hintText: 'Choose a public campus spot'),
              items: [for (final l in _locations) DropdownMenuItem(value: l.id, child: Text(l.name))],
              onChanged: (v) => setState(() => _locationId = v),
            ),
          const SizedBox(height: 14),
          TextField(
            controller: _period,
            decoration: const InputDecoration(labelText: 'Study period (optional)', hintText: 'e.g. Sat 2–4pm'),
          ),
          const SizedBox(height: 14),
          TextField(
            controller: _note,
            minLines: 2,
            maxLines: 3,
            decoration: const InputDecoration(labelText: 'Note (optional)', hintText: 'Anything the tutor should know'),
          ),
          const SizedBox(height: 16),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(color: AppColors.warnBg, borderRadius: BorderRadius.circular(12)),
            child: const Row(children: [
              Icon(Icons.info_outline_rounded, size: 18, color: AppColors.warn),
              SizedBox(width: 8),
              Expanded(
                child: Text('You pay the tutor directly, off-platform. Both of you confirm payment after the session.',
                    style: TextStyle(fontSize: 12.5, color: AppColors.warn, height: 1.35)),
              ),
            ]),
          ),
          const SizedBox(height: 18),
          FilledButton(
            onPressed: _submitting ? null : _submit,
            child: _submitting
                ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
                : const Text('Send request'),
          ),
        ],
      ),
    );
  }
}
