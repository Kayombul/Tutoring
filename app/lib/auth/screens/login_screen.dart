import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';
import '../../shared/validators.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import '../auth_service.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _form = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _password = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    try {
      await context.read<AuthService>().logIn(
            // Trimmed and lowercased to match the server's NormalizedEmail transform. The
            // trim is what matters: a trailing space from autofill or a paste missed the
            // account lookup and read to the user as a wrong password.
            email: _email.text.trim().toLowerCase(),
            password: _password.text,
          );
      // Router redirect takes over on success.
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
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
                    const _Brand(),
                    const SizedBox(height: 32),
                    Text('Welcome back', style: Theme.of(context).textTheme.headlineSmall),
                    const SizedBox(height: 6),
                    Text('Sign in to find a tutor or manage your sessions.',
                        style: TextStyle(color: AppColors.inkSoft)),
                    const SizedBox(height: 24),
                    TextFormField(
                      controller: _email,
                      keyboardType: TextInputType.emailAddress,
                      autofillHints: const [AutofillHints.email],
                      autocorrect: false,
                      decoration: const InputDecoration(labelText: 'Email'),
                      validator: Validators.email,
                    ),
                    const SizedBox(height: 14),
                    TextFormField(
                      controller: _password,
                      obscureText: true,
                      autofillHints: const [AutofillHints.password],
                      decoration: const InputDecoration(labelText: 'Password'),
                      validator: (v) => (v == null || v.isEmpty) ? 'Enter your password' : null,
                      onFieldSubmitted: (_) => _submit(),
                    ),
                    const SizedBox(height: 22),
                    FilledButton(
                      onPressed: _busy ? null : _submit,
                      child: _busy
                          ? const SizedBox(
                              height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
                          : const Text('Sign in'),
                    ),
                    Align(
                      alignment: Alignment.centerRight,
                      child: TextButton(
                        onPressed: () => context.go('/forgot-password'),
                        child: const Text('Forgot password?'),
                      ),
                    ),
                    const SizedBox(height: 6),
                    // Google Sign-In deferred past V1 (2026-07-21) — no Google Cloud OAuth
                    // credentials configured yet. The button/backend code is untouched
                    // (see google_sign_in_button.dart); re-add this block when ready.
                    Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                      Text('New to PeerTute?', style: TextStyle(color: AppColors.inkSoft)),
                      TextButton(onPressed: () => context.go('/signup'), child: const Text('Create an account')),
                    ]),
                    const SizedBox(height: 8),
                    Center(
                      child: Text(
                        'by Funtiva Tech',
                        style: TextStyle(color: AppColors.inkSoft, fontSize: 12, letterSpacing: 0.2),
                      ),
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

class _Brand extends StatelessWidget {
  const _Brand();
  @override
  Widget build(BuildContext context) {
    return Row(children: [
      Container(
        width: 46, height: 46,
        decoration: BoxDecoration(
          gradient: LinearGradient(colors: [AppColors.teal, AppColors.tealDark]),
          borderRadius: BorderRadius.circular(13),
        ),
        child: const Icon(Icons.school_rounded, color: Colors.white, size: 26),
      ),
      const SizedBox(width: 12),
      Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Text('PeerTute', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, letterSpacing: -0.3)),
        Text('Learn from your peers', style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5)),
      ]),
    ]);
  }
}
