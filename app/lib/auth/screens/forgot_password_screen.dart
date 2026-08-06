import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';
import '../../shared/validators.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import '../auth_service.dart';

/// Request a password-reset email (URGENT_BUGS item 3).
class ForgotPasswordScreen extends StatefulWidget {
  const ForgotPasswordScreen({super.key});
  @override
  State<ForgotPasswordScreen> createState() => _ForgotPasswordScreenState();
}

class _ForgotPasswordScreenState extends State<ForgotPasswordScreen> {
  final _form = GlobalKey<FormState>();
  final _email = TextEditingController();
  bool _busy = false;

  /// Set once the request has been accepted. The screen switches to a confirmation
  /// rather than popping, so the user can see which address it went to and correct a typo.
  bool _sent = false;

  /// Whether the server could actually send. False means email is not configured on the
  /// deployment — worth saying plainly instead of telling someone to watch an inbox that
  /// will never receive anything.
  bool _delivered = false;

  @override
  void dispose() {
    _email.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    try {
      final delivered = await context.read<AuthService>().requestPasswordReset(
            _email.text.trim().toLowerCase(),
          );
      if (mounted) {
        setState(() {
          _sent = true;
          _delivered = delivered;
        });
      }
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Reset password')),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(24, 0, 24, 24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: _sent ? _confirmation() : _form_(),
            ),
          ),
        ),
      ),
    );
  }

  Widget _form_() {
    return Form(
      key: _form,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('Forgot your password?', style: Theme.of(context).textTheme.headlineSmall),
        const SizedBox(height: 6),
        Text('Enter the email you signed up with and we’ll send you a link to set a new one.',
            style: TextStyle(color: AppColors.inkSoft, height: 1.4)),
        const SizedBox(height: 24),
        TextFormField(
          controller: _email,
          keyboardType: TextInputType.emailAddress,
          autocorrect: false,
          autofocus: true,
          autofillHints: const [AutofillHints.email],
          decoration: const InputDecoration(labelText: 'Email'),
          validator: Validators.email,
          onFieldSubmitted: (_) => _submit(),
        ),
        const SizedBox(height: 22),
        FilledButton(
          onPressed: _busy ? null : _submit,
          child: _busy
              ? const SizedBox(
                  height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
              : const Text('Send reset link'),
        ),
        const SizedBox(height: 8),
        TextButton(onPressed: () => context.go('/login'), child: const Text('Back to sign in')),
      ]),
    );
  }

  Widget _confirmation() {
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Icon(_delivered ? Icons.mark_email_read_rounded : Icons.report_gmailerrorred_rounded,
          size: 48, color: _delivered ? AppColors.ok : AppColors.warn),
      const SizedBox(height: 16),
      Text(_delivered ? 'Check your email' : 'Email isn’t set up yet',
          textAlign: TextAlign.center, style: Theme.of(context).textTheme.headlineSmall),
      const SizedBox(height: 8),
      Text(
        _delivered
            // Phrased so it is true whether or not that address has an account — the
            // server does not tell us, on purpose.
            ? 'If ${_email.text.trim()} has a PeerTute account, a reset link is on its way. '
                'The link works once and expires in an hour.'
            : 'PeerTute can’t send email on this deployment yet, so no reset link was sent. '
                'Ask an admin to finish setting up email delivery.',
        textAlign: TextAlign.center,
        style: TextStyle(color: AppColors.inkSoft, height: 1.4),
      ),
      const SizedBox(height: 24),
      FilledButton(onPressed: () => context.go('/login'), child: const Text('Back to sign in')),
      TextButton(
        onPressed: () => setState(() => _sent = false),
        child: const Text('Use a different email'),
      ),
    ]);
  }
}
