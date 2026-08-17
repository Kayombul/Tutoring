import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SubscriptionsService } from './subscriptions.service';
import { isBillingEnabled } from '../common/feature-flags';
import { NotificationsService } from '../notifications/notifications.service';
import { payment_purpose, subscription_status } from '../generated/prisma/client';

/**
 * Drives the subscription clock (FR-10.2/10.3). Mobile money can't silently auto-charge,
 * so a "renewal" is: at the due date the subscription enters grace (still listed) and a
 * fresh collection is requested; the webhook later flips it to active, or the grace window
 * lapses and it expires (leaving search). Both subscription.status and the search cache
 * tutor_profile.subscription_state are kept in lockstep.
 */
@Injectable()
export class SubscriptionMaintenanceService {
  private readonly logger = new Logger(SubscriptionMaintenanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly subscriptions: SubscriptionsService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_1AM)
  async runScheduled(): Promise<void> {
    await this.runAll();
  }

  async runAll() {
    const today = await this.dbToday();
    const renewalsProcessed = await this.processRenewals(today);
    const graceLapsed = await this.processGraceLapses(today);
    return { renewalsProcessed, graceLapsed };
  }

  /** Move due trial/active subscriptions into grace and request a collection. */
  async processRenewals(today?: Date): Promise<number> {
    // Billing off: no grace, no collection, no expiry. Without this the 30-day trial clock
    // would keep running during the launch window and quietly drop every early tutor out of
    // search a month after they signed up — the exact cohort this launch exists to attract.
    if (!isBillingEnabled(this.config)) return 0;
    today ??= await this.dbToday();
    const subs = await this.prisma.subscription.findMany({
      where: { status: { in: [subscription_status.trial, subscription_status.active] } },
      // The subscription now hangs off app_user, not tutor_profile, so the trial dates are
      // one hop further away. tutor_profile is optional here: a subscriber without one is a
      // student, who has no trial by design, and falls through to `due == null` below.
      include: { app_user: { select: { tutor_profile: { select: { trial_end_date: true } } } } },
    });

    let processed = 0;
    for (const sub of subs) {
      const due =
        sub.status === subscription_status.trial
          ? (sub.app_user.tutor_profile?.trial_end_date ?? null)
          : sub.renewal_date;
      if (!due || due > today) {
        continue; // trial not started yet, or not due
      }

      if (!sub.auto_renew) {
        // Opted out of renewal — the period has ended, so it expires (FR-10.5).
        await this.setStatus(sub.user_id, subscription_status.expired, { grace_until: null });
        processed++;
        continue;
      }

      const graceUntil = this.addDays(due, this.graceDays());
      await this.setStatus(sub.user_id, subscription_status.grace, { grace_until: graceUntil });
      await this.notifications.notify(
        sub.user_id.toString(),
        'subscription_grace',
        'Subscription renewal due',
        'Your subscription is now in its grace period — renew to stay listed.',
        undefined,
      );

      if (this.subscriptions.hasPaymentMethod(sub) && this.subscriptions.isPriceConfigured()) {
        const purpose =
          sub.status === subscription_status.trial
            ? payment_purpose.subscription_trial_start
            : payment_purpose.subscription_renewal;
        try {
          await this.subscriptions.createCollection(sub.user_id, purpose);
        } catch (err) {
          this.logger.warn(
            `Collection request failed for tutor ${sub.user_id}: ${(err as Error).message}`,
          );
        }
      }
      processed++;
    }
    return processed;
  }

  /** Expire subscriptions whose grace window has lapsed (they leave search). */
  async processGraceLapses(today?: Date): Promise<number> {
    // Also guarded: with renewals off nobody NEW enters grace, but any row already sitting in
    // grace when billing was switched off would still expire on the next sweep.
    if (!isBillingEnabled(this.config)) return 0;
    today ??= await this.dbToday();
    const lapsed = await this.prisma.subscription.findMany({
      where: { status: subscription_status.grace, grace_until: { lt: today } },
      select: { user_id: true },
    });
    for (const s of lapsed) {
      await this.setStatus(s.user_id, subscription_status.expired, { grace_until: null });
      await this.notifications.notify(
        s.user_id.toString(),
        'subscription_lapsed',
        'Subscription lapsed',
        'Your subscription has lapsed and you are no longer listed in search.',
        undefined,
      );
    }
    return lapsed.length;
  }

  // --- helpers ---

  /** Update subscription.status and mirror it to the search cache atomically. */
  private async setStatus(
    tutorId: bigint,
    status: subscription_status,
    extra?: { grace_until?: Date | null; renewal_date?: Date | null },
  ): Promise<void> {
    await this.prisma.$transaction(async (txClient) => {
      const tx = txClient as unknown as PrismaService;
      await tx.subscription.update({ where: { user_id: tutorId }, data: { status, ...extra } });
      await tx.tutor_profile.update({
        where: { user_id: tutorId },
        data: { subscription_state: status },
      });
    });
  }

  private graceDays(): number {
    const n = Number(this.config.get<string>('SUBSCRIPTION_GRACE_DAYS'));
    return Number.isFinite(n) && n > 0 ? n : 5;
  }

  /**
   * "Today" from Postgres's own clock (the Prisma connection is pinned to UTC, see
   * PrismaService), not Node's. A JS `new Date()` boundary sent as a query param gets
   * re-cast to `date` by Postgres using ITS session timezone — if that ever drifted from
   * Node's notion of UTC-midnight, the comparison could land on the wrong calendar day
   * right around midnight. Fetching CURRENT_DATE keeps both sides of every comparison on
   * one authoritative clock instead of two independently-computed ones.
   */
  private async dbToday(): Promise<Date> {
    const [{ today }] = await this.prisma.$queryRaw<{ today: Date }[]>(
      Prisma.sql`SELECT CURRENT_DATE AS today`,
    );
    return today;
  }

  private addDays(from: Date, days: number): Date {
    const d = new Date(from);
    d.setUTCDate(d.getUTCDate() + days);
    return d;
  }
}
