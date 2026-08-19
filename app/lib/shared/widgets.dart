import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/api_client.dart';
import '../core/models.dart';
import '../features/profile/plan_screen.dart';
import '../theme/app_theme.dart';
import 'attachment_actions.dart';

/// Shared across the three chat surfaces (session/group/request messages) — the set of
/// file types a message attachment may be, matching MessageAttachmentsService server-side.
/// Keep the two in step: an extension listed here but missing from the server map is
/// offered in the file picker and then rejected on upload.
const kAttachmentMimeByExt = {
  'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'png': 'image/png', 'webp': 'image/webp',
  'pdf': 'application/pdf', 'doc': 'application/msword',
  'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'ppt': 'application/vnd.ms-powerpoint',
  'pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'txt': 'text/plain',
};
const kAttachmentExtensions = [
  'jpg', 'jpeg', 'png', 'webp', 'pdf', 'doc', 'docx', 'ppt', 'pptx', 'txt',
];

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
    } catch (e) {
      // Usually reached from the focus listener, where an uncaught error disappears
      // into the async gap: nothing is committed and nothing is shown, so the caller's
      // form just stays un-submittable for no visible reason. Surface it instead.
      if (mounted) showError(context, e);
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
/// Falls back to a coloured initials circle. Pass [avatarLoader] to attempt a real
/// photo instead (falling back to initials on null/error); [avatarKey] should change
/// whenever the underlying image does, so this knows to discard cached bytes and
/// refetch (the URL itself is always "my own current avatar" and never changes).
class InitialsAvatar extends StatefulWidget {
  const InitialsAvatar(this.name, {super.key, this.radius = 22, this.avatarLoader, this.avatarKey});
  final String name;
  final double radius;
  final Future<Uint8List?> Function()? avatarLoader;
  final Object? avatarKey;

  @override
  State<InitialsAvatar> createState() => _InitialsAvatarState();
}

class _InitialsAvatarState extends State<InitialsAvatar> {
  Future<Uint8List?>? _future;

  @override
  void initState() {
    super.initState();
    _future = widget.avatarLoader?.call();
  }

  @override
  void didUpdateWidget(covariant InitialsAvatar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.avatarKey != widget.avatarKey) {
      // Must be a block body: `=> _future = widget.avatarLoader?.call()` returns the
      // assignment's value (a Future), and setState() asserts its callback returns void.
      setState(() {
        _future = widget.avatarLoader?.call();
      });
    }
  }

  Widget _initials() {
    final parts = widget.name.trim().split(RegExp(r'\s+')).where((s) => s.isNotEmpty).toList();
    final initials = parts.take(2).map((s) => s[0].toUpperCase()).join();
    return CircleAvatar(
      radius: widget.radius,
      backgroundColor: AppColors.teal.withValues(alpha: 0.14),
      child: Text(initials.isEmpty ? '?' : initials,
          style: TextStyle(
              color: AppColors.tealDark, fontWeight: FontWeight.w700, fontSize: widget.radius * 0.7)),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_future == null) return _initials();
    return FutureBuilder<Uint8List?>(
      future: _future,
      builder: (context, snap) {
        if (snap.connectionState == ConnectionState.done && snap.data != null) {
          return CircleAvatar(radius: widget.radius, backgroundImage: MemoryImage(snap.data!));
        }
        return _initials();
      },
    );
  }
}

/// Tappable chip for a chat message's attached file (question/solution document etc.).
/// Fetches bytes lazily on tap rather than eagerly for every bubble in the thread — chat
/// history can be long and most attachments are never opened.
class AttachmentBubble extends StatelessWidget {
  const AttachmentBubble({super.key, required this.attachment, required this.fetchBytes, this.mine = false});
  final MessageAttachment attachment;
  final Future<Uint8List> Function() fetchBytes;
  final bool mine;

  bool get _isImage => attachment.mime.startsWith('image/');
  bool get _isText => attachment.mime == 'text/plain';

  /// Whether this app can render the file itself. Everything else is handed to the
  /// device's own viewer rather than shown in a dead-end "no preview" dialog.
  bool get _previewable => _isImage || _isText;

  IconData get _icon {
    if (_isImage) return Icons.image_rounded;
    if (attachment.mime == 'application/pdf') return Icons.picture_as_pdf_rounded;
    if (attachment.mime.contains('word')) return Icons.description_rounded;
    if (attachment.mime.contains('presentation') || attachment.mime.contains('powerpoint')) {
      return Icons.slideshow_rounded;
    }
    return Icons.insert_drive_file_rounded;
  }

  String get _sizeLabel {
    final kb = attachment.size / 1024;
    return kb < 1024 ? '${kb.toStringAsFixed(0)} KB' : '${(kb / 1024).toStringAsFixed(1)} MB';
  }

  @override
  Widget build(BuildContext context) {
    final fg = mine ? Colors.white : AppColors.teal;
    return InkWell(
      borderRadius: BorderRadius.circular(10),
      onTap: () => _open(context),
      onLongPress: () => _downloadOnly(context),
      child: Container(
        padding: const EdgeInsets.fromLTRB(10, 8, 4, 8),
        decoration: BoxDecoration(
          color: (mine ? Colors.white : AppColors.teal).withValues(alpha: 0.14),
          borderRadius: BorderRadius.circular(10),
        ),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Icon(_icon, size: 20, color: fg),
          const SizedBox(width: 8),
          Flexible(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              Text(attachment.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                      fontSize: 12.5, fontWeight: FontWeight.w600, color: mine ? Colors.white : AppColors.ink)),
              Text(_sizeLabel, style: TextStyle(fontSize: 10.5, color: mine ? Colors.white70 : AppColors.inkSoft)),
            ]),
          ),
          // A visible download control, not just the long-press. Downloading was the thing
          // users could not find a way to do, so it gets its own tap target.
          IconButton(
            onPressed: () => _downloadOnly(context),
            icon: Icon(Icons.download_rounded, size: 18, color: fg),
            tooltip: 'Save',
            visualDensity: VisualDensity.compact,
            padding: const EdgeInsets.symmetric(horizontal: 6),
            constraints: const BoxConstraints(minWidth: 32, minHeight: 32),
          ),
        ]),
      ),
    );
  }

  /// Fetches the bytes once, behind a modal spinner. Returns null if it failed or the
  /// caller's context went away; the error has already been shown in that case.
  Future<Uint8List?> _fetch(BuildContext context) async {
    showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (_) => const Center(child: CircularProgressIndicator()),
    );
    try {
      final bytes = await fetchBytes();
      if (!context.mounted) return null;
      Navigator.of(context).pop(); // close the spinner
      return bytes;
    } catch (e) {
      if (context.mounted) {
        Navigator.of(context).pop();
        showError(context, e);
      }
      return null;
    }
  }

  /// Tap behaviour, split by whether this app can render the file at all.
  ///
  /// Images and text open in a preview with a Save action alongside. Everything else —
  /// PDF, Word, PowerPoint — goes straight to the device's own viewer, because a
  /// preview dialog for those could only ever say "not supported", which is exactly the
  /// dead end this replaces.
  Future<void> _open(BuildContext context) async {
    final bytes = await _fetch(context);
    if (bytes == null || !context.mounted) return;

    if (_previewable) {
      await _showPreview(context, bytes);
      return;
    }
    final problem = await AttachmentActions.open(
      bytes: bytes,
      filename: attachment.name,
      mime: attachment.mime,
    );
    if (problem != null && context.mounted) {
      // Most often "no app installed for this type" — offer the one route that still works
      // rather than leaving the user at a message they can't act on.
      final save = await showDialog<bool>(
        context: context,
        builder: (dialogContext) => AlertDialog(
          title: const Text('Couldn’t open the file'),
          content: Text(problem),
          actions: [
            TextButton(onPressed: () => Navigator.of(dialogContext).pop(false), child: const Text('Close')),
            FilledButton(onPressed: () => Navigator.of(dialogContext).pop(true), child: const Text('Save')),
          ],
        ),
      );
      if (save == true && context.mounted) await _save(context, bytes);
    }
  }

  Future<void> _save(BuildContext context, Uint8List bytes) async {
    try {
      await AttachmentActions.save(bytes: bytes, filename: attachment.name, mime: attachment.mime);
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  Future<void> _showPreview(BuildContext context, Uint8List bytes) async {
    await showDialog<void>(
      context: context,
      builder: (dialogContext) => Dialog(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Text(attachment.name, style: const TextStyle(fontWeight: FontWeight.w700), textAlign: TextAlign.center),
            const SizedBox(height: 12),
            if (_isImage)
              Flexible(child: InteractiveViewer(child: Image.memory(bytes)))
            else
              Flexible(child: SingleChildScrollView(child: Text(utf8.decode(bytes)))),
            const SizedBox(height: 12),
            Row(mainAxisAlignment: MainAxisAlignment.end, children: [
              Text(_sizeLabel, style: TextStyle(color: AppColors.inkSoft, fontSize: 12)),
              const Spacer(),
              TextButton(onPressed: () => Navigator.of(dialogContext).pop(), child: const Text('Close')),
              const SizedBox(width: 4),
              FilledButton.icon(
                onPressed: () => _save(dialogContext, bytes),
                icon: const Icon(Icons.download_rounded, size: 18),
                label: const Text('Save'),
              ),
            ]),
          ]),
        ),
      ),
    );
  }

  /// Download without opening — long-press, and the explicit button on the bubble. Needed
  /// as its own path because an image previously had no route to the device at all: it
  /// could be looked at and nothing else.
  Future<void> _downloadOnly(BuildContext context) async {
    final bytes = await _fetch(context);
    if (bytes == null || !context.mounted) return;
    await _save(context, bytes);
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

/// Tutor-facing notice for a verification state that is not yet `approved`.
///
/// The API has always refused the two things a tutor most wants to do until they are
/// approved — creating a group session (`group-sessions.service.ts`, "Only an approved
/// tutor…") and seeing student requests (`tutoring-requests.service.ts` returns an empty
/// page rather than an error) — but the client never said so. The tutor saw a raw 403 or,
/// worse, an empty feed that looked like "no students need help". This states the reason
/// and points at the one screen that fixes it.
///
/// Renders nothing when [state] is `approved`, so callers can drop it in unconditionally.
class VerificationNotice extends StatelessWidget {
  const VerificationNotice({super.key, required this.state, required this.onGetVerified});

  final String state;
  final VoidCallback onGetVerified;

  /// `pending` is a wait, not a failure — it gets the softer treatment and no button,
  /// because there is nothing the tutor can do but wait for staff.
  bool get _pending => state == 'pending';

  @override
  Widget build(BuildContext context) {
    if (state == 'approved') return const SizedBox.shrink();
    final fg = _pending ? AppColors.warn : AppColors.danger;
    final bg = _pending ? AppColors.warnBg : AppColors.dangerBg;
    return Container(
      margin: const EdgeInsets.only(bottom: 16),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(14)),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Icon(_pending ? Icons.hourglass_top_rounded : Icons.gpp_maybe_rounded, color: fg, size: 20),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(_pending ? 'Verification under review' : 'Verification required',
                style: TextStyle(fontWeight: FontWeight.w700, color: fg)),
            const SizedBox(height: 4),
            Text(
              _pending
                  ? 'Staff are checking your documents. Until you’re approved you can’t create '
                      'group sessions, and student requests won’t reach you.'
                  : 'You can’t create group sessions or receive student requests until you’re '
                      'verified. Students only see verified tutors.',
              style: TextStyle(color: fg, height: 1.4, fontSize: 13),
            ),
            if (!_pending) ...[
              const SizedBox(height: 10),
              FilledButton(
                onPressed: onGetVerified,
                style: FilledButton.styleFrom(
                    backgroundColor: fg, minimumSize: const Size(0, 38), visualDensity: VisualDensity.compact),
                child: Text(state == 'rejected' ? 'Re-submit documents' : 'Get verified'),
              ),
            ],
          ]),
        ),
      ]),
    );
  }
}

/// Gate for a tutor action the API will reject unless verification is `approved`.
///
/// Returns true when the caller may proceed. Otherwise it explains the block in a dialog
/// and returns false, so the caller never navigates into a screen whose submit is doomed.
Future<bool> ensureVerified(
  BuildContext context, {
  required String state,
  required String action,
  required VoidCallback onGetVerified,
}) async {
  if (state == 'approved') return true;
  final pending = state == 'pending';
  await showDialog<void>(
    context: context,
    builder: (dialogContext) => AlertDialog(
      title: Text(pending ? 'Verification under review' : 'Verification required'),
      content: Text(pending
          ? 'You can’t $action until staff finish checking your documents. '
              'We’ll let you know as soon as you’re approved.'
          : 'You need to be a verified tutor to $action.'),
      actions: [
        TextButton(onPressed: () => Navigator.of(dialogContext).pop(), child: const Text('Close')),
        if (!pending)
          FilledButton(
            onPressed: () {
              Navigator.of(dialogContext).pop();
              onGetVerified();
            },
            child: const Text('Get verified'),
          ),
      ],
    ),
  );
  return false;
}

void showError(BuildContext context, Object error) {
  // A plan refusal is not really an error — it is an offer. Routing it here rather than at
  // each call site means every existing `showError(context, e)` in the app gets the upgrade
  // path for free, and no future one can forget it.
  if (error is ApiException && error.isEntitlementRequired) {
    showUpgradeSheet(context, error);
    return;
  }
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(
      content: Text(error.toString()),
      backgroundColor: AppColors.danger,
      behavior: SnackBarBehavior.floating,
    ));
}

/// The Tutor Pro mark, shown next to a tutor's name wherever they appear.
///
/// Small and non-competitive on purpose: Pro is a professional-tools tier, and Pro tutors do
/// not rank higher, so a badge that shouted would imply an advantage the product does not
/// actually give students.
class ProBadge extends StatelessWidget {
  const ProBadge({super.key});

  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.only(left: 6),
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
        decoration: BoxDecoration(
          color: AppColors.teal.withValues(alpha: 0.14),
          borderRadius: BorderRadius.circular(4),
        ),
        child: Text('PRO',
            style: TextStyle(
              fontSize: 10,
              fontWeight: FontWeight.w800,
              letterSpacing: 0.5,
              color: AppColors.tealDark,
            )),
      );
}

/// Human name for a plan tier. Kept in one place so the app never shows a raw enum value.
String planTierLabel(String tier) => switch (tier) {
      'student_plus' => 'Student+',
      'tutor_standard' => 'Tutor Standard',
      'tutor_pro' => 'Tutor Pro',
      _ => 'Free',
    };

/// Shown at the moment something is refused for plan reasons.
///
/// Deliberately reactive, never an interstitial: it appears only when the user has just
/// tried to do the thing it unlocks, so the pitch is about what they were doing rather than
/// an advert they did not ask for. The tier named comes from the server, because the right
/// answer differs for students and tutors.
void showUpgradeSheet(BuildContext context, ApiException error) =>
    showUpgradeFor(context, requiredTier: error.requiredTier, message: error.message);

/// The same sheet, reachable without an exception — for gating a control *before* the user
/// commits effort to it. Refusing after someone has picked five files is worse than telling
/// them up front, so both entry points exist and share one presentation.
void showUpgradeFor(BuildContext context, {String? requiredTier, required String message}) {
  final tier = requiredTier;
  showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    builder: (sheetContext) => Padding(
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 28),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Icon(Icons.workspace_premium_rounded, color: AppColors.teal),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                tier == null ? 'Not included in your plan' : '${planTierLabel(tier)} unlocks this',
                style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
              ),
            ),
          ]),
          const SizedBox(height: 10),
          Text(message, style: TextStyle(color: AppColors.inkSoft)),
          const SizedBox(height: 20),
          Row(children: [
            Expanded(
              child: OutlinedButton(
                onPressed: () => Navigator.of(sheetContext).pop(),
                child: const Text('Not now'),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: FilledButton(
                onPressed: () {
                  Navigator.of(sheetContext).pop();
                  Navigator.of(context).push(
                    MaterialPageRoute<void>(builder: (_) => const PlanScreen()),
                  );
                },
                child: const Text('See plans'),
              ),
            ),
          ]),
        ],
      ),
    ),
  );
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

/// Overlapping row of avatars — the "facepile" pattern used for participant lists.
///
/// Replaces a vertical name-per-row list: on a session with a dozen participants that list
/// pushed the discussion thread off the screen, and the names were rarely what the reader
/// wanted. Identity is still reachable — each face carries a tooltip, and the caller keeps
/// the count in the section label.
///
/// Faces are drawn right-to-left so earlier participants sit on top, which is what makes the
/// stack read as a stack rather than as a row of clipped circles.
class StackedAvatars extends StatelessWidget {
  const StackedAvatars({
    super.key,
    required this.count,
    required this.nameAt,
    required this.avatarLoaderAt,
    required this.keyAt,
    this.radius = 16,
    this.maxVisible = 6,
    this.onTap,
  });

  final int count;
  final String Function(int index) nameAt;
  final Future<Uint8List?> Function() Function(int index) avatarLoaderAt;
  final Object Function(int index) keyAt;
  final double radius;
  final int maxVisible;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    if (count == 0) return const SizedBox.shrink();

    final visible = count > maxVisible ? maxVisible : count;
    final overflow = count - visible;
    // Each face is inset by 60% of its diameter, so 40% of the one beneath stays visible.
    final step = radius * 1.2;
    final width = radius * 2 + step * (visible + (overflow > 0 ? 1 : 0) - 1);

    Widget ring({required Widget child}) => Container(
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            border: Border.all(color: AppColors.card, width: 2),
          ),
          child: child,
        );

    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(radius),
      child: SizedBox(
        height: radius * 2 + 4,
        width: width + 4,
        child: Stack(
          children: [
            if (overflow > 0)
              Positioned(
                left: step * visible,
                child: ring(
                  child: CircleAvatar(
                    radius: radius,
                    backgroundColor: AppColors.surface,
                    child: Text(
                      '+$overflow',
                      style: TextStyle(
                        fontSize: radius * 0.7,
                        fontWeight: FontWeight.w700,
                        color: AppColors.inkSoft,
                      ),
                    ),
                  ),
                ),
              ),
            // Reverse order: index 0 ends up painted last, so it sits on top.
            for (var i = visible - 1; i >= 0; i--)
              Positioned(
                left: step * i,
                child: Tooltip(
                  message: nameAt(i),
                  child: ring(
                    child: InitialsAvatar(
                      nameAt(i),
                      radius: radius,
                      avatarLoader: avatarLoaderAt(i),
                      avatarKey: keyAt(i),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
