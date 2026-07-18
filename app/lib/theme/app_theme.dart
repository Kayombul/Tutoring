import 'package:flutter/material.dart';

/// One brightness's worth of PeerTute brand + semantic colours. Both [_light] and
/// [_dark] are the single source of truth — [AppColors]'s static getters and
/// [buildAppTheme] both read from here, so there is exactly one place the palette
/// is defined.
class _Palette {
  const _Palette({
    required this.teal,
    required this.tealDark,
    required this.honey,
    required this.ink,
    required this.inkSoft,
    required this.surface,
    required this.card,
    required this.line,
    required this.ok,
    required this.okBg,
    required this.warn,
    required this.warnBg,
    required this.danger,
    required this.dangerBg,
    required this.neutral,
    required this.neutralBg,
  });

  final Color teal, tealDark, honey, ink, inkSoft, surface, card, line;
  final Color ok, okBg, warn, warnBg, danger, dangerBg, neutral, neutralBg;
}

const _light = _Palette(
  teal: Color(0xFF0E8074),
  tealDark: Color(0xFF0B615A),
  honey: Color(0xFFE0A02E),
  ink: Color(0xFF1B2422),
  inkSoft: Color(0xFF5A6866),
  surface: Color(0xFFFBF9F5), // warm off-white
  card: Color(0xFFFFFFFF),
  line: Color(0xFFE9E5DD),
  ok: Color(0xFF157F5B),
  okBg: Color(0xFFE4F3EC),
  warn: Color(0xFF9A6412),
  warnBg: Color(0xFFFBF0DA),
  danger: Color(0xFFB4392B),
  dangerBg: Color(0xFFFBE9E6),
  neutral: Color(0xFF5A6866),
  neutralBg: Color(0xFFEFEBE3),
);

const _dark = _Palette(
  teal: Color(0xFF5DCAA5),
  tealDark: Color(0xFF3FA184),
  honey: Color(0xFFF0B84A),
  ink: Color(0xFFEDEAE3),
  inkSoft: Color(0xFF9BA8A5),
  surface: Color(0xFF12181A),
  card: Color(0xFF1B2320),
  line: Color(0xFF2C3532),
  ok: Color(0xFF5DCAA5),
  okBg: Color(0xFF123D2E),
  warn: Color(0xFFF0B84A),
  warnBg: Color(0xFF3D2F10),
  danger: Color(0xFFE87F72),
  dangerBg: Color(0xFF3D1815),
  neutral: Color(0xFF9BA8A5),
  neutralBg: Color(0xFF262B27),
);

_Palette _paletteFor(Brightness b) => b == Brightness.dark ? _dark : _light;

/// PeerTute brand + semantic colours. Teal anchors the brand (shared with the admin
/// console); honey is the warm accent for highlights, ratings, and the Phase-2 XP hooks.
///
/// Every field is a getter over the palette for the current [setBrightness] value, so
/// every existing `AppColors.x` call site across the app repaints correctly on a theme
/// change without being rewritten — [ThemeController] keeps this in sync with the
/// active [ThemeMode] and, in system mode, the live platform brightness.
class AppColors {
  static Brightness _brightness = Brightness.light;

  static void setBrightness(Brightness b) => _brightness = b;

  static _Palette get _p => _paletteFor(_brightness);

  static Color get teal => _p.teal;
  static Color get tealDark => _p.tealDark;
  static Color get honey => _p.honey;
  static Color get ink => _p.ink;
  static Color get inkSoft => _p.inkSoft;
  static Color get surface => _p.surface;
  static Color get card => _p.card;
  static Color get line => _p.line;

  // Semantic status (approved/active, pending/grace, flagged/expired, neutral).
  static Color get ok => _p.ok;
  static Color get okBg => _p.okBg;
  static Color get warn => _p.warn;
  static Color get warnBg => _p.warnBg;
  static Color get danger => _p.danger;
  static Color get dangerBg => _p.dangerBg;
  static Color get neutral => _p.neutral;
  static Color get neutralBg => _p.neutralBg;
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

/// Builds the [ThemeData] for one brightness. Called twice — once for
/// [MaterialApp.theme], once for [MaterialApp.darkTheme] — so it takes the palette
/// as a parameter rather than reading the mutable [AppColors] global, keeping both
/// ThemeData trees deterministic regardless of the app's current brightness.
ThemeData buildAppTheme(Brightness brightness) {
  final p = _paletteFor(brightness);

  final scheme = ColorScheme.fromSeed(
    seedColor: p.teal,
    brightness: brightness,
  ).copyWith(
    primary: p.teal,
    secondary: p.honey,
    surface: p.surface,
    onSurface: p.ink,
  );

  const radius = 16.0;
  final base = ThemeData(useMaterial3: true, colorScheme: scheme);

  return base.copyWith(
    scaffoldBackgroundColor: p.surface,
    textTheme: base.textTheme
        .apply(bodyColor: p.ink, displayColor: p.ink)
        .copyWith(
          // These four overrides replace the whole TextStyle object (copyWith does not
          // merge), so each must repeat `color: p.ink` explicitly — otherwise they'd
          // silently drop the .apply() color above and fall back to an unresolved
          // color that happens to read fine in light mode (dark-on-light either way)
          // but renders low-contrast in dark mode.
          headlineSmall: TextStyle(color: p.ink, fontWeight: FontWeight.w700, letterSpacing: -0.3),
          titleLarge: TextStyle(color: p.ink, fontWeight: FontWeight.w700, letterSpacing: -0.2),
          titleMedium: TextStyle(color: p.ink, fontWeight: FontWeight.w600),
          labelLarge: TextStyle(color: p.ink, fontWeight: FontWeight.w600),
        ),
    appBarTheme: AppBarTheme(
      backgroundColor: p.surface,
      foregroundColor: p.ink,
      elevation: 0,
      scrolledUnderElevation: 0.5,
      centerTitle: false,
      titleTextStyle: TextStyle(
        color: p.ink, fontSize: 19, fontWeight: FontWeight.w700, letterSpacing: -0.2),
    ),
    cardTheme: CardThemeData(
      color: p.card,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(radius),
        side: BorderSide(color: p.line),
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
        foregroundColor: p.ink,
        side: BorderSide(color: p.line),
        textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: p.card,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 15),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: BorderSide(color: p.line),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: BorderSide(color: p.line),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: BorderSide(color: p.teal, width: 1.6),
      ),
    ),
    chipTheme: base.chipTheme.copyWith(
      backgroundColor: p.neutralBg,
      side: BorderSide.none,
      labelStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12.5),
    ),
    dividerTheme: DividerThemeData(color: p.line, thickness: 1, space: 1),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: p.card,
      indicatorColor: p.teal.withValues(alpha: 0.12),
      elevation: 0,
      height: 66,
      labelTextStyle: WidgetStateProperty.all(
        const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600),
      ),
    ),
  );
}
