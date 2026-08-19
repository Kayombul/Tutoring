import 'package:flutter/material.dart';
import '../theme/app_theme.dart';

// Shared dashboard carousel primitives.
//
// Extracted from search_screen.dart so the tutor dashboard can present its group sessions
// the same way the student dashboard presents "My requests" — one visual language for
// "a row of things that belong to you", rather than two that drift apart.

/// Shared frame for a horizontally-scrollable "featured" card: a circular avatar/icon
/// straddles the card's top edge (half above, half overlapping the content), with a
/// small badge stamped on its corner — the layout language from the design reference
/// for the dashboard's "My requests" and "Recommended tutors" carousels. Kept separate
/// from `_TutorCard` (the main search-results list), which is unaffected by this.
class CarouselCardFrame extends StatelessWidget {
  const CarouselCardFrame({
    super.key,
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

  static const double avatarRadius = 26;
  static const double cardWidth = 220;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: cardWidth,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          Card(
            margin: const EdgeInsets.only(top: avatarRadius),
            child: InkWell(
              borderRadius: BorderRadius.circular(16),
              onTap: onTap,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(14, avatarRadius + 10, 14, 14),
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
class CardCarousel extends StatelessWidget {
  const CardCarousel({super.key, required this.itemCount, required this.itemBuilder});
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

/// A stat pair for a `CarouselCardFrame` footer, e.g. a star rating or a price.
class CarouselStat extends StatelessWidget {
  const CarouselStat({super.key, required this.icon, required this.text, required this.color});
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
