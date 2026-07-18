// app/lib/auth/screens/complete_google_signup_screen.dart
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import '../auth_service.dart';

/// Shown once, right after a brand-new Google sign-up — the account can't be created
/// server-side until we have a phone number (used for mobile-money if the user tutors).
class CompleteGoogleSignupScreen extends StatefulWidget {
  const CompleteGoogleSignupScreen({super.key, required this.pendingToken});
  final String pendingToken;

  @override
  State<CompleteGoogleSignupScreen> createState() => _CompleteGoogleSignupScreenState();
}

class _CompleteGoogleSignupScreenState extends State<CompleteGoogleSignupScreen> {
  final _form = GlobalKey<FormState>();
  final _phone = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _phone.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    try {
      await context.read<AuthService>().completeGoogleSignup(
            pendingToken: widget.pendingToken,
            phone: _phone.text.trim(),
          );
      if (mounted) context.go('/');
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Almost done')),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Form(
                key: _form,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text('One more thing', style: Theme.of(context).textTheme.headlineSmall),
                    const SizedBox(height: 6),
                    Text('Your phone number is used for mobile-money if you tutor.',
                        style: TextStyle(color: AppColors.inkSoft)),
                    const SizedBox(height: 24),
                    TextFormField(
                      controller: _phone,
                      keyboardType: TextInputType.phone,
                      autofocus: true,
                      decoration: const InputDecoration(labelText: 'Phone (e.g. +2609…)'),
                      validator: (v) => (v == null || !RegExp(r'^\+?[0-9]{7,15}$').hasMatch(v.trim()))
                          ? '7–15 digits, optional +'
                          : null,
                      onFieldSubmitted: (_) => _submit(),
                    ),
                    const SizedBox(height: 22),
                    FilledButton(
                      onPressed: _busy ? null : _submit,
                      child: _busy
                          ? const SizedBox(
                              height: 20,
                              width: 20,
                              child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
                          : const Text('Continue'),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
