/**
 * Every notification kind this codebase raises. Kept as an app-layer union rather than a DB
 * enum — see documentation/specs/2026-08-01-notifications-design.md. notify() is internal-only
 * (never client-supplied), so there's no untrusted-input surface needing a DB constraint.
 */
export type NotificationType =
  | 'booking_requested'
  | 'booking_accepted'
  | 'booking_declined'
  | 'booking_cancelled'
  | 'booking_timeout'
  | 'message_received'
  | 'group_session_joined'
  | 'group_message_received'
  | 'group_session_reminder'
  | 'request_interest'
  | 'request_message_received'
  | 'review_received'
  | 'subscription_grace'
  | 'subscription_lapsed'
  | 'verification_approved'
  | 'verification_rejected'
  // Told to the struck/banned user themselves. Deliberately says nothing about who
  // reported them or that any individual report exists — see ReportsService.
  | 'strike_issued'
  | 'account_banned'
  // Session timer handshake (URGENT_BUGS items 8 and 9). These are the only notifications
  // in the app that must interrupt — the recipient is standing in front of the other
  // party with a timer running, and a silent badge is no use. The client gives these three
  // the 3-second vibration and sound; see app/lib/core/session_alerts.dart.
  | 'session_start_awaiting'
  | 'session_stop_awaiting'
  | 'session_auto_ended'
  | 'session_rate_prompt';
