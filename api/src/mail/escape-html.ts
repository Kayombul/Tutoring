/**
 * Escapes text for interpolation into an HTML email body.
 *
 * Every email PeerTute sends carries user-controlled strings — a display name, a violation
 * description written by whoever filed a report. Those land in a message read by someone
 * else's mail client, so they are the same untrusted input as anything rendered in a
 * browser and get the same treatment.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
