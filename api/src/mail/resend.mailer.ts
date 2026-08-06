import { Logger } from '@nestjs/common';
import type { Mailer, MailMessage, MailerResult } from './mailer.provider';

const ENDPOINT = 'https://api.resend.com/emails';

/**
 * Resend, over its REST API (decision recorded in documentation/URGENT_BUGS.md,
 * "Cross-cutting dependencies").
 *
 * Called with `fetch` rather than the `resend` SDK deliberately: the whole integration is
 * one POST with a JSON body, and the SDK would add a dependency for no behaviour this
 * codebase needs. Attachments — required by item 13's guidelines PDF — are base64 in the
 * same body.
 *
 * Never throws for a delivery failure. A bounced or rejected send returns
 * `{ delivered: false }` and is logged; the caller decides whether that matters.
 */
export class ResendMailer implements Mailer {
  readonly canDeliver = true;
  private readonly logger = new Logger(ResendMailer.name);

  constructor(
    private readonly apiKey: string,
    private readonly from: string,
  ) {}

  async send(message: MailMessage): Promise<MailerResult> {
    try {
      const response = await fetch(ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.from,
          to: [message.to],
          subject: message.subject,
          html: message.html,
          ...(message.text ? { text: message.text } : {}),
          ...(message.attachments?.length
            ? {
                attachments: message.attachments.map((a) => ({
                  filename: a.filename,
                  content: a.content.toString('base64'),
                  ...(a.contentType ? { content_type: a.contentType } : {}),
                })),
              }
            : {}),
        }),
      });

      if (!response.ok) {
        // Read the body for the reason — Resend returns a useful message, and the two
        // failures most likely here (an unverified sending domain, and the 100/day free
        // tier cap) are indistinguishable from the status code alone.
        const detail = await response.text().catch(() => '');
        this.logger.error(`Resend rejected a message to ${message.to}: ${response.status} ${detail}`);
        return { delivered: false, detail: `${response.status} ${detail}` };
      }

      const body = (await response.json()) as { id?: string };
      return { delivered: true, detail: body.id };
    } catch (e) {
      // Network failure, DNS, timeout. Logged, not thrown — see the class comment.
      const detail = e instanceof Error ? e.message : String(e);
      this.logger.error(`Resend request failed for ${message.to}: ${detail}`);
      return { delivered: false, detail };
    }
  }
}
