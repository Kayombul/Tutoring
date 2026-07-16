import 'package:go_router/go_router.dart';
import '../app.dart';
import '../auth/auth_service.dart';
import '../auth/screens/login_screen.dart';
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

      final onAuthScreen = loc == '/login' || loc == '/signup';
      if (!auth.isAuthenticated) return onAuthScreen ? null : '/login';
      if (onAuthScreen || loc == '/splash') return '/';
      return null;
    },
    routes: [
      GoRoute(path: '/splash', builder: (_, _) => const SplashScreen()),
      GoRoute(path: '/login', builder: (_, _) => const LoginScreen()),
      GoRoute(path: '/signup', builder: (_, _) => const SignupScreen()),
      GoRoute(path: '/', builder: (_, _) => const AppShell()),
    ],
  );
}
