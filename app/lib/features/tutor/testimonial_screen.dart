import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';

/// Lets a tutor pick one of their own received reviews to feature as their Find-tab
/// testimonial (documentation/specs/2026-07-28-tutor-curated-testimonials-design.md).
class TestimonialScreen extends StatefulWidget {
  const TestimonialScreen({super.key});
  @override
  State<TestimonialScreen> createState() => _TestimonialScreenState();
}

class _TestimonialScreenState extends State<TestimonialScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  Future<MyTutorProfile>? _profileFuture;
  Future<Paged<MyReceivedReview>>? _reviewsFuture;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  void _load() {
    setState(() {
      _profileFuture = _api.myTutorProfile();
      _reviewsFuture = _api.myReceivedReviews();
    });
  }

  Future<void> _setFeatured(String? reviewId) async {
    setState(() => _busy = true);
    try {
      await _api.setFeaturedReview(reviewId);
      _load();
      if (mounted) showOk(context, reviewId == null ? 'Testimonial removed' : 'Testimonial updated');
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Testimonial')),
      body: FutureBuilder<MyTutorProfile>(
        future: _profileFuture,
        builder: (context, profileSnap) {
          if (profileSnap.connectionState != ConnectionState.done) return const LoadingView();
          if (profileSnap.hasError) return ErrorView(profileSnap.error.toString(), onRetry: _load);
          final featuredId = profileSnap.data!.featuredReview?.id;

          return FutureBuilder<Paged<MyReceivedReview>>(
            future: _reviewsFuture,
            builder: (context, reviewsSnap) {
              if (reviewsSnap.connectionState != ConnectionState.done) return const LoadingView();
              if (reviewsSnap.hasError) return ErrorView(reviewsSnap.error.toString(), onRetry: _load);
              final items = reviewsSnap.data?.items ?? [];

              return ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  const SectionLabel('Currently featured'),
                  if (profileSnap.data!.featuredReview == null)
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Text('No testimonial featured yet — pick one from your reviews below.',
                            style: TextStyle(color: AppColors.inkSoft)),
                      ),
                    )
                  else
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text('★' * profileSnap.data!.featuredReview!.rating,
                              style: TextStyle(color: AppColors.honey, fontSize: 16)),
                          const SizedBox(height: 6),
                          if ((profileSnap.data!.featuredReview!.comment ?? '').isNotEmpty)
                            Text(profileSnap.data!.featuredReview!.comment!),
                          if (profileSnap.data!.featuredReview!.courseLabel != null) ...[
                            const SizedBox(height: 6),
                            Text(profileSnap.data!.featuredReview!.courseLabel!,
                                style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5)),
                          ],
                          const SizedBox(height: 10),
                          OutlinedButton.icon(
                            onPressed: _busy ? null : () => _setFeatured(null),
                            icon: const Icon(Icons.close_rounded),
                            label: const Text('Remove'),
                          ),
                        ]),
                      ),
                    ),
                  const SizedBox(height: 24),
                  const SectionLabel('Your reviews'),
                  if (items.isEmpty)
                    const EmptyView(
                        icon: Icons.star_outline_rounded,
                        title: 'No reviews yet',
                        message: 'Complete a session or group session to start receiving reviews.')
                  else
                    for (final r in items)
                      Card(
                        margin: const EdgeInsets.only(bottom: 12),
                        child: Padding(
                          padding: const EdgeInsets.all(14),
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Row(children: [
                              Expanded(
                                child: Text('★' * r.rating,
                                    style: TextStyle(color: AppColors.honey, fontSize: 15)),
                              ),
                              if (r.id == featuredId) const StatusPill('featured'),
                            ]),
                            if ((r.comment ?? '').isNotEmpty) ...[
                              const SizedBox(height: 6),
                              Text(r.comment!),
                            ],
                            const SizedBox(height: 6),
                            Row(children: [
                              if (r.courseLabel != null)
                                Expanded(
                                  child: Text(r.courseLabel!,
                                      style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5)),
                                ),
                              Text(DateFormat.yMMMd().format(r.createdAt),
                                  style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5)),
                            ]),
                            const SizedBox(height: 10),
                            if (r.id != featuredId)
                              SizedBox(
                                width: double.infinity,
                                child: FilledButton.tonalIcon(
                                  onPressed: _busy ? null : () => _setFeatured(r.id),
                                  icon: const Icon(Icons.format_quote_rounded),
                                  label: const Text('Feature this'),
                                ),
                              ),
                          ]),
                        ),
                      ),
                ],
              );
            },
          );
        },
      ),
    );
  }
}
