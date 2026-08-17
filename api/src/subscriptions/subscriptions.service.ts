import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';
import { isBillingEnabled } from '../common/feature-flags';
import { TIER_ENTITLEMENTS } from './entitlements/entitlements.service';
import { ChangePlanDto } from './dto/change-plan.dto';
import { MOMO_GATEWAY } from './momo/momo.gateway';
import type { MomoGateway } from './momo/momo.gateway';
import { SetPaymentMethodDto } from './dto/set-payment-method.dto';
import { MomoWebhookDto } from './dto/momo-webhook.dto';
import {
  payment_purpose,
  payment_status,
  plan_tier,
  subscription_status,
  type Prisma,
  type payment_transaction,
  type subscription,
  type tutor_profile,
} from '../generated/prisma/client';

/**
 * Which env var carries each tier's monthly price.
 *
 * tutor_standard keeps the original SUBSCRIPTION_PRICE_ZMW name rather than being renamed to
 * match the others: it is a confirmed, deployed value (K69) and renaming it would silently
 * unprice every existing tutor on the next deploy. `free` has no price by definition.
 *
 * An unset var means that tier cannot be collected for — requirePrice throws 503 rather than
 * guessing a number, which is the same fail-closed behaviour the single-price version had.
 */
const PRICE_ENV_BY_TIER: Record<plan_tier, string | null> = {
  [plan_tier.free]: null,
  [plan_tier.student_plus]: 'SUBSCRIPTION_PRICE_STUDENT_PLUS_ZMW',
  [plan_tier.tutor_standard]: 'SUBSCRIPTION_PRICE_ZMW',
  [plan_tier.tutor_pro]: 'SUBSCRIPTION_PRICE_TUTOR_PRO_ZMW',
};

/** Tiers each role may hold. A user who is both student and tutor is treated as a tutor: the
 *  tutor tiers already include everything Student+ sells, so offering them Student+ would sell
 *  them something they already have. */
const TIERS_FOR_TUTOR: readonly plan_tier[] = [plan_tier.tutor_standard, plan_tier.tutor_pro];
const TIERS_FOR_STUDENT: readonly plan_tier[] = [plan_tier.student_plus];

@Injectable()
export class SubscriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(MOMO_GATEWAY) private readonly gateway: MomoGateway,
  ) {}

  // --- tutor-facing ---

  async getSubscription(userId: string) {
    const uid = toBigId(userId);
    const sub = await this.getOrCreate(uid);
    const tp = await this.prisma.tutor_profile.findUnique({
      where: { user_id: uid },
      select: { trial_start_date: true, trial_end_date: true },
    });
    return this.mapSubscription(sub, tp);
  }

  async setPaymentMethod(userId: string, dto: SetPaymentMethodDto) {
    const uid = toBigId(userId);
    await this.getOrCreate(uid);
    await this.prisma.subscription.update({
      where: { user_id: uid },
      // Persist only a masked reference, never the raw number (FR-10.1). A real
      // aggregator would return a reusable token here on first collection.
      data: { provider: dto.provider, payer_number_ref: this.mask(dto.payerNumber) },
    });
    return this.getSubscription(userId);
  }

  /** Tutor-initiated pay/renew (FR-7.6). Creates a pending collection; the subscription
   *  is NOT marked paid here — only the webhook confirmation flips it to active (FR-10.2). */
  async pay(userId: string) {
    const uid = toBigId(userId);
    const sub = await this.getOrCreate(uid);
    if (sub.status === subscription_status.cancelled) {
      throw new BadRequestException('Subscription is cancelled');
    }
    const purpose =
      sub.status === subscription_status.expired
        ? payment_purpose.subscription_reactivation
        : sub.status === subscription_status.trial
          ? payment_purpose.subscription_trial_start
          : payment_purpose.subscription_renewal;
    const txn = await this.createCollection(uid, purpose);
    return this.mapTransaction(txn);
  }

  async setAutoRenew(userId: string, autoRenew: boolean) {
    const uid = toBigId(userId);
    await this.getOrCreate(uid);
    // FR-10.5: turning auto-renew off leaves the current paid period intact; the renewal
    // sweep simply won't re-collect, and the subscription expires at period end.
    await this.prisma.subscription.update({ where: { user_id: uid }, data: { auto_renew: autoRenew } });
    return this.getSubscription(userId);
  }

  async listPayments(userId: string, page: number, pageSize: number) {
    const uid = toBigId(userId);
    await this.getOrCreate(uid);
    const where: Prisma.payment_transactionWhereInput = { user_id: uid };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.payment_transaction.count({ where }),
      this.prisma.payment_transaction.findMany({
        where,
        orderBy: { requested_at: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items: rows.map((t) => this.mapTransaction(t)), page, pageSize, total };
  }

  // --- aggregator callback (FR-10.2) ---

  /**
   * Apply an async payment result. Idempotent: unknown or already-final transactions are
   * ignored. On success the subscription becomes active for a fresh month and the search
   * cache (tutor_profile.subscription_state) is updated in the same transaction.
   */
  async confirmFromWebhook(dto: MomoWebhookDto) {
    const txn = await this.prisma.payment_transaction.findFirst({
      where: { external_ref: dto.externalRef },
    });
    if (!txn) {
      return { result: 'ignored' as const };
    }
    if (txn.status !== payment_status.pending) {
      return { result: 'already_processed' as const };
    }

    if (dto.status === payment_status.successful) {
      const renewalDate = this.addMonths(new Date(), 1);
      await this.prisma.$transaction(async (txClient) => {
        const tx = txClient as unknown as PrismaService;
        await tx.payment_transaction.update({
          where: { id: txn.id },
          data: { status: payment_status.successful, completed_at: new Date() },
        });
        await tx.subscription.update({
          where: { user_id: txn.user_id },
          data: {
            status: subscription_status.active,
            renewal_date: renewalDate,
            grace_until: null,
            amount: txn.amount,
            provider: txn.provider,
          },
        });
        await tx.tutor_profile.update({
          where: { user_id: txn.user_id },
          data: { subscription_state: subscription_status.active },
        });
      });
      return { result: 'confirmed' as const };
    }

    if (dto.status === payment_status.failed || dto.status === payment_status.cancelled) {
      // Record the outcome; leave the subscription where it is (it can retry within grace).
      await this.prisma.payment_transaction.update({
        where: { id: txn.id },
        data: {
          status: dto.status,
          failure_reason: dto.failureReason ?? null,
          completed_at: new Date(),
        },
      });
      return { result: 'recorded' as const };
    }

    return { result: 'ignored' as const };
  }


  // --- plans, for both roles ---

  /**
   * The plans this user may buy, with prices and the entitlements each grants.
   *
   * Entitlements ship with the plan list so the app can render an honest comparison table
   * without hardcoding what a tier includes — the same reason gates read from the server.
   */
  async listPlans(userId: string) {
    const uid = toBigId(userId);
    const user = await this.prisma.app_user.findUnique({
      where: { id: uid },
      select: { is_tutor: true },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    const current = await this.prisma.subscription.findUnique({
      where: { user_id: uid },
      select: { plan: true, status: true },
    });
    const tiers = user.is_tutor ? TIERS_FOR_TUTOR : TIERS_FOR_STUDENT;

    return {
      currentTier: current?.plan ?? plan_tier.free,
      currentStatus: current?.status ?? null,
      currency: this.currency(),
      billingEnabled: isBillingEnabled(this.config),
      plans: tiers.map((tier) => ({
        tier,
        price: this.safePrice(tier),
        // A tier with no configured price cannot be collected for, so say so rather than
        // showing a buy button that will 503 the moment it is pressed.
        available: isBillingEnabled(this.config) && this.safePrice(tier) != null,
        entitlements: TIER_ENTITLEMENTS[tier],
      })),
    };
  }

  /**
   * Subscribe, upgrade or downgrade.
   *
   * Timing, chosen for the pilot and worth revisiting: the plan change takes effect
   * immediately and the new price applies at the next renewal — there is no proration. On an
   * upgrade the user gets more before paying more, which is the generous direction. On a
   * downgrade they lose the higher tier straight away, which is the ungenerous one; holding
   * the old tier until period end would need a second "pending plan" column, so it was left
   * out of this pass rather than half-built.
   */
  async changePlan(userId: string, dto: ChangePlanDto) {
    // Nothing is for sale during the launch window. Refusing here rather than letting someone
    // create a past_due row keeps the account state honest: no half-bought plan sitting on a
    // profile waiting for a rail that is not connected.
    if (!isBillingEnabled(this.config)) {
      throw new BadRequestException('Plans are not open yet.');
    }
    const uid = toBigId(userId);
    const user = await this.prisma.app_user.findUnique({
      where: { id: uid },
      select: { is_tutor: true },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const allowed = user.is_tutor ? TIERS_FOR_TUTOR : TIERS_FOR_STUDENT;
    if (!allowed.includes(dto.tier)) {
      throw new BadRequestException(
        `${dto.tier} is not available for this account (allowed: ${allowed.join(', ')})`,
      );
    }
    // Fail before creating a row: a subscription to a tier we cannot charge for would sit
    // unpaid forever and look, to the user, like a plan they bought.
    this.requirePrice(dto.tier);

    const existing = await this.prisma.subscription.findUnique({ where: { user_id: uid } });
    if (existing) {
      await this.prisma.subscription.update({
        where: { user_id: uid },
        data: { plan: dto.tier, auto_renew: true },
      });
    } else {
      await this.prisma.subscription.create({
        data: {
          user_id: uid,
          plan: dto.tier,
          // No trial for a new non-tutor subscription (owner decision 2026-08-15): the free
          // tier already serves that purpose and never expires. past_due is the honest
          // starting state — the plan is chosen but unpaid — and it is deliberately NOT an
          // entitling status, so nothing is granted until a payment confirms.
          status: subscription_status.past_due,
          currency: this.currency(),
        },
      });
    }

    return this.getPlanState(userId);
  }

  /**
   * Cancel: stop renewing, keep what was paid for.
   *
   * This only clears auto_renew. It does NOT set status to cancelled, because that status is
   * not entitling and would revoke access the moment someone cancels — taking away a month
   * they already paid for. The maintenance sweep expires the row at period end, which is
   * where cancellation should actually bite.
   */
  async cancelPlan(userId: string) {
    const uid = toBigId(userId);
    const existing = await this.prisma.subscription.findUnique({ where: { user_id: uid } });
    if (!existing) {
      throw new NotFoundException('No subscription to cancel');
    }
    await this.prisma.subscription.update({
      where: { user_id: uid },
      data: { auto_renew: false },
    });
    return this.getPlanState(userId);
  }

  /** Role-agnostic view of the current plan — usable by students, unlike getSubscription,
   *  which is the tutor billing screen and 404s anyone without a tutor_profile. */
  async getPlanState(userId: string) {
    const uid = toBigId(userId);
    const sub = await this.prisma.subscription.findUnique({ where: { user_id: uid } });
    if (!sub) {
      return {
        tier: plan_tier.free,
        status: null,
        autoRenew: false,
        renewalDate: null,
        price: null,
        currency: this.currency(),
        hasPaymentMethod: false,
      };
    }
    return {
      tier: sub.plan,
      status: sub.status,
      autoRenew: sub.auto_renew,
      renewalDate: this.dateStr(sub.renewal_date),
      price: this.safePrice(sub.plan),
      currency: sub.currency,
      hasPaymentMethod: this.hasPaymentMethod(sub),
    };
  }

  // --- shared with the maintenance sweep ---

  /** Create a pending collection (ledger row + gateway request). Requires a payment
   *  method and a configured price. */
  async createCollection(tutorId: bigint, purpose: payment_purpose): Promise<payment_transaction> {
    const sub = await this.prisma.subscription.findUnique({ where: { user_id: tutorId } });
    if (!sub) {
      throw new NotFoundException('Subscription not found');
    }
    if (!sub.provider || !sub.payer_number_ref) {
      throw new BadRequestException('Add a mobile-money payment method first');
    }
    const amount = this.requirePrice();

    const txn = await this.prisma.payment_transaction.create({
      data: {
        user_id: tutorId,
        provider: sub.provider,
        payer_number_ref: sub.payer_number_ref,
        amount,
        currency: sub.currency,
        status: payment_status.pending,
        purpose,
      },
    });
    const result = await this.gateway.initiateCollection({
      tutorId: tutorId.toString(),
      provider: sub.provider,
      payerRef: sub.payer_number_ref,
      amount,
      currency: sub.currency,
      reference: txn.id.toString(),
    });
    return this.prisma.payment_transaction.update({
      where: { id: txn.id },
      data: { external_ref: result.externalRef },
    });
  }

  hasPaymentMethod(sub: subscription): boolean {
    return sub.provider != null && sub.payer_number_ref != null;
  }

  isPriceConfigured(): boolean {
    return this.safePrice() != null;
  }

  // --- helpers ---

  private async getOrCreate(tutorId: bigint): Promise<subscription> {
    const tp = await this.prisma.tutor_profile.findUnique({
      where: { user_id: tutorId },
      select: { user_id: true },
    });
    if (!tp) {
      throw new NotFoundException('You are not registered as a tutor');
    }
    const existing = await this.prisma.subscription.findUnique({ where: { user_id: tutorId } });
    if (existing) {
      return existing;
    }
    // Defaults (status 'trial', auto_renew true) match tutor_profile.subscription_state.
    return this.prisma.subscription.create({
      data: { user_id: tutorId, currency: this.currency() },
    });
  }

  private requirePrice(tier: plan_tier = plan_tier.tutor_standard): number {
    const price = this.safePrice(tier);
    if (price == null) {
      throw new ServiceUnavailableException(
        `Subscription price is not configured (${PRICE_ENV_BY_TIER[tier]})`,
      );
    }
    return price;
  }

  private safePrice(tier: plan_tier = plan_tier.tutor_standard): number | null {
    const envVar = PRICE_ENV_BY_TIER[tier];
    const raw = envVar == null ? null : this.config.get<string>(envVar);
    if (raw == null || raw.trim() === '') {
      return null;
    }
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  private currency(): string {
    return this.config.get<string>('SUBSCRIPTION_CURRENCY') ?? 'ZMW';
  }

  private mask(num: string): string {
    const digits = num.replace(/\D/g, '');
    return `****${digits.slice(-4)}`;
  }

  private addMonths(from: Date, months: number): Date {
    const d = new Date(from);
    d.setMonth(d.getMonth() + months);
    return d;
  }

  private dateStr(d: Date | null): string | null {
    return d ? d.toISOString().slice(0, 10) : null;
  }

  private mapSubscription(
    sub: subscription,
    tp: Pick<tutor_profile, 'trial_start_date' | 'trial_end_date'> | null,
  ) {
    return {
      status: sub.status,
      plan: sub.plan,
      provider: sub.provider,
      maskedNumber: sub.payer_number_ref,
      amount: sub.amount == null ? null : Number(sub.amount),
      currency: sub.currency,
      billingCycle: sub.billing_cycle,
      autoRenew: sub.auto_renew,
      renewalDate: this.dateStr(sub.renewal_date),
      graceUntil: this.dateStr(sub.grace_until),
      trialStartDate: this.dateStr(tp?.trial_start_date ?? null),
      trialEndDate: this.dateStr(tp?.trial_end_date ?? null),
      monthlyPrice: this.safePrice(),
    };
  }

  private mapTransaction(t: payment_transaction) {
    return {
      id: t.id.toString(),
      provider: t.provider,
      maskedNumber: t.payer_number_ref,
      amount: Number(t.amount),
      currency: t.currency,
      status: t.status,
      purpose: t.purpose,
      externalRef: t.external_ref,
      failureReason: t.failure_reason,
      requestedAt: t.requested_at.toISOString(),
      completedAt: t.completed_at ? t.completed_at.toISOString() : null,
    };
  }
}
