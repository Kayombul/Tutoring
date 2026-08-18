import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../../auth/auth_service.dart';
import '../../auth/models.dart';
import '../../theme/app_theme.dart';

/// One step of a spotlight tour: a real widget on screen, and what it is for.
///
/// The widget is identified by a [GlobalKey] rather than by coordinates, so the hole tracks
/// the actual button across screen sizes, text scales and layout changes. A step whose target
/// is not on screen when the tour runs is skipped rather than pointing at nothing.
class CoachStep {
  const CoachStep({required this.key, required this.title, required this.body, this.shape});

  final GlobalKey key;
  final String title;
  final String body;

  /// Corner radius of the hole. Defaults to a rounded rectangle; pass a large value for
  /// circular targets like a floating action button.
  final BorderRadius? shape;
}

/// Spotlight tours that teach one screen, once.
///
/// Deliberately not used on every screen. A new user who meets forty overlays in ten minutes
/// learns to dismiss them reflexively and then skips the two that mattered — so these are
/// spent only where the UI genuinely does not explain itself (the timer handshake, posting a
/// request, sending an attachment).
///
/// Storage mirrors [OnboardingGuide]: per user AND per role, because the same account sees a
/// different app in each role and has to learn both.
class Coachmarks {
  static const _version = 'v1';

  static String _key(String id, String userId, AppRole role) =>
      'coach_${_version}_${id}_${role.name}_$userId';

  static Future<bool> hasSeen(String id, String userId, AppRole role) async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getBool(_key(id, userId, role)) ?? false;
  }

  /// Runs the tour if this account has not seen `id` in this role.
  ///
  /// Safe to call on every build/state change — it checks its own flag and no-ops otherwise.
  /// Marked as seen when it opens, not when it completes: someone who skips has decided, and
  /// re-showing on the next visit would read as a bug.
  static Future<void> showOnce(
    BuildContext context, {
    required String id,
    required List<CoachStep> steps,
  }) async {
    if (steps.isEmpty || !context.mounted) return;

    final auth = context.read<AuthService>();
    final user = auth.user;
    if (user == null) return;
    final role = auth.activeRole;

    if (await hasSeen(id, user.id, role)) return;
    if (!context.mounted) return;

    // Wait for the screen to actually finish laying out before deciding what is visible.
    //
    // Screens fetch before they render, so the first frame after mount is usually a spinner
    // with none of the tour's targets in the tree. Checking once meant the tour looked at an
    // empty screen, found nothing, and gave up permanently — invisible in analyze and in
    // tests, and only caught by watching it not appear on a device.
    //
    // Polls briefly rather than hooking each screen's load state: it keeps the tour ignorant
    // of how any given screen fetches, and the cost is a few idle frames.
    // Waits for ALL steps, not merely the first one to appear. Widgets from different owners
    // lay out at different times — the Find tour's button belongs to AppShell and is ready
    // immediately, while the course field belongs to a screen still fetching. Stopping at the
    // first hit produced a "1 of 1" tour that silently dropped the two steps that mattered.
    List<CoachStep> visible = const [];
    for (var attempt = 0; attempt < 12; attempt++) {
      if (!context.mounted) return;
      visible = steps.where((s) => _rectFor(s) != null).toList();
      if (visible.length == steps.length) break;
      await Future<void>.delayed(const Duration(milliseconds: 250));
    }
    // Still nothing after ~3s: this screen genuinely has none of these targets — a tutor with
    // no pending requests, say. Not marked as seen, so it can teach them another day.
    if (visible.isEmpty) return;

    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_key(id, user.id, role), true);
    if (!context.mounted) return;

    await showGeneralDialog<void>(
      context: context,
      // The scrim is painted by the overlay itself, so it can cut a hole in it.
      barrierColor: Colors.transparent,
      barrierDismissible: false,
      barrierLabel: 'Tour',
      transitionDuration: const Duration(milliseconds: 180),
      pageBuilder: (_, _, _) => _CoachOverlay(steps: visible),
    );
  }

  static Rect? _rectFor(CoachStep step) {
    final ctx = step.key.currentContext;
    if (ctx == null) return null;
    final box = ctx.findRenderObject();
    if (box is! RenderBox || !box.hasSize) return null;
    final origin = box.localToGlobal(Offset.zero);
    final rect = origin & box.size;
    // Guard against a target scrolled off screen: pointing at something the user cannot see
    // is more confusing than skipping it.
    if (rect.height <= 0 || rect.width <= 0) return null;
    return rect;
  }
}

class _CoachOverlay extends StatefulWidget {
  const _CoachOverlay({required this.steps});
  final List<CoachStep> steps;

  @override
  State<_CoachOverlay> createState() => _CoachOverlayState();
}

class _CoachOverlayState extends State<_CoachOverlay> {
  int _index = 0;

  CoachStep get _step => widget.steps[_index];
  bool get _isLast => _index == widget.steps.length - 1;

  void _next() {
    if (_isLast) {
      Navigator.of(context).pop();
      return;
    }
    setState(() => _index++);
  }

  @override
  Widget build(BuildContext context) {
    final screen = MediaQuery.sizeOf(context);
    final target = Coachmarks._rectFor(_step);

    // The target can disappear mid-tour if the screen rebuilt underneath. Ending quietly is
    // better than freezing on a hole over nothing.
    if (target == null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) Navigator.of(context).pop();
      });
      return const SizedBox.shrink();
    }

    final padded = target.inflate(8);
    final radius = _step.shape ?? BorderRadius.circular(14);

    // Put the caption on whichever side has more room, so it never covers what it describes.
    final spaceBelow = screen.height - padded.bottom;
    final showBelow = spaceBelow > 240;

    return Material(
      type: MaterialType.transparency,
      child: Stack(
        children: [
          // Tapping anywhere advances — the whole surface is the "next" button, which is what
          // people try first.
          Positioned.fill(
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: _next,
              child: CustomPaint(painter: _ScrimPainter(hole: padded, radius: radius)),
            ),
          ),
          // A ring around the hole so the highlighted control reads as deliberate.
          Positioned(
            left: padded.left,
            top: padded.top,
            width: padded.width,
            height: padded.height,
            child: IgnorePointer(
              child: Container(
                decoration: BoxDecoration(
                  borderRadius: radius,
                  border: Border.all(color: AppColors.teal, width: 2),
                ),
              ),
            ),
          ),
          Positioned(
            left: 16,
            right: 16,
            top: showBelow ? padded.bottom + 16 : null,
            bottom: showBelow ? null : screen.height - padded.top + 16,
            child: _Caption(
              step: _step,
              index: _index,
              total: widget.steps.length,
              isLast: _isLast,
              onNext: _next,
              onSkip: () => Navigator.of(context).pop(),
            ),
          ),
        ],
      ),
    );
  }
}

/// Paints the dark scrim with the target punched out of it.
class _ScrimPainter extends CustomPainter {
  const _ScrimPainter({required this.hole, required this.radius});

  final Rect hole;
  final BorderRadius radius;

  @override
  void paint(Canvas canvas, Size size) {
    final scrim = Path()..addRect(Offset.zero & size);
    final cutout = Path()..addRRect(radius.toRRect(hole));
    canvas.drawPath(
      Path.combine(PathOperation.difference, scrim, cutout),
      Paint()..color = Colors.black.withValues(alpha: 0.78),
    );
  }

  @override
  bool shouldRepaint(_ScrimPainter old) => old.hole != hole || old.radius != radius;
}

class _Caption extends StatelessWidget {
  const _Caption({
    required this.step,
    required this.index,
    required this.total,
    required this.isLast,
    required this.onNext,
    required this.onSkip,
  });

  final CoachStep step;
  final int index;
  final int total;
  final bool isLast;
  final VoidCallback onNext;
  final VoidCallback onSkip;

  @override
  Widget build(BuildContext context) {
    return Card(
      elevation: 8,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(step.title,
                style: const TextStyle(fontSize: 16.5, fontWeight: FontWeight.w800)),
            const SizedBox(height: 6),
            Text(step.body, style: TextStyle(color: AppColors.inkSoft, height: 1.4)),
            const SizedBox(height: 6),
            Row(
              children: [
                Text('${index + 1} of $total',
                    style: TextStyle(color: AppColors.inkSoft, fontSize: 12)),
                const Spacer(),
                // Always escapable. A tutorial someone cannot leave is worse than none, and
                // this one appears over the screen they were trying to use.
                if (!isLast)
                  TextButton(onPressed: onSkip, child: const Text('Skip')),
                FilledButton(
                  onPressed: onNext,
                  child: Text(isLast ? 'Got it' : 'Next'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
