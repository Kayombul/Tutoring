import 'package:flutter/foundation.dart';
import 'models.dart';
import 'peer_api.dart';

/// Session-scoped cache of the signed-in account's entitlements.
///
/// Cached rather than fetched per screen because gates are consulted constantly — every
/// attachment picker, every Pro-only affordance — and a network round trip before each one
/// would make the UI feel broken on a weak campus connection.
///
/// Refreshed explicitly after anything that can change a plan (subscribe, upgrade, cancel)
/// and on sign-in. It deliberately does NOT poll: a stale cache costs at most one rejected
/// upload, which the server still refuses correctly, whereas polling costs battery and data
/// on every device all day.
class EntitlementsController extends ChangeNotifier {
  EntitlementsController(this._api);

  final PeerApi _api;

  Entitlements? _value;
  bool _loading = false;

  /// Never null: callers get the most restrictive real tier until the first fetch lands.
  /// Guessing generously would let someone pick a file the server then rejects, which is a
  /// worse experience than briefly offering fewer options.
  Entitlements get value => _value ?? Entitlements.fallbackFree;

  /// Whether a real answer has arrived, for screens that would rather wait than guess.
  bool get isLoaded => _value != null;
  bool get isLoading => _loading;

  Future<void> refresh() async {
    if (_loading) return;
    _loading = true;
    notifyListeners();
    try {
      _value = await _api.fetchEntitlements();
    } catch (_) {
      // Leave the previous value (or the free fallback) in place. A failed refresh must not
      // lock anyone out of features they are paying for — the server is the real gate, and
      // it will still enforce correctly on the next call.
    } finally {
      _loading = false;
      notifyListeners();
    }
  }

  /// Drop cached state on sign-out so the next account never sees the previous one's tier.
  void clear() {
    _value = null;
    notifyListeners();
  }
}
