/** DI token for the transactional email seam. */
export const MAILER = Symbol('MAILER');

export interface MailAttachment {
  /** Filename the recipient sees. */
  filename: string;
  content: Buffer;
  /** Optional; most clients infer from the extension. */
  contentType?: string;
}

export interface MailMessage {
  to: string;
  subject: string;
  /** HTML body. */
  html: string;
  /** Plain-text alternative. Strongly preferred — some clients show it, and its absence
   *  is itself a spam signal. */
  text?: string;
  attachments?: MailAttachment[];
}

/**
 * Transactional email, behind an interface for the same reason push notifications are
 * (see PushProvider): the real provider needs credentials and a verified sending domain
 * that a developer machine does not have, and every caller must work regardless.
 *
 * Implementations must not throw for ordinary delivery failures — callers treat email as
 * best-effort, exactly as they treat push. The one exception is password reset, which
 * checks {@link MailerResult.delivered} so it can tell the user plainly that the email
 * could not be sent rather than leaving them waiting for a message that will never come.
 */
export interface Mailer {
  send(message: MailMessage): Promise<MailerResult>;
  /** False when this is a stand-in that does not actually deliver (see LogMailer). */
  readonly canDeliver: boolean;
}

export interface MailerResult {
  delivered: boolean;
  /** Provider message id when delivered, or the reason it was not. */
  detail?: string;
}
