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
import { MOMO_GATEWAY } from './momo/momo.gateway';
import type { MomoGateway } from './momo/momo.gateway';
import { SetPaymentMethodDto } from './dto/set-payment-method.dto';
import { MomoWebhookDto } from './dto/momo-webhook.dto';
import {
  payment_purpose,
  payment_status,
  subscription_status,
  type Prisma,
  type payment_transaction,
  type subscription,
  type tutor_profile,
} from '../generated/prisma/client';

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
      where: { tutor_id: uid },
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
    await this.prisma.subscription.update({ where: { tutor_id: uid }, data: { auto_renew: autoRenew } });
    return this.getSubscription(userId);
  }

  async listPayments(userId: string, page: number, pageSize: number) {
    const uid = toBigId(userId);
    await this.getOrCreate(uid);
    const where: Prisma.payment_transactionWhereInput = { tutor_id: uid };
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
          where: { tutor_id: txn.tutor_id },
          data: {
            status: subscription_status.active,
            renewal_date: renewalDate,
            grace_until: null,
            amount: txn.amount,
            provider: txn.provider,
          },
        });
        await tx.tutor_profile.update({
          where: { user_id: txn.tutor_id },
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

  // --- shared with the maintenance sweep ---

  /** Create a pending collection (ledger row + gateway request). Requires a payment
   *  method and a configured price. */
  async createCollection(tutorId: bigint, purpose: payment_purpose): Promise<payment_transaction> {
    const sub = await this.prisma.subscription.findUnique({ where: { tutor_id: tutorId } });
    if (!sub) {
      throw new NotFoundException('Subscription not found');
    }
    if (!sub.provider || !sub.payer_number_ref) {
      throw new BadRequestException('Add a mobile-money payment method first');
    }
    const amount = this.requirePrice();

    const txn = await this.prisma.payment_transaction.create({
      data: {
        tutor_id: tutorId,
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
    const existing = await this.prisma.subscription.findUnique({ where: { tutor_id: tutorId } });
    if (existing) {
      return existing;
    }
    // Defaults (status 'trial', auto_renew true) match tutor_profile.subscription_state.
    return this.prisma.subscription.create({
      data: { tutor_id: tutorId, currency: this.currency() },
    });
  }

  private requirePrice(): number {
    const price = this.safePrice();
    if (price == null) {
      throw new ServiceUnavailableException(
        'Subscription price is not configured (SUBSCRIPTION_PRICE_ZMW)',
      );
    }
    return price;
  }

  private safePrice(): number | null {
    const raw = this.config.get<string>('SUBSCRIPTION_PRICE_ZMW');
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
