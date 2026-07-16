import 'package:flutter/material.dart';

/// PeerTute brand + semantic colours. Teal anchors the brand (shared with the admin
/// console); honey is the warm accent for highlights, ratings, and the Phase-2 XP hooks.
class AppColors {
  static const teal = Color(0xFF0E8074);
  static const tealDark = Color(0xFF0B615A);
  static const honey = Color(0xFFE0A02E);
  static const ink = Color(0xFF1B2422);
  static const inkSoft = Color(0xFF5A6866);
  static const surface = Color(0xFFFBF9F5); // warm off-white
  static const card = Color(0xFFFFFFFF);
  static const line = Color(0xFFE9E5DD);

  // Semantic status (approved/active, pending/grace, flagged/expired, neutral).
  static const ok = Color(0xFF157F5B);
  static const okBg = Color(0xFFE4F3EC);
  static const warn = Color(0xFF9A6412);
  static const warnBg = Color(0xFFFBF0DA);
  static const danger = Color(0xFFB4392B);
  static const dangerBg = Color(0xFFFBE9E6);
  static const neutral = Color(0xFF5A6866);
  static const neutralBg = Color(0xFFEFEBE3);
}

/// A tone for a status pill/badge, derived from a backend status string.
enum StatusTone { ok, warn, danger, neutral }

StatusTone toneFor(String status) {
  switch (status) {
    case 'approved':
    case 'active':
    case 'closed':
    case 'successful':
    case 'reviewed':
      return StatusTone.ok;
    case 'pending':
    case 'grace':
    case 'trial':
    case 'requested':
    case 'disputed':
      return StatusTone.warn;
    case 'banned':
    case 'expired':
    case 'rejected':
    case 'failed':
    case 'cancelled':
    case 'stalled':
    case 'staff_flagged':
      return StatusTone.danger;
    default:
      return StatusTone.neutral;
  }
}

ThemeData buildAppTheme() {
  final scheme = ColorScheme.fromSeed(
    seedColor: AppColors.teal,
    brightness: Brightness.light,
  ).copyWith(
    primary: AppColors.teal,
    secondary: AppColors.honey,
    surface: AppColors.surface,
    onSurface: AppColors.ink,
  );

  const radius = 16.0;
  final base = ThemeData(useMaterial3: true, colorScheme: scheme);

  return base.copyWith(
    scaffoldBackgroundColor: AppColors.surface,
    textTheme: base.textTheme
        .apply(bodyColor: AppColors.ink, displayColor: AppColors.ink)
        .copyWith(
          headlineSmall: const TextStyle(fontWeight: FontWeight.w700, letterSpacing: -0.3),
          titleLarge: const TextStyle(fontWeight: FontWeight.w700, letterSpacing: -0.2),
          titleMedium: const TextStyle(fontWeight: FontWeight.w600),
          labelLarge: const TextStyle(fontWeight: FontWeight.w600),
        ),
    appBarTheme: const AppBarTheme(
      backgroundColor: AppColors.surface,
      foregroundColor: AppColors.ink,
      elevation: 0,
      scrolledUnderElevation: 0.5,
      centerTitle: false,
      titleTextStyle: TextStyle(
        color: AppColors.ink, fontSize: 19, fontWeight: FontWeight.w700, letterSpacing: -0.2),
    ),
    cardTheme: CardThemeData(
      color: AppColors.card,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(radius),
        side: const BorderSide(color: AppColors.line),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size(0, 52),
        textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(0, 52),
        foregroundColor: AppColors.ink,
        side: const BorderSide(color: AppColors.line),
        textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: AppColors.card,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 15),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: const BorderSide(color: AppColors.line),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: const BorderSide(color: AppColors.line),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: const BorderSide(color: AppColors.teal, width: 1.6),
      ),
    ),
    chipTheme: base.chipTheme.copyWith(
      backgroundColor: AppColors.neutralBg,
      side: BorderSide.none,
      labelStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12.5),
    ),
    dividerTheme: const DividerThemeData(color: AppColors.line, thickness: 1, space: 1),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: AppColors.card,
      indicatorColor: AppColors.teal.withValues(alpha: 0.12),
      elevation: 0,
      height: 66,
      labelTextStyle: WidgetStateProperty.all(
        const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600),
      ),
    ),
  );
}
