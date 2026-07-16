import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';

/// Tutor subscription screen (FR-7.6): status, mobile-money method, pay/renew,
/// auto-renew, and payment history.
class SubscriptionScreen extends StatefulWidget {
  const SubscriptionScreen({super.key});
  @override
  State<SubscriptionScreen> createState() => _SubscriptionScreenState();
}

class _SubscriptionScreenState extends State<SubscriptionScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  Subscription? _sub;
  List<PaymentTxn> _payments = [];
  bool _loading = true;
  String? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() { _loading = true; _error = null; });
    try {
      final sub = await _api.subscription();
      final pays = await _api.payments();
      if (mounted) setState(() { _sub = sub; _payments = pays; _loading = false; });
    } catch (e) {
      if (mounted) setState(() { _error = e.toString(); _loading = false; });
    }
  }

  Future<void> _run(Future<void> Function() action, String ok) async {
    setState(() => _busy = true);
    try {
      await action();
      if (mounted) showOk(context, ok);
      await _load();
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Subscription')),
      body: _loading
          ? const LoadingView()
          : _error != null
              ? ErrorView(_error!, onRetry: _load)
              : _body(_sub!),
    );
  }

  Widget _body(Subscription s) {
    final price = s.monthlyPrice;
    return ListView(padding: const EdgeInsets.all(16), children: [
      _statusCard(s),
      const SizedBox(height: 20),
      const SectionLabel('Mobile-money method'),
      Card(
        child: ListTile(
          leading: const Icon(Icons.smartphone_rounded, color: AppColors.teal),
          title: Text(s.hasPaymentMethod ? '${s.provider!.toUpperCase()} · ${s.maskedNumber}' : 'Not set up'),
          subtitle: Text(s.hasPaymentMethod ? 'Charged on renewal' : 'Add a number to pay'),
          trailing: TextButton(onPressed: _busy ? null : _editPaymentMethod, child: Text(s.hasPaymentMethod ? 'Change' : 'Add')),
        ),
      ),
      const SizedBox(height: 12),
      Card(
        child: SwitchListTile(
          value: s.autoRenew,
          onChanged: _busy ? null : (v) => _run(() => _api.setAutoRenew(v), v ? 'Auto-renew on' : 'Auto-renew off'),
          title: const Text('Auto-renew'),
          subtitle: const Text('Send a collection request each month'),
        ),
      ),
      const SizedBox(height: 16),
      FilledButton.icon(
        onPressed: (_busy || !s.hasPaymentMethod || price == null) ? null : () => _run(() => _api.paySubscription(), 'Payment requested — approve the prompt on your phone'),
        icon: const Icon(Icons.payments_rounded),
        label: Text(price == null ? 'Pricing not set yet' : 'Pay ${_money(price, s.currency)} now'),
      ),
      if (price == null)
        const Padding(
          padding: EdgeInsets.only(top: 8),
          child: Text('The monthly price hasn’t been set yet — check back soon.',
              style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5), textAlign: TextAlign.center),
        ),
      const SizedBox(height: 24),
      const SectionLabel('Payment history'),
      if (_payments.isEmpty)
        const Text('No payments yet.', style: TextStyle(color: AppColors.inkSoft))
      else
        ..._payments.map(_paymentTile),
    ]);
  }

  Widget _statusCard(Subscription s) {
    final (label, color) = switch (s.status) {
      'active' => ('Active', AppColors.ok),
      'trial' => ('Free trial', AppColors.warn),
      'grace' => ('Grace period', AppColors.warn),
      _ => (s.status[0].toUpperCase() + s.status.substring(1), AppColors.danger),
    };
    final date = s.status == 'trial'
        ? (s.trialEndDate != null ? 'Trial ends ${_date(s.trialEndDate!)}' : 'Trial starts at your first booking')
        : s.status == 'grace'
            ? (s.graceUntil != null ? 'Pay by ${_date(s.graceUntil!)}' : '')
            : (s.renewalDate != null ? 'Renews ${_date(s.renewalDate!)}' : '');
    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: color.withValues(alpha: 0.2)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          StatusPill(s.status),
          const Spacer(),
          if (s.monthlyPrice != null)
            Text('${_money(s.monthlyPrice!, s.currency)}/mo', style: const TextStyle(fontWeight: FontWeight.w700)),
        ]),
        const SizedBox(height: 12),
        Text(label, style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: color)),
        if (date.isNotEmpty) ...[
          const SizedBox(height: 4),
          Text(date, style: const TextStyle(color: AppColors.inkSoft)),
        ],
      ]),
    );
  }

  Widget _paymentTile(PaymentTxn p) {
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: Icon(
        switch (p.status) { 'successful' => Icons.check_circle_rounded, 'pending' => Icons.hourglass_top_rounded, _ => Icons.cancel_rounded },
        color: switch (p.status) { 'successful' => AppColors.ok, 'pending' => AppColors.warn, _ => AppColors.danger },
      ),
      title: Text(_money(p.amount, p.currency), style: const TextStyle(fontWeight: FontWeight.w600)),
      subtitle: Text('${p.purpose.replaceAll('_', ' ')} · ${DateFormat.yMMMd().add_jm().format(p.requestedAt)}'),
      trailing: StatusPill(p.status),
    );
  }

  Future<void> _editPaymentMethod() async {
    final result = await showModalBottomSheet<(String, String)>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      backgroundColor: AppColors.surface,
      builder: (_) => const _PaymentMethodSheet(),
    );
    if (result != null) {
      await _run(() => _api.setPaymentMethod(result.$1, result.$2), 'Payment method saved');
    }
  }

  String _money(double amount, String currency) => '${currency == 'ZMW' ? 'K' : ''}${amount.toStringAsFixed(2)}';
  String _date(String iso) => DateFormat.yMMMd().format(DateTime.parse(iso));
}

class _PaymentMethodSheet extends StatefulWidget {
  const _PaymentMethodSheet();
  @override
  State<_PaymentMethodSheet> createState() => _PaymentMethodSheetState();
}

class _PaymentMethodSheetState extends State<_PaymentMethodSheet> {
  String _provider = 'mtn';
  final _number = TextEditingController();

  @override
  void dispose() {
    _number.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final valid = RegExp(r'^\+?[0-9]{7,15}$').hasMatch(_number.text.trim());
    return Padding(
      padding: EdgeInsets.only(left: 20, right: 20, top: 4, bottom: MediaQuery.of(context).viewInsets.bottom + 20),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('Mobile-money number', style: Theme.of(context).textTheme.titleLarge),
        const SizedBox(height: 16),
        const SectionLabel('Provider'),
        Wrap(spacing: 8, children: [
          for (final p in ['mtn', 'airtel', 'zamtel'])
            ChoiceChip(
              label: Text(p.toUpperCase()),
              selected: _provider == p,
              onSelected: (_) => setState(() => _provider = p),
              selectedColor: AppColors.teal.withValues(alpha: 0.16),
            ),
        ]),
        const SizedBox(height: 16),
        TextField(
          controller: _number,
          keyboardType: TextInputType.phone,
          onChanged: (_) => setState(() {}),
          decoration: const InputDecoration(labelText: 'Number', hintText: '+2609…'),
        ),
        const SizedBox(height: 8),
        const Text('Only a masked reference is stored — never your full number.',
            style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5)),
        const SizedBox(height: 18),
        FilledButton(
          onPressed: valid ? () => Navigator.of(context).pop((_provider, _number.text.trim())) : null,
          child: const Text('Save'),
        ),
      ]),
    );
  }
}
