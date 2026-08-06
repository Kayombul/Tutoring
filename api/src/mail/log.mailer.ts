import { Logger } from '@nestjs/common';
import type { Mailer, MailMessage, MailerResult } from './mailer.provider';

/**
 * Stand-in used whenever Resend is not configured — no API key, or no verified sending
 * address. Mirrors NoopPushProvider: the app must run end to end on a developer machine
 * and in CI without external credentials.
 *
 * Outside production it logs the whole message, including any password-reset link, so a
 * developer can finish the flow locally by copying the link out of the API console.
 *
 * In production it logs only that a send was attempted, and to whom. The bodies it would
 * otherwise print are exactly the things that must not sit in a log: a reset link is a
 * bearer credential for an account, and anyone with log access could use one. Production
 * reaching this class at all is a misconfiguration, so it says so loudly at error level —
 * but it does not refuse to boot, because that would take down a running pilot over a
 * feature the rest of the app does not depend on.
 */
export class LogMailer implements Mailer {
  readonly canDeliver = false;
  private readonly logger = new Logger(LogMailer.name);
  private readonly isProduction = process.env.NODE_ENV === 'production';

  constructor(private readonly reason: string) {
    const message = `Email is NOT being delivered: ${reason}.`;
    if (this.isProduction) {
      this.logger.error(`${message} Password reset and email verification cannot work until this is fixed.`);
    } else {
      this.logger.warn(`${message} Messages will be written to this log instead.`);
    }
  }

  send(message: MailMessage): Promise<MailerResult> {
    if (this.isProduction) {
      this.logger.error(
        `Dropped an email to ${message.to} ("${message.subject}") — ${this.reason}. ` +
          'Body withheld: it may contain a reset link.',
      );
      return Promise.resolve({ delivered: false, detail: this.reason });
    }

    this.logger.log(
      [
        '--- email (not sent) ---',
        `to:      ${message.to}`,
        `subject: ${message.subject}`,
        message.attachments?.length
          ? `files:   ${message.attachments.map((a) => a.filename).join(', ')}`
          : null,
        message.text ?? message.html,
        '--- end email ---',
      ]
        .filter(Boolean)
        .join('\n'),
    );
    return Promise.resolve({ delivered: false, detail: this.reason });
  }
}
