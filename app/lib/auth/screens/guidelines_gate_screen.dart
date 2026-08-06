import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import '../auth_service.dart';

/// The community-guidelines gate (URGENT_BUGS item 12).
///
/// Shown once after signup for the user guidelines, and once more after becoming a tutor
/// for the tutor guidelines. If the user owes both, they are walked through them one at a
/// time — [AuthService.acceptGuidelines] re-reads what remains after each acceptance, and
/// this screen simply rebuilds onto the next document.
///
/// Item 12 requires that there be no way around this: "If not agreed, the user cannot
/// proceed, no matter how long they wait or what they try." Three things enforce that,
/// and all three are needed:
///
///  1. `PopScope(canPop: false)` — the Android back button and the back gesture do not
///     dismiss it. There is no AppBar, so there is no back arrow to press either.
///  2. The router redirects to this route from anywhere else while anything is
///     outstanding, so deep links and restored navigation state land here too.
///  3. The server rejects every gated endpoint with `guidelines_required`. This is the one
///     that actually matters — the two above are a well-behaved UI, but a modified client
///     or a raw HTTP call ignores them, and the API does not.
///
/// The checkbox sits at the bottom of the text, as specified. That placement is the point:
/// it cannot be ticked without scrolling past the guidelines, so agreeing takes a
/// deliberate act at the end rather than a reflex at the start.
class GuidelinesGateScreen extends StatefulWidget {
  const GuidelinesGateScreen({super.key});

  @override
  State<GuidelinesGateScreen> createState() => _GuidelinesGateScreenState();
}

class _GuidelinesGateScreenState extends State<GuidelinesGateScreen> {
  final _scroll = ScrollController();
  bool _agreed = false;
  bool _submitting = false;

  /// Version currently on screen, so the tick resets when the next document appears —
  /// otherwise a user who agreed to the user guidelines would find the tutor guidelines
  /// pre-agreed.
  String? _shownVersion;

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _accept(GuidelinesDoc doc) async {
    setState(() => _submitting = true);
    try {
      await context.read<AuthService>().acceptGuidelines(doc);
      // No navigation here on purpose: accepting changes AuthService's outstanding list,
      // the router is listening to it, and it decides where to go next — either the next
      // document or into the app. Pushing a route from here would race that redirect.
      if (mounted) setState(() => _agreed = false);
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthService>();
    final outstanding = auth.outstandingGuidelines;
    if (outstanding.isEmpty) {
      // The router is mid-redirect out of here; don't flash an empty scaffold.
      return const Scaffold(body: LoadingView());
    }
    final doc = outstanding.first;
    if (_shownVersion != doc.version) {
      _shownVersion = doc.version;
      _agreed = false;
    }

    return PopScope(
      canPop: false,
      child: Scaffold(
        body: SafeArea(
          child: Column(children: [
            Expanded(
              child: Scrollbar(
                controller: _scroll,
                child: ListView(
                  controller: _scroll,
                  padding: const EdgeInsets.fromLTRB(20, 24, 20, 8),
                  children: [
                    Text(doc.title, style: Theme.of(context).textTheme.headlineSmall),
                    const SizedBox(height: 4),
                    Text('Version ${doc.version}',
                        style: TextStyle(color: AppColors.inkSoft, fontSize: 12)),
                    const SizedBox(height: 14),
                    Text(doc.intro, style: TextStyle(height: 1.5, color: AppColors.ink)),
                    const SizedBox(height: 8),
                    for (final section in doc.sections) ...[
                      const SizedBox(height: 18),
                      Text(section.title,
                          style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
                      for (final paragraph in section.body) ...[
                        const SizedBox(height: 6),
                        Text(paragraph, style: TextStyle(height: 1.5, color: AppColors.ink)),
                      ],
                    ],
                    const SizedBox(height: 28),

                    // The checkbox lives here — at the bottom of the text, per item 12 —
                    // and not in the pinned bar below, so it can only be reached by
                    // scrolling through what it agrees to.
                    Container(
                      decoration: BoxDecoration(
                        color: AppColors.card,
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: _agreed ? AppColors.teal : AppColors.line),
                      ),
                      child: CheckboxListTile(
                        value: _agreed,
                        onChanged: _submitting ? null : (v) => setState(() => _agreed = v ?? false),
                        controlAffinity: ListTileControlAffinity.leading,
                        title: Text(
                          'I have read and agree to the ${doc.title}.',
                          style: const TextStyle(fontWeight: FontWeight.w600, height: 1.4),
                        ),
                      ),
                    ),
                    const SizedBox(height: 8),
                  ],
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 4, 20, 16),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                SizedBox(
                  width: double.infinity,
                  child: FilledButton(
                    onPressed: (_agreed && !_submitting) ? () => _accept(doc) : null,
                    child: _submitting
                        ? const SizedBox(
                            height: 20,
                            width: 20,
                            child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
                        : Text(outstanding.length > 1 ? 'Agree and continue' : 'Agree and start'),
                  ),
                ),
                const SizedBox(height: 8),
                // Says plainly that there is no way past this, rather than letting the
                // user hunt for one. The only other route out is signing out.
                Text(
                  outstanding.length > 1
                      ? 'You have ${outstanding.length} documents to agree to before you can use PeerTute.'
                      : 'You need to agree to this before you can use PeerTute.',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: AppColors.inkSoft, fontSize: 12),
                ),
                TextButton(
                  onPressed: _submitting ? null : () => context.read<AuthService>().logOut(),
                  child: Text('Sign out instead', style: TextStyle(color: AppColors.inkSoft)),
                ),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}
