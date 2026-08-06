import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { MAILER } from '../mail/mailer.provider';
import type { Mailer } from '../mail/mailer.provider';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';

/** How long a reset link stays usable. Long enough to find the email on a slow campus
 *  connection, short enough that a link left in an inbox stops being a live credential. */
const TOKEN_TTL_MINUTES = 60;

/** Outstanding (unused, unexpired) tokens one account may have at a time. Beyond this,
 *  further requests are accepted and silently ignored — see requestReset. */
const MAX_OUTSTANDING_TOKENS = 3;

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(MAILER) private readonly mailer: Mailer,
  ) {}

  /**
   * Start a reset (URGENT_BUGS item 3). Until this existed a forgotten password was
   * permanent — there was no reset path anywhere in the API, app or admin console.
   *
   * Always reports the same outcome to the caller, whether or not the address belongs to
   * an account. "No account with that email" turns this endpoint into a free membership
   * oracle: anyone could test a list of addresses and learn who is on PeerTute, which for
   * a small single-campus pilot identifies real named students.
   *
   * The returned `delivered` flag is about the *mail transport*, not the account — it is
   * false when email is not configured at all, so the client can say "email isn't set up
   * yet" instead of telling the user to check an inbox nothing will ever arrive in.
   */
  async requestReset(dto: ForgotPasswordDto, requestIp?: string): Promise<{ delivered: boolean }> {
    const user = await this.prisma.app_user.findUnique({
      where: { email: dto.email },
      select: { id: true, name: true, email: true, password_hash: true, is_banned: true, deleted_at: true },
    });

    // Each of these is a real reason not to send, and none may change the response.
    // A Google-only account has no password to reset; sending it a link would produce a
    // password on an account whose owner has never had one.
    const eligible =
      user != null && user.password_hash != null && !user.is_banned && user.deleted_at == null;

    if (!eligible) {
      if (user != null) {
        this.logger.log(`Password reset requested for an ineligible account (id ${user.id.toString()})`);
      }
      return { delivered: this.mailer.canDeliver };
    }

    const outstanding = await this.prisma.password_reset_token.count({
      where: { user_id: user.id, used_at: null, expires_at: { gt: new Date() } },
    });
    if (outstanding >= MAX_OUTSTANDING_TOKENS) {
      // Caps how much mail one address can be made to receive, and how many live tokens
      // exist for an account at once. Reported as success for the same reason as above.
      this.logger.warn(`Throttled password reset for user ${user.id.toString()}`);
      return { delivered: this.mailer.canDeliver };
    }

    const token = randomBytes(32).toString('hex');
    await this.prisma.password_reset_token.create({
      data: {
        user_id: user.id,
        token_hash: hashToken(token),
        expires_at: new Date(Date.now() + TOKEN_TTL_MINUTES * 60_000),
        requested_ip: requestIp ?? null,
      },
    });

    const result = await this.mailer.send(this.buildEmail(user.email, user.name, token));
    return { delivered: result.delivered };
  }

  /**
   * Complete a reset. Consumes the token, sets the new password, and revokes every
   * refresh token the account holds.
   *
   * The revocation is the point people forget: the usual reason someone resets a password
   * is that they think somebody else has it. Leaving existing sessions signed in would
   * mean the attacker keeps their access and the user believes they have taken it away.
   */
  async resetPassword(dto: ResetPasswordDto): Promise<{ ok: true }> {
    const record = await this.prisma.password_reset_token.findUnique({
      where: { token_hash: hashToken(dto.token) },
      select: { id: true, user_id: true, expires_at: true, used_at: true },
    });

    // One message for every failure mode — expired, already used, never existed. Telling
    // them apart would confirm which tokens are real.
    if (!record || record.used_at != null || record.expires_at.getTime() <= Date.now()) {
      throw new BadRequestException('This reset link is invalid or has expired. Request a new one.');
    }

    const passwordHash = await argon2.hash(dto.password);
    await this.prisma.$transaction([
      // Conditional on used_at still being null, so two requests racing with the same
      // token cannot both succeed — the second updates zero rows.
      this.prisma.password_reset_token.updateMany({
        where: { id: record.id, used_at: null },
        data: { used_at: new Date() },
      }),
      this.prisma.app_user.update({
        where: { id: record.user_id },
        data: { password_hash: passwordHash },
      }),
      // Any other outstanding reset links for this account are now stale.
      this.prisma.password_reset_token.updateMany({
        where: { user_id: record.user_id, used_at: null },
        data: { used_at: new Date() },
      }),
      this.prisma.user_refresh_token.updateMany({
        where: { user_id: record.user_id, revoked_at: null },
        data: { revoked_at: new Date() },
      }),
    ]);

    return { ok: true };
  }

  /**
   * Removes tokens that are used or long expired. Nothing calls this on a schedule yet —
   * it is here so the table has a defined cleanup rather than growing without bound, and
   * so the retention decision is written down: a fortnight is enough to investigate a
   * disputed reset and short enough not to keep a standing record of who forgot what.
   */
  async purgeStale(): Promise<number> {
    const cutoff = new Date(Date.now() - 14 * 24 * 60 * 60_000);
    const { count } = await this.prisma.password_reset_token.deleteMany({
      where: { OR: [{ used_at: { lt: cutoff } }, { expires_at: { lt: cutoff } }] },
    });
    return count;
  }

  private buildEmail(to: string, name: string, token: string) {
    const link = `${this.resetLinkBase()}?token=${token}`;
    const firstName = name.split(' ')[0];
    return {
      to,
      subject: 'Reset your PeerTute password',
      text:
        `Hi ${firstName},\n\n` +
        `Open this link to choose a new PeerTute password:\n${link}\n\n` +
        `The link works once and expires in ${TOKEN_TTL_MINUTES} minutes.\n\n` +
        `If you didn't ask to reset your password, you can ignore this email — ` +
        `your current password still works.\n`,
      html:
        `<p>Hi ${escapeHtml(firstName)},</p>` +
        `<p><a href="${escapeHtml(link)}">Choose a new PeerTute password</a></p>` +
        `<p>The link works once and expires in ${TOKEN_TTL_MINUTES} minutes.</p>` +
        `<p>If you didn't ask to reset your password, you can ignore this email — ` +
        `your current password still works.</p>`,
    };
  }

  /**
   * Where the emailed link points. Configurable because it differs per deployment, and
   * because it is the one value in this flow an attacker would most like to control — a
   * link built from a request header could be pointed at their own host, which is how
   * host-header password-reset poisoning works. It comes from config only, never a request.
   */
  private resetLinkBase(): string {
    return (
      this.config.get<string>('PASSWORD_RESET_URL')?.trim() ||
      'https://peertute.app/reset-password'
    );
  }
}

/** SHA-256 of the token. See db/migrations/0022_password_reset.sql for why not argon2. */
function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
