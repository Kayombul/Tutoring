# Light/Dark Theme Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a system-following, manually-overridable light/dark theme to both the Flutter app and the React admin console, using PeerTute's existing brand colors in both modes.

**Architecture:** Flutter keeps every existing `AppColors.x` call site unchanged (Option B) by turning `AppColors`'s `static const` fields into static getters backed by a single `_Palette` source of truth, switched by a `ThemeController` (`ChangeNotifier` + `shared_preferences`, mirroring `AuthService`/`ApiClient`'s existing shape). A `KeyedSubtree` keyed on the resolved brightness forces a full subtree rebuild on every theme change so no `AppColors.x` read can go stale. Admin reuses its existing centralized CSS custom properties with a parallel `[data-theme="dark"]` block, toggled via a `data-theme` attribute set by a tiny inline bootstrap script (no flash-of-wrong-theme) plus a `theme.ts` module for live OS-follow and persistence.

**Tech Stack:** Flutter 3.44.6/Dart 3.12.2 (`provider`, `shared_preferences`, already deps — no new packages); React + Vite admin (no new deps — plain CSS custom properties + `localStorage`).

**Spec:** `documentation/specs/2026-07-17-dark-mode-design.md`

## Global Constraints

- **Shell:** Windows PowerShell 5.1 + Git Bash. Call `npm` bare (`& npm` mangles to `pm`). Foreground `Start-Sleep` is blocked — poll with a Bash `until` loop.
- **Flutter SDK** 3.44.6 / Dart 3.12.2 at `C:\Users\Administrator\flutter` — NOT on PATH; prepend `C:\Users\Administrator\flutter\bin` to `$env:PATH` in every command.
- **Repo is git-initialized**, branch off `main` for this work. Create real commits at each task checkpoint.
- **Admin Vite TS:** `erasableSyntaxOnly` (no constructor param-properties) + `verbatimModuleSyntax` (inline `type` imports) + `noUnusedLocals`.
- **No new dependencies** on either platform — `shared_preferences` (Flutter) and `localStorage`/`matchMedia` (web) already cover persistence and system-preference detection.
- **Color values are exact and must be used verbatim** — see the tables in the spec (`documentation/specs/2026-07-17-dark-mode-design.md`), reproduced inline in each task below where needed.
- **Flutter web pixel-verification gotchas** (from prior features): CanvasKit only stabilizes after opening a **fresh** Browser-pane tab and **reloading once** so it re-measures an already-resized mobile viewport; after that, clicks map 1:1 to screenshot pixels (no DPR division needed).

---

## File Structure

**Flutter (`app/`) — new**
- `lib/theme/theme_controller.dart` — `ThemeController` (persisted `ThemeMode`, resolves effective `Brightness`, listens for OS brightness changes).
- `test/theme_test.dart` — unit test for the reactive `AppColors` palette.

**Flutter — modified**
- `lib/theme/app_theme.dart` — `AppColors` becomes static getters over a shared `_Palette`; `buildAppTheme()` takes a `Brightness` parameter.
- `lib/app.dart` — `MaterialApp.router` gets `theme`/`darkTheme`/`themeMode` + a `KeyedSubtree` rebuild trigger; `SplashScreen`'s `const LinearGradient` loses its `const`.
- `lib/main.dart` — construct + load `ThemeController` before `runApp`, add to the provider tree.
- `lib/features/profile/profile_screen.dart` — new "Appearance" section (System/Light/Dark `SegmentedButton`).
- Various screen files under `lib/` — mechanical `const`-keyword removals wherever `flutter analyze` reports a const-context violation after Task 1 (discovered via the compiler, not pre-enumerated — see Task 1 Step 6).

**Admin (`admin/`) — new**
- `src/theme.ts` — resolve/persist/apply theme; live OS-follow via `matchMedia`.

**Admin — modified**
- `src/styles.css` — `[data-theme="dark"]` block mirroring every `:root` custom property; small `.theme-toggle` styles.
- `index.html` — inline bootstrap `<script>` that sets `data-theme` before first paint (no FOUC); `color-scheme` meta widened to `light dark`.
- `src/main.tsx` — import `./theme` for its side effects (live OS-follow listener).
- `src/ui.tsx` — new `sun`/`moon`/`monitor` icon paths; new `ThemeToggle` component.
- `src/app/Layout.tsx` — render `<ThemeToggle />` next to the existing Sign out button.

---

## Task 1: Reactive `AppColors` palette + `buildAppTheme` rewrite (Flutter)

**Files:**
- Modify: `app/lib/theme/app_theme.dart`
- Test: `app/test/theme_test.dart`
- Modify (mechanical, compiler-driven): any Flutter file `flutter analyze` flags after this change

**Interfaces:**
- Produces: `AppColors.setBrightness(Brightness)` (static method); `AppColors.teal`/`.tealDark`/`.honey`/`.ink`/`.inkSoft`/`.surface`/`.card`/`.line`/`.ok`/`.okBg`/`.warn`/`.warnBg`/`.danger`/`.dangerBg`/`.neutral`/`.neutralBg` (now static **getters**, same names/types as before — `Color`); `buildAppTheme(Brightness brightness)` (was `buildAppTheme()`, no params).

- [ ] **Step 1: Write the failing test**

Create `app/test/theme_test.dart`:
```dart
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:peertute/theme/app_theme.dart';

void main() {
  test('AppColors reflects the current brightness', () {
    AppColors.setBrightness(Brightness.light);
    expect(AppColors.teal, const Color(0xFF0E8074));
    expect(AppColors.surface, const Color(0xFFFBF9F5));

    AppColors.setBrightness(Brightness.dark);
    expect(AppColors.teal, const Color(0xFF5DCAA5));
    expect(AppColors.surface, const Color(0xFF12181A));

    AppColors.setBrightness(Brightness.light); // reset for any other test in this run
  });
}
```

- [ ] **Step 2: Run test to verify it fails**

Run (PowerShell, Flutter on PATH): `$env:PATH = "C:\Users\Administrator\flutter\bin;" + $env:PATH; cd app; flutter test test/theme_test.dart`
Expected: FAIL — `AppColors.setBrightness` is not defined (compile error), since `AppColors` fields are still `static const`.

- [ ] **Step 3: Rewrite `app/lib/theme/app_theme.dart` in full**

Replace the entire file content with:
```dart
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
          headlineSmall: const TextStyle(fontWeight: FontWeight.w700, letterSpacing: -0.3),
          titleLarge: const TextStyle(fontWeight: FontWeight.w700, letterSpacing: -0.2),
          titleMedium: const TextStyle(fontWeight: FontWeight.w600),
          labelLarge: const TextStyle(fontWeight: FontWeight.w600),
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
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd app; flutter test test/theme_test.dart`
Expected: PASS (1 test).

- [ ] **Step 5: Run `flutter analyze` and note every error**

Run: `cd app; flutter analyze`
Expected: a list of compile errors of the shape `Error: Not a constant expression.` or `error - The default value of an optional parameter must be constant - const_with_non_constant_argument` at every call site that puts `AppColors.x` inside a `const` constructor (directly, e.g. `const Icon(color: AppColors.teal)`, or as part of a bigger `const` literal). `app.dart`'s `SplashScreen` (the `const LinearGradient(colors: [AppColors.teal, AppColors.tealDark])`) is expected to be in this list too — leave it for now, it will be fixed in Task 3 when `app.dart` is rewritten anyway; note it and move on.

- [ ] **Step 6: Fix every reported error except `app.dart`, iterating to convergence**

For each error `flutter analyze` reports (outside `app.dart`): open the file at the reported line, find the smallest enclosing `const` keyword that makes the constructor/literal a compile-time constant, and delete that one `const` keyword (do not delete more than necessary — e.g. `const TextStyle(color: AppColors.inkSoft)` → `TextStyle(color: AppColors.inkSoft)`; if the `const` is on an outer widget wrapping a literal list like `const [ButtonSegment(...)]` that doesn't reference `AppColors`, leave it — only remove `const` from the specific constructor whose argument is now non-constant). Re-run `flutter analyze` after each batch of fixes; repeat until the only remaining errors are inside `app.dart`.

Do not use `dart format` on files you touch (avoid whole-file reflow) — just remove the flagged `const` keyword and leave everything else as-is.

- [ ] **Step 7: Confirm convergence**

Run: `cd app; flutter analyze`
Expected: zero errors/warnings except ones located in `app.dart` (there should be exactly the `SplashScreen` `LinearGradient` one from Step 5 — confirm no other file still errors).

- [ ] **Step 8: Commit**

```bash
git add app/lib/theme/app_theme.dart app/test/theme_test.dart
git add -u app/lib
git commit -m "feat(app): make AppColors a reactive palette for light/dark theming

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```
(`git add -u app/lib` stages the mechanical const-removal edits from Step 6 across whichever files were touched; `app.dart` will still show its one remaining analyze error until Task 3 — that's expected, do not attempt to fix it here.)

---

## Task 2: `ThemeController` (Flutter)

**Files:**
- Create: `app/lib/theme/theme_controller.dart`

**Interfaces:**
- Consumes: `AppColors.setBrightness(Brightness)` (Task 1).
- Produces: `class ThemeController extends ChangeNotifier` with `ThemeMode get mode`, `Brightness get effectiveBrightness`, `Future<void> load()`, `Future<void> setMode(ThemeMode mode)`.

- [ ] **Step 1: Write `theme_controller.dart`**

```dart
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
```

- [ ] **Step 2: Verify it compiles**

Run: `cd app; flutter analyze lib/theme/theme_controller.dart`
Expected: "No issues found!" (this file is not yet imported anywhere, so this only checks it's syntactically/type valid in isolation).

- [ ] **Step 3: Commit**

```bash
git add app/lib/theme/theme_controller.dart
git commit -m "feat(app): add ThemeController for persisted theme mode

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 3: Wire `ThemeController` into `main.dart` and `app.dart` (Flutter)

**Files:**
- Modify: `app/lib/app.dart`
- Modify: `app/lib/main.dart`

**Interfaces:**
- Consumes: `ThemeController` (Task 2), `AppColors`/`buildAppTheme(Brightness)` (Task 1).

- [ ] **Step 1: Rewrite `app/lib/app.dart` in full**

```dart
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
```

- [ ] **Step 2: Rewrite `app/lib/main.dart` in full**

```dart
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'app.dart';
import 'auth/auth_service.dart';
import 'core/api_client.dart';
import 'core/peer_api.dart';
import 'router/app_router.dart';
import 'theme/theme_controller.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final prefs = await SharedPreferences.getInstance();
  final api = ApiClient(prefs);
  final auth = AuthService(api);
  final theme = ThemeController(prefs);
  await theme.load();
  final router = createRouter(auth);

  runApp(
    MultiProvider(
      providers: [
        Provider<ApiClient>.value(value: api),
        Provider<PeerApi>.value(value: PeerApi(api)),
        ChangeNotifierProvider<AuthService>.value(value: auth),
        ChangeNotifierProvider<ThemeController>.value(value: theme),
      ],
      child: PeerTuteApp(router: router),
    ),
  );

  // Restore any existing session; the router shows a splash until this resolves.
  auth.bootstrap();
}
```

- [ ] **Step 3: Verify `flutter analyze` is fully clean**

Run: `cd app; flutter analyze`
Expected: "No issues found!" — this closes out the one remaining `app.dart` error left over from Task 1.

- [ ] **Step 4: Run the full test suite**

Run: `cd app; flutter test`
Expected: all tests pass (the existing `session_view_test.dart` suite plus `theme_test.dart` from Task 1).

- [ ] **Step 5: Commit**

```bash
git add app/lib/app.dart app/lib/main.dart
git commit -m "feat(app): wire ThemeController into MaterialApp theme/darkTheme/themeMode

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 4: "Appearance" section in Profile screen (Flutter)

**Files:**
- Modify: `app/lib/features/profile/profile_screen.dart`

**Interfaces:**
- Consumes: `ThemeController` (Task 2) via `context.watch<ThemeController>()` / `context.read<ThemeController>()`.

- [ ] **Step 1: Add the import and read the controller**

In `app/lib/features/profile/profile_screen.dart`, add to the imports:
```dart
import '../../theme/theme_controller.dart';
```
In `build()`, alongside the existing `final auth = context.watch<AuthService>();` line, add:
```dart
    final theme = context.watch<ThemeController>();
```

- [ ] **Step 2: Insert the Appearance section**

Insert a new section directly after the `if (user.isTutor) [...]` block (the "Tutoring" section) and before the final `const SizedBox(height: 28),` / Sign-out `FilledButton.tonalIcon` block, i.e. immediately before this existing code:
```dart
        const SizedBox(height: 28),
        FilledButton.tonalIcon(
```
insert:
```dart
        const SizedBox(height: 24),
        const SectionLabel('Appearance'),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text('Theme', style: TextStyle(fontWeight: FontWeight.w600)),
                SegmentedButton<ThemeMode>(
                  style: SegmentedButton.styleFrom(
                    visualDensity: VisualDensity.compact,
                    textStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                  ),
                  segments: const [
                    ButtonSegment(value: ThemeMode.system, label: Text('System')),
                    ButtonSegment(value: ThemeMode.light, label: Text('Light')),
                    ButtonSegment(value: ThemeMode.dark, label: Text('Dark')),
                  ],
                  selected: {theme.mode},
                  onSelectionChanged: (s) => context.read<ThemeController>().setMode(s.first),
                  showSelectedIcon: false,
                ),
              ],
            ),
          ),
        ),
```
(This mirrors the existing `_RoleSwitch` `SegmentedButton` pattern in `app_shell.dart`.)

- [ ] **Step 3: Verify**

Run: `cd app; flutter analyze`
Expected: "No issues found!"

- [ ] **Step 4: Commit**

```bash
git add app/lib/features/profile/profile_screen.dart
git commit -m "feat(app): add Appearance theme toggle to Profile screen

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 5: Admin dark CSS variables

**Files:**
- Modify: `admin/src/styles.css`

**Interfaces:**
- Produces: `[data-theme="dark"]` selector overriding every `:root` custom property listed below; `.theme-toggle` / `.theme-toggle-btn` classes (consumed by Task 7's `ThemeToggle` component).

- [ ] **Step 1: Add the dark variable block**

In `admin/src/styles.css`, immediately after the closing `}` of the existing `:root { ... }` block, insert:
```css
[data-theme="dark"] {
  --bg: #10161c;
  --surface: #171f28;
  --surface-2: #1d2731;
  --ink: #e7ebef;
  --ink-2: #a7b0bd;
  --ink-3: #78828f;
  --line: #2a3543;
  --line-strong: #384357;

  --brand: #5dcaa5;
  --brand-2: #3fa184;
  --brand-ink: #bdeee0;
  --brand-tint: #123d2e;

  --ok: #5dcaa5;      --ok-bg: #123d2e;      --ok-line: #1f5943;
  --warn: #f0b84a;    --warn-bg: #3d2f10;    --warn-line: #5c470f;
  --danger: #e87f72;  --danger-bg: #3d1815;  --danger-line: #5c2620;
  --neutral: #a7b0bd; --neutral-bg: #1d2731; --neutral-line: #2a3543;

  --focus: 0 0 0 3px rgba(93, 202, 165, 0.35);
}
```
Note: `--rail*` (sidebar), `--r*` (radii), `--shadow*`, `--sans`, `--mono` are intentionally **not** duplicated here — the rail is already a fixed dark palette in both modes, and the others are mode-independent per the design spec.

- [ ] **Step 2: Add theme-toggle component styles**

Anywhere convenient in `styles.css` (e.g. near other small control styles), add:
```css
.theme-toggle {
  display: flex;
  gap: 2px;
  padding: 2px;
  border: 0.5px solid var(--line);
  border-radius: var(--r-pill);
}
.theme-toggle-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: var(--r-pill);
  background: transparent;
  color: var(--ink-3);
  cursor: pointer;
  font-size: 15px;
}
.theme-toggle-btn.active {
  background: var(--brand-tint);
  color: var(--brand);
}
```

- [ ] **Step 3: Verify the build still compiles**

Run (PowerShell): `cd admin; npm run build`
Expected: succeeds (CSS-only change; this just confirms nothing else broke).

- [ ] **Step 4: Commit**

```bash
git add admin/src/styles.css
git commit -m "feat(admin): add dark theme CSS variables and toggle control styles

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 6: Admin `theme.ts` module + FOUC-free bootstrap (React)

**Files:**
- Create: `admin/src/theme.ts`
- Modify: `admin/index.html`
- Modify: `admin/src/main.tsx`

**Interfaces:**
- Consumes: `[data-theme="dark"]` CSS (Task 5).
- Produces: `type ThemeMode = 'system' | 'light' | 'dark'`; `getThemeMode(): ThemeMode`; `setThemeMode(mode: ThemeMode): void` (both exported from `theme.ts`, consumed by Task 7's `ThemeToggle`).

- [ ] **Step 1: Write `admin/src/theme.ts`**

```ts
export type ThemeMode = 'system' | 'light' | 'dark'

const KEY = 'pt_theme_mode'
const media = window.matchMedia('(prefers-color-scheme: dark)')

function resolve(mode: ThemeMode): 'light' | 'dark' {
  return mode === 'system' ? (media.matches ? 'dark' : 'light') : mode
}

function apply(mode: ThemeMode) {
  const resolved = resolve(mode)
  document.documentElement.setAttribute('data-theme', resolved)
  document.documentElement.style.colorScheme = resolved
}

export function getThemeMode(): ThemeMode {
  const stored = localStorage.getItem(KEY)
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system'
}

export function setThemeMode(mode: ThemeMode) {
  localStorage.setItem(KEY, mode)
  apply(mode)
}

// Re-apply on import so the SPA's live state matches the inline bootstrap script in
// index.html (which already set data-theme before React mounted, avoiding a flash).
apply(getThemeMode())

// Live-follow the OS theme while the user hasn't overridden it.
media.addEventListener('change', () => {
  if (getThemeMode() === 'system') apply('system')
})
```

- [ ] **Step 2: Add the FOUC-free bootstrap script to `admin/index.html`**

Modify `admin/index.html`. Change the `color-scheme` meta tag and add an inline script, so the `<head>` block becomes:
```html
  <head>
    <meta charset="UTF-8" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="light dark" />
    <title>PeerTute Console</title>
    <script>
      (function () {
        var stored = localStorage.getItem('pt_theme_mode')
        var mode = stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system'
        var resolved = mode === 'system'
          ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
          : mode
        document.documentElement.setAttribute('data-theme', resolved)
      })()
    </script>
  </head>
```
This is intentionally plain vanilla JS duplicating a small slice of `theme.ts`'s logic — it runs synchronously before any stylesheet/module is evaluated, which a TS import cannot do, so the duplication is unavoidable and deliberately kept to a few lines.

- [ ] **Step 3: Import `theme.ts` in `main.tsx` for its side effects**

In `admin/src/main.tsx`, add near the top (order relative to other imports doesn't matter functionally, but group it with the other non-component imports):
```ts
import './theme'
```
placed after `import './styles.css'` and before the `AuthProvider`/`Layout` imports.

- [ ] **Step 4: Verify the build**

Run: `cd admin; npm run build`
Expected: succeeds, no TS errors (this file has no React/JSX, so `verbatimModuleSyntax`/`erasableSyntaxOnly` are non-issues here, but `noUnusedLocals` still applies — there are none in this file).

- [ ] **Step 5: Commit**

```bash
git add admin/src/theme.ts admin/index.html admin/src/main.tsx
git commit -m "feat(admin): add theme.ts module and FOUC-free dark-mode bootstrap

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 7: Admin `ThemeToggle` component + `Layout.tsx` wiring (React)

**Files:**
- Modify: `admin/src/ui.tsx`
- Modify: `admin/src/app/Layout.tsx`

**Interfaces:**
- Consumes: `getThemeMode`, `setThemeMode`, `type ThemeMode` (Task 6); `.theme-toggle`/`.theme-toggle-btn` CSS (Task 5); existing `Icon` component and `PATHS` map (both in `ui.tsx`).
- Produces: `export function ThemeToggle()` (React component, consumed by `Layout.tsx`).

- [ ] **Step 1: Add three icon paths to `ui.tsx`'s `PATHS` map**

In `admin/src/ui.tsx`, add these three entries to the existing `PATHS: Record<string, ReactNode>` object (alongside `dashboard`, `flag`, `verify`, etc. — same style: JSX fragment of SVG primitives, no `<svg>` wrapper, no fill/stroke attributes since `Icon` supplies those):
```tsx
  sun: <><circle cx="12" cy="12" r="4.5" /><path d="M12 2.5v2.5M12 19v2.5M4.2 4.2l1.8 1.8M18 18l1.8 1.8M2.5 12h2.5M19 12h2.5M4.2 19.8 6 18M18 6l1.8-1.8" /></>,
  moon: <><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5Z" /></>,
  monitor: <><rect x="3" y="4.5" width="18" height="12" rx="1.5" /><path d="M8 20h8M12 16.5V20" /></>,
```

- [ ] **Step 2: Add the `ThemeToggle` component**

In `admin/src/ui.tsx`, add the import at the top:
```ts
import { getThemeMode, setThemeMode, type ThemeMode } from './theme'
```
Then add this component anywhere among the other exported components in the file:
```tsx
export function ThemeToggle() {
  const [mode, setMode] = useState<ThemeMode>(getThemeMode())
  const options: { value: ThemeMode; icon: string; label: string }[] = [
    { value: 'light', icon: 'sun', label: 'Light' },
    { value: 'system', icon: 'monitor', label: 'System' },
    { value: 'dark', icon: 'moon', label: 'Dark' },
  ]
  return (
    <div className="theme-toggle" role="group" aria-label="Theme">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className={`theme-toggle-btn ${mode === o.value ? 'active' : ''}`}
          title={o.label}
          aria-label={o.label}
          onClick={() => { setThemeMode(o.value); setMode(o.value) }}
        >
          <Icon name={o.icon} />
        </button>
      ))}
    </div>
  )
}
```
(`useState` is already imported at the top of `ui.tsx` per its existing import list — confirm and do not duplicate the import.)

- [ ] **Step 3: Wire `ThemeToggle` into `Layout.tsx`**

In `admin/src/app/Layout.tsx`, change the import line:
```tsx
import { Icon, initials, ToastHost } from '../ui'
```
to:
```tsx
import { Icon, initials, ThemeToggle, ToastHost } from '../ui'
```
Then insert `<ThemeToggle />` immediately before the existing Sign-out button, so:
```tsx
          <button className="btn ghost sm" onClick={logout} title="Sign out"><Icon name="logout" /></button>
```
becomes:
```tsx
          <ThemeToggle />
          <button className="btn ghost sm" onClick={logout} title="Sign out"><Icon name="logout" /></button>
```

- [ ] **Step 4: Verify the build**

Run: `cd admin; npm run build`
Expected: succeeds, no TS errors, no unused-import warnings.

- [ ] **Step 5: Commit**

```bash
git add admin/src/ui.tsx admin/src/app/Layout.tsx
git commit -m "feat(admin): add ThemeToggle control to the console header

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 8: Manual pixel-verification (both platforms, all three modes)

**Files:** none (verification only)

**Interfaces:** none — exercises the full stack built in Tasks 1–7.

- [ ] **Step 1: Admin — verify in the Browser pane**

Start the admin dev server (`cd admin; npm run dev`, port 5174) and Postgres + the API if not already running (`db/scripts/pg-dev.ps1 start`; `cd api; npm run build; $env:SUBSCRIPTION_PRICE_ZMW='150'; node dist/main.js`). Open the admin console in the Browser pane, log in (`admin@peertute.local` / `ChangeMe123!`). On the Dashboard/Verifications page:
- Click the Light icon in the header toggle → confirm the whole console (sidebar rail stays as before; content area, cards, pills) matches the light palette from the spec.
- Click Dark → confirm the content area switches to the dark palette (near-black surfaces, lightened teal/honey accents, readable text) with no leftover light-only patch anywhere visible.
- Click System → toggle the OS/browser color-scheme preference (or use browser devtools' rendering emulation for `prefers-color-scheme`) and confirm the console follows without a page reload.
- Reload the page while Dark is the stored preference → confirm it renders dark immediately (no flash of light).

- [ ] **Step 2: Flutter — verify on release web**

Start the release web build in a **fresh** Browser-pane tab per the known CanvasKit-stabilization gotcha (`flutter run -d web-server --release --web-port=<port> --web-hostname=localhost`; open a fresh tab, navigate, reload once). On the login screen and (after signing in) the Profile screen's new Appearance section:
- Toggle System / Light / Dark and confirm the screen repaints correctly in each mode — check at least: page background, a Card, primary teal accents, a status pill (if visible on a session/verification screen), and body text contrast.
- Confirm toggling does not navigate away from the current screen (the `KeyedSubtree` rebuild from Task 3 should preserve the route).
- Close and reopen the tab (or hot-restart) with Dark selected → confirm it launches directly into dark mode (persisted correctly).

- [ ] **Step 3: Record results**

If any color reads as unreadable, inverted, or a light-mode leftover appears in dark mode (or vice versa), fix the specific token in `app_theme.dart`'s `_dark`/`_light` palette (Flutter) or `styles.css`'s `[data-theme="dark"]` block (admin) and re-verify — do not proceed to commit a broken palette value.

- [ ] **Step 4: Final full-suite check**

Run `cd app; flutter analyze` and `cd app; flutter test` (both clean/green) and `cd admin; npm run build` (clean) one more time as the closing gate for the whole feature.
