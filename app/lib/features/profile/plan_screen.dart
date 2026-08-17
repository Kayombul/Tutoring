import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../core/entitlements_controller.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';

/// Plan picker for both roles (URGENT_BUGS item 14).
///
/// The comparison is built from what the server says each tier grants rather than from
/// hardcoded marketing copy, so the screen cannot promise something the gates do not
/// actually give — the two would otherwise drift the first time a limit changed.
class PlanScreen extends StatefulWidget {
  const PlanScreen({super.key});

  @override
  State<PlanScreen> createState() => _PlanScreenState();
}

class _PlanScreenState extends State<PlanScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  PlanCatalogue? _catalogue;
  PlanState? _state;
  bool _busy = false;
  Object? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final catalogue = await _api.fetchPlans();
      final state = await _api.fetchPlanState();
      if (mounted) setState(() { _catalogue = catalogue; _state = state; _error = null; });
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  /// Any plan change invalidates every gate in the app, so the shared cache is refreshed
  /// before this screen redraws — otherwise the user could buy Student+ and still be told
  /// their next upload is too large.
  Future<void> _afterPlanChange() async {
    await context.read<EntitlementsController>().refresh();
    await _load();
  }

  Future<void> _subscribe(PlanOption plan) async {
    setState(() => _busy = true);
    try {
      await _api.changePlan(plan.tier);
      await _afterPlanChange();
      if (mounted) {
        showOk(context, 'You are on ${planTierLabel(plan.tier)}. Pay to activate it.');
      }
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _cancel() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Stop renewing?'),
        // Say plainly that access continues — the server keeps it to period end, and a
        // cancel dialog that implies instant loss would scare people out of a choice that
        // costs them nothing.
        content: const Text(
          'Your plan stays active until the end of the period you have paid for. '
          'It will not renew after that.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.of(dialogContext).pop(false), child: const Text('Keep it')),
          FilledButton(onPressed: () => Navigator.of(dialogContext).pop(true), child: const Text('Stop renewing')),
        ],
      ),
    );
    if (confirmed != true) return;

    setState(() => _busy = true);
    try {
      await _api.cancelPlan();
      await _afterPlanChange();
      if (mounted) showOk(context, 'Renewal stopped.');
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final catalogue = _catalogue;
    final state = _state;

    return Scaffold(
      appBar: AppBar(title: const Text('Plans')),
      body: _error != null
          ? ErrorView(_error.toString(), onRetry: _load)
          : catalogue == null || state == null
              ? const Center(child: CircularProgressIndicator())
              : ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    _CurrentPlanCard(state: state),
                    const SizedBox(height: 20),
                    const SectionLabel('Available plans'),
                    for (final plan in catalogue.plans) ...[
                      _PlanCard(
                        plan: plan,
                        currency: catalogue.currency,
                        isCurrent: plan.tier == state.tier,
                        busy: _busy,
                        onSubscribe: () => _subscribe(plan),
                      ),
                      const SizedBox(height: 12),
                    ],
                    if (!state.isFree && state.autoRenew) ...[
                      const SizedBox(height: 8),
                      TextButton(
                        onPressed: _busy ? null : _cancel,
                        child: const Text('Stop renewing'),
                      ),
                    ],
                    const SizedBox(height: 12),
                    Text(
                      'The core of PeerTute stays free: searching for tutors, booking sessions, '
                      'joining group sessions and messaging never require a plan.',
                      style: TextStyle(color: AppColors.inkSoft, fontSize: 12),
                    ),
                  ],
                ),
    );
  }
}

class _CurrentPlanCard extends StatelessWidget {
  const _CurrentPlanCard({required this.state});
  final PlanState state;

  @override
  Widget build(BuildContext context) {
    // past_due means a plan was chosen but never paid for, which grants nothing. Saying so
    // avoids the worst confusion available here: believing you have bought something.
    final needsPayment = state.status == 'past_due';
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('Current plan', style: TextStyle(color: AppColors.inkSoft, fontSize: 12)),
          const SizedBox(height: 4),
          Text(planTierLabel(state.tier),
              style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700)),
          if (state.renewalDate != null) ...[
            const SizedBox(height: 6),
            Text(
              state.autoRenew ? 'Renews ${state.renewalDate}' : 'Ends ${state.renewalDate}',
              style: TextStyle(color: AppColors.inkSoft),
            ),
          ],
          if (needsPayment) ...[
            const SizedBox(height: 10),
            Row(children: [
              Icon(Icons.info_outline_rounded, size: 18, color: AppColors.danger),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  state.hasPaymentMethod
                      ? 'Waiting for payment to be confirmed.'
                      : 'Add a mobile-money number to activate this plan.',
                  style: TextStyle(color: AppColors.danger, fontSize: 13),
                ),
              ),
            ]),
          ],
        ]),
      ),
    );
  }
}

class _PlanCard extends StatelessWidget {
  const _PlanCard({
    required this.plan,
    required this.currency,
    required this.isCurrent,
    required this.busy,
    required this.onSubscribe,
  });

  final PlanOption plan;
  final String currency;
  final bool isCurrent;
  final bool busy;
  final VoidCallback onSubscribe;

  /// Benefits read off the entitlements the server actually grants, so the list cannot
  /// promise more than the gates deliver.
  List<String> get _benefits {
    final e = plan.entitlements;
    return [
      if (e.attachmentsPerThreadPerDay == null)
        'Unlimited attachments in chats'
      else
        'Up to ${e.attachmentsPerThreadPerDay} attachments per chat per day',
      'Files up to ${(e.attachmentMaxBytes / (1024 * 1024)).round()} MB',
      if (e.attachmentMimeAllowlist.contains('application/msword'))
        'Send Word, PowerPoint and PDF documents',
      if (e.canAttachToRequests) 'Attach files to tutoring requests',
      if (e.canPreviewRequestAttachments) 'Preview request attachments before responding',
      if (e.canUseAdvancedRequestFilters) 'Advanced request filters',
      if (e.hasProBadge) 'Pro badge on your profile',
    ];
  }

  @override
  Widget build(BuildContext context) {
    return Card(
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: isCurrent ? BorderSide(color: AppColors.teal, width: 2) : BorderSide.none,
      ),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(
              child: Text(planTierLabel(plan.tier),
                  style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            ),
            if (plan.price != null)
              Text('$currency ${plan.price!.toStringAsFixed(0)}/mo',
                  style: TextStyle(fontWeight: FontWeight.w600, color: AppColors.teal)),
          ]),
          const SizedBox(height: 12),
          for (final b in _benefits)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Icon(Icons.check_rounded, size: 18, color: AppColors.teal),
                const SizedBox(width: 8),
                Expanded(child: Text(b)),
              ]),
            ),
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            child: isCurrent
                ? OutlinedButton(onPressed: null, child: const Text('Your plan'))
                : FilledButton(
                    // A tier with no configured price cannot be collected for, so the button
                    // is disabled rather than failing the moment it is pressed.
                    onPressed: busy || !plan.available ? null : onSubscribe,
                    child: Text(plan.available ? 'Choose ${planTierLabel(plan.tier)}' : 'Unavailable'),
                  ),
          ),
        ]),
      ),
    );
  }
}
