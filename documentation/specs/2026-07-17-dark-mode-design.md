# Design — Light/dark theme support (Flutter app + admin console)

**Date:** 2026-07-17
**Status:** Approved (design), pending implementation plan
**Source:** `PeerTute missing features.md` item 1 ("Light and dark themes")

## Problem

Both client surfaces are light-only today. The Flutter app hardcodes a single `Brightness.light`
`ColorScheme` and references brand colors via `AppColors.teal` etc. — `static const` fields used
directly at ~107 call sites across ~17 screen files (43 of them inside `const` widget constructors).
The admin console (`admin/src/styles.css`) is a single light palette; its dark-looking sidebar
("rail") is a fixed dark accent region, not a real app-wide dark mode. This adds a real dark theme
to both, following the OS/browser preference by default with a manual override.

## Decisions (locked)

- **Scope:** both the Flutter app and the React admin console.
- **Mode:** follow system preference by default; user can override to Light or Dark explicitly.
  Tri-state: `system` | `light` | `dark`.
- **Flutter approach:** Option B (reactive `AppColors`), not a full `Theme.of(context)` rewrite.
  `AppColors` fields become static getters driven by a global controller; the ~17 screen files are
  **not** restructured. The one unavoidable side effect: the 43 call sites that reference
  `AppColors.x` inside a `const` constructor must drop the `const` keyword (Dart forbids a `const`
  context referencing a non-const value) — a mechanical edit, not a logic change.
- **Palette direction:** approved via mockup — same warm-neutral/teal/honey brand identity in both
  modes; dark-mode accents (teal, honey) are lightened toward their ramp's light stop for contrast
  against near-black surfaces, mirroring how the light-mode `xBg` tints already work in reverse.

## Architecture

### Flutter (`app/`)

- **`ThemeController`** (new, `ChangeNotifier`) — holds the current `ThemeMode` (`system` | `light` |
  `dark`), exposed the same way `AuthService` already is (via `Provider`/`ChangeNotifierProvider` at
  the app root). `load()` reads a persisted preference on startup; `setMode(ThemeMode)` persists and
  calls `notifyListeners()`.
- **Persistence:** `shared_preferences`, new key `pt_theme_mode`, string value `system` | `light` |
  `dark` — same storage mechanism already used for `pt_access`/`pt_refresh` in `ApiClient`.
- **`AppColors`** (`app_theme.dart`): every `static const Color` field becomes a `static Color get`
  that branches on a module-level `Brightness` value the controller updates. `buildAppTheme()`
  becomes `buildAppTheme(Brightness brightness)`, called once for light and once for dark; both
  `ColorScheme`s are supplied to `MaterialApp.theme` / `MaterialApp.darkTheme`, with
  `MaterialApp.themeMode` bound to the controller's `ThemeMode`. Using Flutter's native
  `theme`/`darkTheme`/`themeMode` triple means `ThemeMode.system` is handled by the framework, not a
  manual `MediaQuery` check.
- **Call-site impact:** the 43 `const`-context references to `AppColors.x` lose their `const`
  keyword; behavior and visual output at each site is unchanged except that they now repaint when
  brightness changes.
- **UI entry point:** a new "Appearance" section on `ProfileScreen`, using the same `SegmentedButton`
  pattern already used there for the Student/Tutor role switch — three segments: System / Light /
  Dark.

### Admin (`admin/`)

- **`styles.css`**: every existing `:root` custom property gets a dark counterpart in a new
  `[data-theme="dark"]` block (values below). The `--rail*` group is already a fixed dark palette
  (sidebar) and is **not** duplicated — it keeps its current values in both modes.
- **`theme.ts`** (new) — resolves the effective theme on load: a stored `localStorage` preference
  (key `pt_theme_mode`, same tri-state strings as the app) takes priority; otherwise
  `matchMedia('(prefers-color-scheme: dark)')`. Sets `data-theme="dark"|"light"` on
  `document.documentElement`. When the stored mode is `system`, also subscribes to the media query's
  `change` event so the UI flips live if the OS theme changes without a reload. Exposes
  `getThemeMode()` / `setThemeMode(mode)` for the toggle component.
- **Toggle UI:** a 3-icon segmented control (sun / moon / monitor) added to `Layout.tsx` next to the
  existing Sign out button. Icons are new entries in `ui.tsx`'s existing inline-SVG `PATHS` map
  (matching how `logout` etc. are already defined there) — not the `icons.svg` sprite, which is used
  only for external/social links elsewhere.

## Color values

### Flutter `AppColors` — light (unchanged) / dark (new)

| Field | Light (current) | Dark (new) |
|---|---|---|
| `teal` | `0xFF0E8074` | `0xFF5DCAA5` |
| `tealDark` | `0xFF0B615A` | `0xFF3FA184` |
| `honey` | `0xFFE0A02E` | `0xFFF0B84A` |
| `ink` | `0xFF1B2422` | `0xFFEDEAE3` |
| `inkSoft` | `0xFF5A6866` | `0xFF9BA8A5` |
| `surface` | `0xFFFBF9F5` | `0xFF12181A` |
| `card` | `0xFFFFFFFF` | `0xFF1B2320` |
| `line` | `0xFFE9E5DD` | `0xFF2C3532` |
| `ok` | `0xFF157F5B` | `0xFF5DCAA5` |
| `okBg` | `0xFFE4F3EC` | `0xFF123D2E` |
| `warn` | `0xFF9A6412` | `0xFFF0B84A` |
| `warnBg` | `0xFFFBF0DA` | `0xFF3D2F10` |
| `danger` | `0xFFB4392B` | `0xFFE87F72` |
| `dangerBg` | `0xFFFBE9E6` | `0xFF3D1815` |
| `neutral` | `0xFF5A6866` | `0xFF9BA8A5` |
| `neutralBg` | `0xFFEFEBE3` | `0xFF262B27` |

Derivation rule the implementer should apply if any value needs adjustment during pixel-verification:
foreground/accent colors lighten toward the brand ramp's light stop for contrast against near-black;
`*Bg` tokens darken toward near-black tinted with the same hue (mirroring how the light-mode `*Bg`
tokens are a light tint of the same hue).

### Admin CSS custom properties — light (unchanged) / dark (new, in `[data-theme="dark"]`)

| Variable | Light (current) | Dark (new) |
|---|---|---|
| `--bg` | `#f5f6f8` | `#10161c` |
| `--surface` | `#ffffff` | `#171f28` |
| `--surface-2` | `#fafbfc` | `#1d2731` |
| `--ink` | `#111722` | `#e7ebef` |
| `--ink-2` | `#48546a` | `#a7b0bd` |
| `--ink-3` | `#7b8494` | `#78828f` |
| `--line` | `#e4e8ed` | `#2a3543` |
| `--line-strong` | `#d3d9e1` | `#384357` |
| `--brand` | `#0e8074` | `#5dcaa5` |
| `--brand-2` | `#0b665c` | `#3fa184` |
| `--brand-ink` | `#094d46` | `#bdeee0` |
| `--brand-tint` | `#e6f3f1` | `#123d2e` |
| `--ok` / `--ok-bg` / `--ok-line` | `#0e7d70` / `#e6f4f1` / `#c3e4de` | `#5dcaa5` / `#123d2e` / `#1f5943` |
| `--warn` / `--warn-bg` / `--warn-line` | `#a35a00` / `#fbf0dc` / `#f0d6a4` | `#f0b84a` / `#3d2f10` / `#5c470f` |
| `--danger` / `--danger-bg` / `--danger-line` | `#bd2f26` / `#fbe9e7` / `#f2c4be` | `#e87f72` / `#3d1815` / `#5c2620` |
| `--neutral` / `--neutral-bg` / `--neutral-line` | `#55627a` / `#eef1f5` / `#dde3ec` | `#a7b0bd` / `#1d2731` / `#2a3543` |
| `--focus` | `0 0 0 3px rgba(14,128,116,.30)` | `0 0 0 3px rgba(93,202,165,.35)` |

`--rail*`, `--r*` (radii), `--shadow*`, `--sans`, `--mono` are unchanged in both modes (shadows read
adequately on dark surfaces without a separate tune; revisit only if pixel-verification shows
otherwise).

Brand/accent hexes are intentionally identical across Flutter and admin in each mode (e.g. dark teal
`#5DCAA5` / `#5dcaa5` in both) so the two clients read as the same product.

## Data flow

1. Cold start: read the persisted mode (`shared_preferences` / `localStorage`); default `system` if
   unset.
2. Effective brightness = stored override, or the platform/OS preference when mode is `system`.
3. Flutter: `ThemeController.setMode()` → `notifyListeners()` → `MaterialApp` rebuilds with the new
   `themeMode`; `ThemeMode.system` delegates OS-following to Flutter itself. Admin: `setThemeMode()`
   → writes `localStorage` → sets `data-theme` on `<html>` → pure CSS re-paint, no JS re-render
   needed. In `system` mode, a `matchMedia` `change` listener re-applies `data-theme` live.

## Testing

- **Flutter:** `flutter analyze` clean (catches any missed `const` removal as a compile error, not
  just a lint). Manual pixel-verification on the release-web build (same Browser-pane process used
  for the file-upload feature: fresh tab, reload once to let CanvasKit settle, 1:1 click-to-screenshot
  coords) — capture Light, Dark, and System-follows-OS (toggle the OS/browser color scheme and confirm
  the app follows without a manual override set) on at least the Profile screen (new Appearance
  section) and one or two representative screens (e.g. tutor search, session detail) to confirm no
  color reads as unreadable/inverted.
- **Admin:** `npm run build` clean. Manual browser check: toggle all three modes via the new control,
  confirm no light-only leftover color is visible in dark mode (a sweep of `styles.css` for any
  literal hex not routed through a custom property is the mechanical check), and confirm the `system`
  mode responds to an OS/browser scheme change without reload.

## Out of scope (follow-ups)

- Per-screen/per-widget theme overrides beyond the two ColorSchemes.
- Animated transition between light/dark (instant swap is acceptable for v1).
- Migrating the admin's `--shadow*`/`--rail*` values to theme-aware tokens (kept static per above).
