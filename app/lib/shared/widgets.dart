import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/models.dart';
import '../theme/app_theme.dart';

/// Fuzzy-matched autocomplete text field (documentation/specs/2026-07-28-input-experience-
/// redesign-design.md) replacing a plain dropdown wherever the option set is large/open-
/// ended (program of study, course). As the user types, [suggest] is called (debounced)
/// to show candidates; picking one resolves immediately. If the user instead types past
/// the suggestions and moves on without picking one, [resolve] is called on submit/blur
/// to fuzzy-match-or-create a catalog entry from the free text, so the caller always
/// ends up with a real id via [onResolved] either way.
class AutocompleteField extends StatefulWidget {
  const AutocompleteField({
    super.key,
    required this.label,
    required this.placeholder,
    required this.suggest,
    this.resolve,
    required this.onResolved,
    this.initialText,
  });

  final String label;
  final String placeholder;
  final Future<List<SuggestionItem>> Function(String query) suggest;
  /// Fuzzy-match-or-create free text into a real catalog entry. Omit this for read-only
  /// contexts (e.g. a search filter) where typing past the suggestions should never
  /// create a new catalog entry — the field then only commits a value when the user
  /// explicitly taps a suggestion.
  final Future<SuggestionItem> Function(String text)? resolve;
  final ValueChanged<SuggestionItem> onResolved;
  final String? initialText;

  @override
  State<AutocompleteField> createState() => _AutocompleteFieldState();
}

class _AutocompleteFieldState extends State<AutocompleteField> {
  List<SuggestionItem> _options = [];
  int _highlighted = -1;
  Timer? _debounce;
  bool _resolving = false;
  String? _lastResolvedText;
  late final TextEditingController _controller = TextEditingController(text: widget.initialText ?? '');
  late final FocusNode _focusNode = FocusNode()
    ..addListener(() {
      if (!_focusNode.hasFocus) {
        _overlayController.hide();
        _resolveAndCommit(_controller.text);
      }
    });
  final _overlayController = OverlayPortalController();
  final _layerLink = LayerLink();

  @override
  void dispose() {
    _debounce?.cancel();
    _controller.dispose();
    _focusNode.dispose();
    super.dispose();
  }

  // RawAutocomplete's built-in options display only refreshes when the field's
  // text actually changes, so a debounced async `suggest` result that arrives
  // after the user stops typing never reaches the screen. Driving our own
  // OverlayPortal from `_options` sidesteps that entirely.
  void _scheduleSuggest(String text) {
    _debounce?.cancel();
    if (text.trim().length < 2) {
      _overlayController.hide();
      if (_options.isNotEmpty) setState(() => _options = []);
      return;
    }
    _debounce = Timer(const Duration(milliseconds: 300), () async {
      final results = await widget.suggest(text);
      if (!mounted) return;
      setState(() {
        _options = results;
        _highlighted = results.isEmpty ? -1 : 0;
      });
      if (results.isNotEmpty && _focusNode.hasFocus) {
        _overlayController.show();
      } else {
        _overlayController.hide();
      }
    });
  }

  Future<void> _resolveAndCommit(String text) async {
    final resolve = widget.resolve;
    if (resolve == null) return;
    final trimmed = text.trim();
    if (trimmed.isEmpty || trimmed == _lastResolvedText) return;
    setState(() => _resolving = true);
    try {
      final item = await resolve(trimmed);
      _lastResolvedText = item.label;
      widget.onResolved(item);
    } finally {
      if (mounted) setState(() => _resolving = false);
    }
  }

  void _select(SuggestionItem option) {
    _controller.value = TextEditingValue(
      text: option.label,
      selection: TextSelection.collapsed(offset: option.label.length),
    );
    _lastResolvedText = option.label;
    _overlayController.hide();
    setState(() {
      _options = [];
      _highlighted = -1;
    });
    widget.onResolved(option);
  }

  KeyEventResult _handleKey(FocusNode node, KeyEvent event) {
    if (event is! KeyDownEvent || !_overlayController.isShowing || _options.isEmpty) {
      return KeyEventResult.ignored;
    }
    switch (event.logicalKey) {
      case LogicalKeyboardKey.arrowDown:
        setState(() => _highlighted = (_highlighted + 1) % _options.length);
        return KeyEventResult.handled;
      case LogicalKeyboardKey.arrowUp:
        setState(() => _highlighted = (_highlighted - 1 + _options.length) % _options.length);
        return KeyEventResult.handled;
      case LogicalKeyboardKey.enter:
      case LogicalKeyboardKey.numpadEnter:
        if (_highlighted >= 0) {
          _select(_options[_highlighted]);
          return KeyEventResult.handled;
        }
        return KeyEventResult.ignored;
      case LogicalKeyboardKey.escape:
        _overlayController.hide();
        return KeyEventResult.handled;
      default:
        return KeyEventResult.ignored;
    }
  }

  @override
  Widget build(BuildContext context) {
    return CompositedTransformTarget(
      link: _layerLink,
      child: OverlayPortal(
        controller: _overlayController,
        overlayChildBuilder: (context) => CompositedTransformFollower(
          link: _layerLink,
          showWhenUnlinked: false,
          targetAnchor: Alignment.bottomLeft,
          followerAnchor: Alignment.topLeft,
          child: Align(
            alignment: Alignment.topLeft,
            child: Material(
              elevation: 4,
              borderRadius: BorderRadius.circular(12),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxHeight: 220, minWidth: 280),
                child: ListView.builder(
                  padding: EdgeInsets.zero,
                  shrinkWrap: true,
                  itemCount: _options.length,
                  itemBuilder: (context, i) {
                    final o = _options[i];
                    return ListTile(
                      dense: true,
                      selected: i == _highlighted,
                      title: Text(o.label),
                      onTap: () => _select(o),
                    );
                  },
                ),
              ),
            ),
          ),
        ),
        child: Focus(
          onKeyEvent: _handleKey,
          child: TextField(
            controller: _controller,
            focusNode: _focusNode,
            decoration: InputDecoration(
              labelText: widget.label,
              hintText: widget.placeholder,
              isDense: true,
              suffixIcon: _resolving
                  ? const Padding(
                      padding: EdgeInsets.all(12),
                      child: SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)),
                    )
                  : null,
            ),
            onChanged: _scheduleSuggest,
            onSubmitted: (text) {
              if (_highlighted >= 0 && _options.isNotEmpty) {
                _select(_options[_highlighted]);
              } else {
                _resolveAndCommit(text);
              }
            },
          ),
        ),
      ),
    );
  }
}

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
