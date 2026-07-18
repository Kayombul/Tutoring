// app/lib/auth/google_sign_in_button.dart
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:provider/provider.dart';
import '../core/api_client.dart';
import '../core/config.dart';
import '../shared/widgets.dart';
import 'auth_service.dart';
import 'screens/complete_google_signup_screen.dart';

/// "Continue with Google" — used on both the login and signup screens (the server-side
/// endpoint handles login vs. signup transparently; this button doesn't distinguish them).
class GoogleSignInButton extends StatefulWidget {
  const GoogleSignInButton({super.key});
  @override
  State<GoogleSignInButton> createState() => _GoogleSignInButtonState();
}

class _GoogleSignInButtonState extends State<GoogleSignInButton> {
  bool _busy = false;

  Future<void> _handleSignIn() async {
    setState(() => _busy = true);
    try {
      final googleSignIn = GoogleSignIn.instance;
      await googleSignIn.initialize(
        clientId: kIsWeb ? AppConfig.googleWebClientId : null,
      );
      final account = await googleSignIn.authenticate();
      final idToken = account.authentication.idToken;
      if (idToken == null) {
        throw ApiException(0, 'Google did not return a sign-in token. Try again.');
      }

      if (!mounted) return;
      final result = await context.read<AuthService>().googleSignIn(idToken);
      if (!mounted) return;
      if (result.outcome == GoogleSignInOutcome.needsPhone) {
        await Navigator.of(context).push(MaterialPageRoute(
          builder: (_) => CompleteGoogleSignupScreen(pendingToken: result.pendingToken!),
        ));
      }
      // outcome == loggedIn: tokens are applied; the router's auth-gate redirect
      // (refreshListenable: auth in app_router.dart) takes over automatically.
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return OutlinedButton.icon(
      onPressed: _busy ? null : _handleSignIn,
      icon: _busy
          ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2.2))
          : const Icon(Icons.g_mobiledata_rounded, size: 24),
      label: const Text('Continue with Google'),
    );
  }
}
