import 'package:flutter/material.dart';
import '../theme/app_theme.dart';

/// Coloured status pill using the shared severity system.
class StatusPill extends StatelessWidget {
  const StatusPill(this.status, {super.key});
  final String status;

  @override
  Widget build(BuildContext context) {
    final (fg, bg) = switch (toneFor(status)) {
      StatusTone.ok => (AppColors.ok, AppColors.okBg),
      StatusTone.warn => (AppColors.warn, AppColors.warnBg),
      StatusTone.danger => (AppColors.danger, AppColors.dangerBg),
      StatusTone.neutral => (AppColors.neutral, AppColors.neutralBg),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(999)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Container(width: 6, height: 6, decoration: BoxDecoration(color: fg, shape: BoxShape.circle)),
        const SizedBox(width: 6),
        Text(status.replaceAll('_', ' '),
            style: TextStyle(color: fg, fontWeight: FontWeight.w600, fontSize: 12.5)),
      ]),
    );
  }
}

/// Colored-dot badge showing a tutor's experience tier + all-time completed-session count.
/// Always shown — unlike the preferred-meetup-location badge, there's no scenario where
/// showing this is confusing, so it carries no display gate.
class ExperienceBadge extends StatelessWidget {
  const ExperienceBadge({super.key, required this.experienceLevel, required this.completedSessionCount});
  final String experienceLevel;
  final int completedSessionCount;

  static const _tiers = <String, (Color, String)>{
    'new': (Color(0xFF10B981), 'New'),
    'experienced': (Color(0xFF3B82F6), 'Experienced'),
    'veteran': (Color(0xFF8B5CF6), 'Veteran'),
    'expert': (Color(0xFFF59E0B), 'Expert'),
    'master_tutor': (Color(0xFFEF4444), 'Master Tutor'),
  };

  @override
  Widget build(BuildContext context) {
    final (color, label) = _tiers[experienceLevel] ?? _tiers['new']!;
    return Row(mainAxisSize: MainAxisSize.min, children: [
      Container(width: 8, height: 8, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
      const SizedBox(width: 5),
      Text('$label · $completedSessionCount session${completedSessionCount == 1 ? '' : 's'}',
          style: TextStyle(color: AppColors.inkSoft, fontSize: 12, fontWeight: FontWeight.w600)),
    ]);
  }
}

/// Round avatar showing a person's initials.
class InitialsAvatar extends StatelessWidget {
  const InitialsAvatar(this.name, {super.key, this.radius = 22});
  final String name;
  final double radius;

  @override
  Widget build(BuildContext context) {
    final parts = name.trim().split(RegExp(r'\s+')).where((s) => s.isNotEmpty).toList();
    final initials =
        parts.take(2).map((s) => s[0].toUpperCase()).join();
    return CircleAvatar(
      radius: radius,
      backgroundColor: AppColors.teal.withValues(alpha: 0.14),
      child: Text(initials.isEmpty ? '?' : initials,
          style: TextStyle(
              color: AppColors.tealDark, fontWeight: FontWeight.w700, fontSize: radius * 0.7)),
    );
  }
}

class LoadingView extends StatelessWidget {
  const LoadingView({super.key});
  @override
  Widget build(BuildContext context) =>
      const Center(child: Padding(padding: EdgeInsets.all(40), child: CircularProgressIndicator()));
}

class ErrorView extends StatelessWidget {
  const ErrorView(this.message, {super.key, this.onRetry});
  final String message;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) => Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Icon(Icons.cloud_off_rounded, size: 36, color: AppColors.inkSoft),
            const SizedBox(height: 12),
            Text(message, textAlign: TextAlign.center, style: TextStyle(color: AppColors.inkSoft)),
            if (onRetry != null) ...[
              const SizedBox(height: 16),
              OutlinedButton(onPressed: onRetry, child: const Text('Try again')),
            ],
          ]),
        ),
      );
}

class EmptyView extends StatelessWidget {
  const EmptyView({super.key, required this.icon, required this.title, this.message});
  final IconData icon;
  final String title;
  final String? message;

  @override
  Widget build(BuildContext context) => Center(
        child: Padding(
          padding: const EdgeInsets.all(36),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Icon(icon, size: 40, color: AppColors.line),
            const SizedBox(height: 14),
            Text(title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
            if (message != null) ...[
              const SizedBox(height: 6),
              Text(message!, textAlign: TextAlign.center, style: TextStyle(color: AppColors.inkSoft)),
            ],
          ]),
        ),
      );
}

/// Small uppercase section label.
class SectionLabel extends StatelessWidget {
  const SectionLabel(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 10, top: 4),
        child: Text(text.toUpperCase(),
            style: TextStyle(
                fontSize: 11.5, fontWeight: FontWeight.w700, letterSpacing: 1, color: AppColors.inkSoft)),
      );
}

void showError(BuildContext context, Object error) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(
      content: Text(error.toString()),
      backgroundColor: AppColors.danger,
      behavior: SnackBarBehavior.floating,
    ));
}

void showOk(BuildContext context, String message) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(
      content: Text(message),
      backgroundColor: AppColors.tealDark,
      behavior: SnackBarBehavior.floating,
    ));
}

const _kCommonEmoji = [
  '😀', '😂', '🥲', '😊', '😍', '🤔', '😅', '😢', '😭', '😡',
  '👍', '👎', '🙏', '👏', '💪', '🤝', '✌️', '🤞', '👋', '🙌',
  '❤️', '🔥', '🎉', '✅', '❌', '⭐', '💡', '📌', '⏰', '📚',
  '😴', '🤯', '😎', '🥳', '😬', '🙄', '😇', '🤗', '😱', '🫡',
];

/// A small in-place emoji picker for chat composers: tapping the icon opens a popup
/// grid; picking an emoji inserts it into [controller] at the current cursor position
/// (not just appended) and keeps focus in the field. No third-party package — a
/// curated common-emoji set only.
class EmojiPickerButton extends StatelessWidget {
  const EmojiPickerButton({super.key, required this.controller});
  final TextEditingController controller;

  void _insert(String emoji) {
    final sel = controller.selection;
    final text = controller.text;
    final start = sel.start < 0 ? text.length : sel.start;
    final end = sel.end < 0 ? text.length : sel.end;
    final newText = text.replaceRange(start, end, emoji);
    final cursor = start + emoji.length;
    controller.value = TextEditingValue(
      text: newText,
      selection: TextSelection.collapsed(offset: cursor),
    );
  }

  @override
  Widget build(BuildContext context) {
    return IconButton(
      icon: const Icon(Icons.emoji_emotions_outlined),
      onPressed: () {
        showModalBottomSheet<void>(
          context: context,
          builder: (sheetContext) => SafeArea(
            child: GridView.count(
              crossAxisCount: 8,
              shrinkWrap: true,
              padding: const EdgeInsets.all(12),
              children: [
                for (final e in _kCommonEmoji)
                  InkWell(
                    onTap: () {
                      _insert(e);
                      Navigator.of(sheetContext).pop();
                    },
                    child: Center(child: Text(e, style: const TextStyle(fontSize: 22))),
                  ),
              ],
            ),
          ),
        );
      },
    );
  }
}
