import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'app_theme.dart';

/// Persisted light/dark/system theme preference. Mirrors AuthService's shape (a
/// ChangeNotifier the app root listens to) and ApiClient's persistence pattern
/// (SharedPreferences, injected in the constructor).
class ThemeController extends ChangeNotifier with WidgetsBindingObserver {
  ThemeController(this._prefs) {
    WidgetsBinding.instance.addObserver(this);
  }

  static const _kThemeMode = 'pt_theme_mode';
  final SharedPreferences _prefs;

  ThemeMode _mode = ThemeMode.system;
  ThemeMode get mode => _mode;

  /// The brightness actually in effect right now — resolves 'system' against the
  /// current platform setting. AppColors' static getters read this (via
  /// AppColors.setBrightness) so raw AppColors.x call sites outside the Theme
  /// system repaint correctly too.
  Brightness get effectiveBrightness => switch (_mode) {
        ThemeMode.light => Brightness.light,
        ThemeMode.dark => Brightness.dark,
        ThemeMode.system => WidgetsBinding.instance.platformDispatcher.platformBrightness,
      };

  /// Load the persisted preference (or default to system) — call once before runApp
  /// so the first frame already renders the right theme.
  Future<void> load() async {
    _mode = _decode(_prefs.getString(_kThemeMode));
    AppColors.setBrightness(effectiveBrightness);
  }

  Future<void> setMode(ThemeMode mode) async {
    if (_mode == mode) return;
    _mode = mode;
    await _prefs.setString(_kThemeMode, _encode(mode));
    AppColors.setBrightness(effectiveBrightness);
    notifyListeners();
  }

  @override
  void didChangePlatformBrightness() {
    if (_mode == ThemeMode.system) {
      AppColors.setBrightness(effectiveBrightness);
      notifyListeners();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  static ThemeMode _decode(String? v) => switch (v) {
        'light' => ThemeMode.light,
        'dark' => ThemeMode.dark,
        _ => ThemeMode.system,
      };

  static String _encode(ThemeMode m) => switch (m) {
        ThemeMode.light => 'light',
        ThemeMode.dark => 'dark',
        ThemeMode.system => 'system',
      };
}
