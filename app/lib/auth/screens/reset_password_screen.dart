import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';
import '../../shared/validators.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import '../auth_service.dart';

/// Set a new password from an emailed link (URGENT_BUGS item 3).
///
/// The token arrives as `?token=` on `/reset-password`, which is why this is a real route
/// rather than a pushed screen — the emailed link has to land somewhere.
///
/// Deliberately does not sign the user in afterwards. The server revokes every session on
/// reset (the usual reason to reset is believing someone else has your password), so the
/// user signs in again with the password they just chose, which also proves it took.
class ResetPasswordScreen extends StatefulWidget {
  const ResetPasswordScreen({super.key, required this.token});

  /// Empty when someone reaches the route without a link.
  final String token;

  @override
  State<ResetPasswordScreen> createState() => _ResetPasswordScreenState();
}

class _ResetPasswordScreenState extends State<ResetPasswordScreen> {
  final _form = GlobalKey<FormState>();
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  bool _busy = false;
  bool _showPassword = false;
  bool _done = false;

  @override
  void dispose() {
    _password.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    try {
      await context.read<AuthService>().resetPassword(
            token: widget.token,
            password: _password.text,
          );
      if (mounted) setState(() => _done = true);
    } catch (e) {
      // Covers the expired/used/unknown-token case, which the server reports as one
      // message on purpose.
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('New password')),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(24, 0, 24, 24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: widget.token.isEmpty
                  ? _missingToken()
                  : _done
                      ? _success()
                      : _formBody(),
            ),
          ),
        ),
      ),
    );
  }

  Widget _missingToken() {
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Icon(Icons.link_off_rounded, size: 48, color: AppColors.warn),
      const SizedBox(height: 16),
      Text('This link is incomplete', textAlign: TextAlign.center, style: Theme.of(context).textTheme.headlineSmall),
      const SizedBox(height: 8),
      Text('Open the reset link straight from the email — copying part of it leaves the code behind.',
          textAlign: TextAlign.center, style: TextStyle(color: AppColors.inkSoft, height: 1.4)),
      const SizedBox(height: 24),
      FilledButton(
        onPressed: () => context.go('/forgot-password'),
        child: const Text('Request a new link'),
      ),
    ]);
  }

  Widget _success() {
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Icon(Icons.lock_reset_rounded, size: 48, color: AppColors.ok),
      const SizedBox(height: 16),
      Text('Password updated', textAlign: TextAlign.center, style: Theme.of(context).textTheme.headlineSmall),
      const SizedBox(height: 8),
      Text('You’ve been signed out everywhere else. Sign in with your new password.',
          textAlign: TextAlign.center, style: TextStyle(color: AppColors.inkSoft, height: 1.4)),
      const SizedBox(height: 24),
      FilledButton(onPressed: () => context.go('/login'), child: const Text('Sign in')),
    ]);
  }

  Widget _formBody() {
    return Form(
      key: _form,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('Choose a new password', style: Theme.of(context).textTheme.headlineSmall),
        const SizedBox(height: 6),
        Text('Pick something you’ll remember — you’ll be signed out of every device.',
            style: TextStyle(color: AppColors.inkSoft, height: 1.4)),
        const SizedBox(height: 24),
        TextFormField(
          controller: _password,
          obscureText: !_showPassword,
          autofocus: true,
          textInputAction: TextInputAction.next,
          autofillHints: const [AutofillHints.newPassword],
          decoration: InputDecoration(
            labelText: 'New password',
            helperText: 'At least 8 characters, with a letter and a number',
            suffixIcon: IconButton(
              onPressed: () => setState(() => _showPassword = !_showPassword),
              icon: Icon(_showPassword ? Icons.visibility_off_rounded : Icons.visibility_rounded),
              tooltip: _showPassword ? 'Hide password' : 'Show password',
            ),
          ),
          validator: Validators.password,
          onChanged: (_) {
            if (_confirm.text.isNotEmpty) _form.currentState?.validate();
          },
        ),
        const SizedBox(height: 14),
        TextFormField(
          controller: _confirm,
          obscureText: !_showPassword,
          decoration: const InputDecoration(labelText: 'Confirm new password'),
          validator: (v) => Validators.confirmPassword(v, _password.text),
          onFieldSubmitted: (_) => _submit(),
        ),
        const SizedBox(height: 22),
        FilledButton(
          onPressed: _busy ? null : _submit,
          child: _busy
              ? const SizedBox(
                  height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
              : const Text('Set new password'),
        ),
      ]),
    );
  }
}
