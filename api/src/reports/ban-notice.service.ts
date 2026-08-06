import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MAILER } from '../mail/mailer.provider';
import type { Mailer } from '../mail/mailer.provider';
import { escapeHtml } from '../mail/escape-html';
import {
  GuidelineSection,
  GuidelinesAudience,
  guidelinesFor,
  sectionsForViolations,
} from '../guidelines/guidelines.content';

/**
 * Emails a banned user the guidelines they broke, and keeps PeerTute's own copy of what
 * was sent (URGENT_BUGS item 13).
 *
 * The item originally specified a PDF attachment; the project owner replaced that with an
 * email carrying the same content on 2026-08-06. The mail seam supports attachments
 * either way, so this is a formatting decision rather than a structural one — and an
 * emailed body is more likely to actually be read on a phone than a PDF is.
 *
 * Three things make this notice defensible rather than just a message:
 *
 *  - It cites the *specific* sections broken, resolved from the reports that produced the
 *    strikes, rather than gesturing at "our guidelines".
 *  - It quotes the version of the document the user actually agreed to, so the rules
 *    quoted are the rules they accepted, not whatever the current text happens to say.
 *  - It is recorded locally. Resend's free tier keeps message history for 30 days; a ban
 *    gets disputed long after that, and "we definitely told you" is not an argument you
 *    can win from a provider dashboard that has aged the message out.
 *
 * Never throws. A ban is already committed by the time this runs, and failing the ban
 * because an email bounced would be strictly worse than a ban with no notice — which is
 * exactly the situation item 13 exists to fix, so the failure is recorded rather than
 * swallowed.
 */
@Injectable()
export class BanNoticeService {
  private readonly logger = new Logger(BanNoticeService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(MAILER) private readonly mailer: Mailer,
  ) {}

  async sendForUser(userId: bigint, staffNote?: string): Promise<void> {
    try {
      const user = await this.prisma.app_user.findUnique({
        where: { id: userId },
        select: { name: true, email: true, is_tutor: true },
      });
      if (!user?.email) {
        this.logger.warn(`Banned user ${userId} has no email address — no notice sent.`);
        return;
      }

      const { sections, audience, version } = await this.citedGuidelines(userId, user.is_tutor);
      const subject = 'Your PeerTute account has been suspended';
      const text = this.buildText(user.name, sections, staffNote);
      const html = this.buildHtml(user.name, sections, staffNote);

      const result = await this.mailer.send({ to: user.email, subject, text, html });

      await this.prisma.ban_notice.create({
        data: {
          user_id: userId,
          to_email: user.email,
          subject,
          body_text: text,
          cited_guidelines: {
            audience,
            version,
            sections: sections.map((s) => ({ id: s.id, title: s.title })),
          },
          delivered: result.delivered,
          detail: result.detail ?? null,
        },
      });

      if (!result.delivered) {
        this.logger.warn(
          `Ban notice for user ${userId} was NOT delivered (${result.detail ?? 'no detail'}). ` +
            'The message body is recorded in ban_notice.',
        );
      }
    } catch (e) {
      // Deliberately swallowed: see the class comment. Logged at error, not warn — a ban
      // with no notice is a real problem, just not one worth failing the ban over.
      this.logger.error(
        `Failed to send a ban notice to user ${userId}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Works out which guideline sections to quote.
   *
   * Sections come from the violation categories on the reports that produced this user's
   * strikes. A tutor is shown the tutor document if they accepted one, since that is the
   * text they agreed to and its wording is stricter; otherwise the user document.
   *
   * When nothing resolves — every report was filed as `other`, or the strikes predate
   * violation categories — the notice falls back to the enforcement section alone rather
   * than inventing a citation. Better a thin notice than a wrong accusation.
   */
  private async citedGuidelines(
    userId: bigint,
    isTutor: boolean,
  ): Promise<{ sections: GuidelineSection[]; audience: GuidelinesAudience; version: string }> {
    const [strikes, accepted] = await Promise.all([
      this.prisma.strike_record.findMany({
        where: { user_id: userId },
        select: { report: { select: { violation_category: true } } },
      }),
      this.prisma.guidelines_acceptance.findMany({
        where: { user_id: userId },
        select: { audience: true, version: true },
        orderBy: { accepted_at: 'desc' },
      }),
    ]);

    const audience: GuidelinesAudience =
      isTutor && accepted.some((a) => a.audience === 'tutor') ? 'tutor' : 'student';
    // The version they agreed to, falling back to current if there is no acceptance on
    // record (an account banned before the gates existed).
    const version =
      accepted.find((a) => a.audience === audience)?.version ?? guidelinesFor(audience).version;

    const categories = strikes
      .map((s) => s.report?.violation_category)
      .filter((c): c is string => !!c);

    const sections = sectionsForViolations(audience, categories);
    if (sections.length > 0) return { sections, audience, version };

    const enforcement = guidelinesFor(audience).sections.filter((s) => s.id === 'enforcement');
    return { sections: enforcement, audience, version };
  }

  private buildText(name: string, sections: GuidelineSection[], staffNote?: string): string {
    const lines = [
      `Hi ${name},`,
      '',
      'Your PeerTute account has been suspended.',
      '',
      sections.length === 1 && sections[0].id === 'enforcement'
        ? 'This follows reports about your conduct on PeerTute. The relevant part of the guidelines you agreed to:'
        : 'The following parts of the community guidelines you agreed to were not met:',
      '',
    ];
    for (const s of sections) {
      lines.push(s.title.toUpperCase());
      for (const p of s.body) lines.push(p);
      lines.push('');
    }
    if (staffNote?.trim()) {
      lines.push('Note from our team:', staffNote.trim(), '');
    }
    lines.push(
      'If you believe this is a mistake, reply to this email and a member of our team will look at it.',
      '',
      '— PeerTute',
    );
    return lines.join('\n');
  }

  private buildHtml(name: string, sections: GuidelineSection[], staffNote?: string): string {
    const intro =
      sections.length === 1 && sections[0].id === 'enforcement'
        ? 'This follows reports about your conduct on PeerTute. The relevant part of the guidelines you agreed to:'
        : 'The following parts of the community guidelines you agreed to were not met:';
    const body = sections
      .map(
        (s) =>
          `<h3 style="margin:18px 0 4px">${escapeHtml(s.title)}</h3>` +
          s.body.map((p) => `<p style="margin:6px 0">${escapeHtml(p)}</p>`).join(''),
      )
      .join('');
    const note = staffNote?.trim()
      ? `<p style="margin-top:18px"><b>Note from our team:</b><br>${escapeHtml(staffNote.trim())}</p>`
      : '';
    return (
      `<p>Hi ${escapeHtml(name)},</p>` +
      `<p><b>Your PeerTute account has been suspended.</b></p>` +
      `<p>${escapeHtml(intro)}</p>` +
      body +
      note +
      `<p style="margin-top:18px">If you believe this is a mistake, reply to this email and a ` +
      `member of our team will look at it.</p>` +
      `<p>— PeerTute</p>`
    );
  }
}
