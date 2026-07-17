import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';
import 'theme/app_theme.dart';
import 'theme/theme_controller.dart';

class PeerTuteApp extends StatelessWidget {
  const PeerTuteApp({super.key, required this.router});
  final GoRouter router;

  @override
  Widget build(BuildContext context) {
    final themeController = context.watch<ThemeController>();
    return MaterialApp.router(
      title: 'PeerTute',
      debugShowCheckedModeBanner: false,
      theme: buildAppTheme(Brightness.light),
      darkTheme: buildAppTheme(Brightness.dark),
      themeMode: themeController.mode,
      routerConfig: router,
      // Forces every descendant (all routed screens) to fully rebuild on a theme
      // change, so any `AppColors.x` read outside the Theme system (icons, gradients,
      // raw TextStyle colors) can never go stale on a widget that wouldn't otherwise
      // rebuild. Keying only this subtree — not MaterialApp.router itself — preserves
      // GoRouter's navigation state (current route) across a theme toggle.
      builder: (context, child) => KeyedSubtree(
        key: ValueKey(themeController.effectiveBrightness),
        child: child!,
      ),
    );
  }
}

class SplashScreen extends StatelessWidget {
  const SplashScreen({super.key});
  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Center(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Container(
            width: 60, height: 60,
            decoration: BoxDecoration(
              gradient: LinearGradient(colors: [AppColors.teal, AppColors.tealDark]),
              borderRadius: BorderRadius.circular(16),
            ),
            child: const Icon(Icons.school_rounded, color: Colors.white, size: 34),
          ),
          const SizedBox(height: 24),
          const SizedBox(
            width: 22, height: 22,
            child: CircularProgressIndicator(strokeWidth: 2.4),
          ),
        ]),
      ),
    );
  }
}
