import 'package:go_router/go_router.dart';
import '../app.dart';
import '../auth/auth_service.dart';
import '../auth/screens/forgot_password_screen.dart';
import '../auth/screens/guidelines_gate_screen.dart';
import '../auth/screens/login_screen.dart';
import '../auth/screens/reset_password_screen.dart';
import '../auth/screens/signup_screen.dart';
import '../features/shell/app_shell.dart';

/// Routing with an auth gate. While the session is being restored we show a splash;
/// signed-out users are sent to /login; signed-in users can't sit on the auth screens.
GoRouter createRouter(AuthService auth) {
  return GoRouter(
    initialLocation: '/',
    refreshListenable: auth,
    redirect: (context, state) {
      final loc = state.matchedLocation;
      if (auth.initializing) return loc == '/splash' ? null : '/splash';

      // Password reset belongs here too: both screens are reached while signed out, and
      // /reset-password in particular is opened straight from an emailed link, so the gate
      // must not bounce it to /login and discard the token in the query string.
      final onAuthScreen =
          loc == '/login' || loc == '/signup' || loc == '/forgot-password' || loc == '/reset-password';
      if (!auth.isAuthenticated) return onAuthScreen ? null : '/login';
      // One exception to "signed-in users can't sit on the auth screens": someone who is
      // still signed in on this device but resetting their password needs to reach the
      // form, not be redirected home.
      if (loc == '/reset-password') return null;

      // The guidelines gate (URGENT_BUGS item 12) sits between being signed in and being
      // able to use anything. Placed after the auth checks and before every other route so
      // a deep link, a restored navigation stack, or a manual URL on web all land here
      // while anything is outstanding. Redirecting *away* from /guidelines once nothing is
      // outstanding is what moves the user on after they agree.
      if (auth.needsGuidelines) return loc == '/guidelines' ? null : '/guidelines';
      if (loc == '/guidelines') return '/';

      if (onAuthScreen || loc == '/splash') return '/';
      return null;
    },
    routes: [
      GoRoute(path: '/splash', builder: (_, _) => const SplashScreen()),
      GoRoute(path: '/login', builder: (_, _) => const LoginScreen()),
      GoRoute(path: '/signup', builder: (_, _) => const SignupScreen()),
      GoRoute(path: '/forgot-password', builder: (_, _) => const ForgotPasswordScreen()),
      GoRoute(
        path: '/reset-password',
        builder: (_, state) => ResetPasswordScreen(token: state.uri.queryParameters['token'] ?? ''),
      ),
      GoRoute(path: '/guidelines', builder: (_, _) => const GuidelinesGateScreen()),
      GoRoute(path: '/', builder: (_, _) => const AppShell()),
    ],
  );
}
