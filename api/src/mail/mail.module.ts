import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MAILER } from './mailer.provider';
import { ResendMailer } from './resend.mailer';
import { LogMailer } from './log.mailer';

/**
 * Transactional email. Global because three separate features need it — password reset
 * (URGENT_BUGS item 3), email verification (item 4) and the ban-notice PDF (item 13) —
 * and none of them should have to thread an import through its own module graph.
 *
 * Provider selection mirrors NotificationsModule's push wiring: the real implementation
 * when it is configured, an inert stand-in otherwise, chosen once at boot.
 *
 * `RESEND_FROM_EMAIL` is required alongside the key rather than defaulted, because the
 * only address that works without a verified domain is `onboarding@resend.dev`, which
 * delivers to the account owner and nobody else. Defaulting to it would make the pilot
 * look configured while silently failing to reach a single student.
 */
@Global()
@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: MAILER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const apiKey = config.get<string>('RESEND_API_KEY')?.trim();
        const from = config.get<string>('RESEND_FROM_EMAIL')?.trim();
        if (!apiKey) return new LogMailer('RESEND_API_KEY is not set');
        if (!from) {
          return new LogMailer(
            'RESEND_FROM_EMAIL is not set — Resend needs a verified sending domain before it will deliver',
          );
        }
        return new ResendMailer(apiKey, from);
      },
    },
  ],
  exports: [MAILER],
})
export class MailModule {}
