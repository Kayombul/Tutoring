import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import '../booking/booking_sheet.dart';

class TutorDetailScreen extends StatefulWidget {
  const TutorDetailScreen({super.key, required this.tutorId, required this.courseId});
  final String tutorId;
  final String courseId;

  @override
  State<TutorDetailScreen> createState() => _TutorDetailScreenState();
}

class _TutorDetailScreenState extends State<TutorDetailScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  late Future<TutorDetail> _future = _api.tutor(widget.tutorId);

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Tutor profile')),
      body: FutureBuilder<TutorDetail>(
        future: _future,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) return const LoadingView();
          if (snap.hasError) {
            return ErrorView(snap.error.toString(), onRetry: () => setState(() { _future = _api.tutor(widget.tutorId); }));
          }
          final t = snap.data!;
          return Column(children: [
            Expanded(child: _body(t)),
            _bookBar(t),
          ]);
        },
      ),
    );
  }

  Widget _body(TutorDetail t) {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Row(children: [
          InitialsAvatar(
            t.name,
            radius: 32,
            avatarLoader: () => _api.fetchUserAvatarBytes(t.id),
            avatarKey: t.id,
          ),
          const SizedBox(width: 16),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Flexible(child: Text(t.name, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800))),
                if (t.verificationState == 'approved') ...[
                  const SizedBox(width: 6),
                  Icon(Icons.verified_rounded, size: 19, color: AppColors.teal),
                ],
                if (t.hasProBadge) const ProBadge(),
              ]),
              if (t.university != null)
                Text(t.university!.name, style: TextStyle(color: AppColors.inkSoft)),
              const SizedBox(height: 6),
              _ratingRow(t.averageRating, t.reviewCount),
              const SizedBox(height: 6),
              ExperienceBadge(
                experienceLevel: t.experienceLevel,
                completedSessionCount: t.completedSessionCount,
              ),
            ]),
          ),
        ]),
        const SizedBox(height: 18),
        Card(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 4),
            child: Row(children: [
              _stat(
                  'Pricing',
                  t.defaultRate == null
                      ? '—'
                      : t.defaultHours != null
                          ? 'K${t.defaultRate!.toStringAsFixed(0)} • ${t.defaultHours}h session'
                          : 'K${t.defaultRate!.toStringAsFixed(0)}'),
              const _VDivider(),
              _stat('Status', t.occupied ? 'In session' : 'Available'),
            ]),
          ),
        ),
        if ((t.defaultRate != null && t.defaultHours != null && t.defaultHours! > 0) ||
            (t.onlineRate != null && t.defaultHours != null && t.defaultHours! > 0)) ...[
          const SizedBox(height: 12),
          Wrap(spacing: 16, runSpacing: 4, children: [
            if (t.defaultRate != null && t.defaultHours != null && t.defaultHours! > 0)
              Text('≈ K${(t.defaultRate! / t.defaultHours!).toStringAsFixed(0)}/hour',
                  style: TextStyle(color: AppColors.inkSoft, fontSize: 13, fontWeight: FontWeight.w600)),
            if (t.onlineRate != null && t.defaultHours != null && t.defaultHours! > 0)
              Text(
                  'Online: K${t.onlineRate!.toStringAsFixed(0)} · ≈ K${(t.onlineRate! / t.defaultHours!).toStringAsFixed(0)}/hour',
                  style: TextStyle(color: AppColors.inkSoft, fontSize: 13, fontWeight: FontWeight.w600)),
          ]),
        ],
        if (t.defaultRate != null && t.preferredMeetupLocation != null) ...[
          const SizedBox(height: 8),
          Row(children: [
            Icon(Icons.place_rounded, size: 16, color: AppColors.inkSoft),
            const SizedBox(width: 4),
            Text('Preferred meetup: ${t.preferredMeetupLocation!.name}',
                style: TextStyle(color: AppColors.inkSoft, fontSize: 13, fontWeight: FontWeight.w600)),
          ]),
        ],
        if (t.bio != null && t.bio!.isNotEmpty) ...[
          const SizedBox(height: 20),
          const SectionLabel('About'),
          Text(t.bio!, style: const TextStyle(height: 1.45)),
        ],
        const SizedBox(height: 20),
        const SectionLabel('Teaches'),
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final c in t.specializations) Chip(label: Text(c.code)),
        ]),
        const SizedBox(height: 20),
        SectionLabel('Reviews (${t.reviewCount})'),
        if (t.reviews.isEmpty)
          Text('No reviews yet — be the first to book.', style: TextStyle(color: AppColors.inkSoft))
        else
          ...t.reviews.map(_reviewTile),
        const SizedBox(height: 8),
      ],
    );
  }

  Widget _ratingRow(double rating, int count) {
    return Row(children: [
      for (int i = 1; i <= 5; i++)
        Icon(i <= rating.round() ? Icons.star_rounded : Icons.star_outline_rounded,
            size: 18, color: AppColors.honey),
      const SizedBox(width: 6),
      Text(count == 0 ? 'New tutor' : '${rating.toStringAsFixed(1)} · $count review${count == 1 ? '' : 's'}',
          style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
    ]);
  }

  Widget _reviewTile(ReviewItem r) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          for (int i = 1; i <= 5; i++)
            Icon(i <= r.rating ? Icons.star_rounded : Icons.star_outline_rounded, size: 15, color: AppColors.honey),
          const SizedBox(width: 8),
          Text(r.author, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
          const Spacer(),
          Text(DateFormat.yMMMd().format(r.createdAt), style: TextStyle(color: AppColors.inkSoft, fontSize: 12)),
        ]),
        if (r.comment != null && r.comment!.isNotEmpty) ...[
          const SizedBox(height: 4),
          Text(r.comment!, style: const TextStyle(height: 1.35)),
        ],
      ]),
    );
  }

  Widget _stat(String label, String value) => Expanded(
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 14),
          child: Column(children: [
            Text(value, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
            const SizedBox(height: 2),
            Text(label, style: TextStyle(color: AppColors.inkSoft, fontSize: 12)),
          ]),
        ),
      );

  Widget _bookBar(TutorDetail t) {
    return SafeArea(
      minimum: const EdgeInsets.all(16),
      child: FilledButton.icon(
        onPressed: () async {
          final session = await BookingSheet.show(context, tutor: t, courseId: widget.courseId);
          if (session != null && mounted) Navigator.of(context).pop(); // back to search after booking
        },
        icon: const Icon(Icons.event_available_rounded),
        label: const Text('Request a session'),
      ),
    );
  }
}

class _VDivider extends StatelessWidget {
  const _VDivider();
  @override
  Widget build(BuildContext context) => Container(width: 1, height: 34, color: AppColors.line);
}
