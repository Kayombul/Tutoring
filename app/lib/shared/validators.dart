/// Form validators for the account fields a user types themselves.
///
/// These deliberately mirror `api/src/common/account-fields.ts` rule for rule. The server
/// is the authority — these exist so the user is told what is wrong *in the field*, next
/// to the thing they typed, instead of discovering it as a red snackbar carrying a raw
/// `Bad Request` after the round trip (URGENT_BUGS item 4).
///
/// Keep the two files in step. If a rule changes server-side and not here, the user gets
/// a confusing rejection from a form that told them the value was fine.
library;

/// Must start with a letter; then letters, digits, spaces, hyphens, apostrophes, periods.
/// Unicode-aware, because Zambian names are not ASCII-only. See the longer note on
/// NAME_PATTERN in `api/src/common/account-fields.ts` for why digits are permitted.
final _namePattern = RegExp(r"^[\p{L}\p{M}][\p{L}\p{M}0-9'.\- ]*$", unicode: true);

/// Pragmatic address shape: something@something.tld. Not RFC 5322 — that grammar accepts
/// addresses no mail provider will issue, and the server runs the real check anyway.
final _emailPattern = RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]{2,}$');

final _phonePattern = RegExp(r'^\+?[0-9]{7,15}$');

/// At least one letter and one digit, matching AccountPassword server-side.
final _passwordPattern = RegExp(r'^(?=.*[A-Za-z])(?=.*[0-9]).+$');

class Validators {
  const Validators._();

  static String? name(String? v) {
    final value = (v ?? '').trim().replaceAll(RegExp(r'\s+'), ' ');
    if (value.isEmpty) return 'Enter your name';
    if (value.length < 2) return 'Name must be at least 2 characters';
    if (value.length > 120) return 'Name is too long';
    if (!_namePattern.hasMatch(value)) {
      return 'Must start with a letter, and no symbols';
    }
    return null;
  }

  static String? email(String? v) {
    final value = (v ?? '').trim();
    if (value.isEmpty) return 'Enter your email';
    if (value.length > 254) return 'Email is too long';
    if (!_emailPattern.hasMatch(value)) return 'Enter a valid email address';
    return null;
  }

  static String? phone(String? v) {
    // Strip the separators people naturally type before checking, exactly as the server
    // does — otherwise "+260 97 123 4567" fails here but would have been accepted.
    final value = (v ?? '').replaceAll(RegExp(r'[\s\-().]'), '');
    if (value.isEmpty) return 'Enter your phone number';
    if (!_phonePattern.hasMatch(value)) return '7–15 digits, optionally starting with +';
    return null;
  }

  static String? password(String? v) {
    final value = v ?? '';
    if (value.isEmpty) return 'Choose a password';
    if (value.length < 8) return 'At least 8 characters';
    if (value.length > 128) return 'Password is too long';
    if (!_passwordPattern.hasMatch(value)) return 'Include at least one letter and one number';
    return null;
  }

  /// Confirmation field. Catching a mistyped password here matters more than usual: there
  /// is no password recovery yet (URGENT_BUGS item 3), so a typo locks the account.
  static String? confirmPassword(String? v, String original) =>
      (v ?? '') == original ? null : 'Passwords don’t match';
}
