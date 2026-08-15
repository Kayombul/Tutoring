import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from './audit.service';
import { toBigId } from '../common/ids';
import { admin_action_type, Prisma, subscription_status } from '../generated/prisma/client';

@Injectable()
export class AdminSubscriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listSubscriptions(opts: { status?: subscription_status; page: number; pageSize: number }) {
    const where: Prisma.subscriptionWhereInput = opts.status ? { status: opts.status } : {};
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.subscription.count({ where }),
      this.prisma.subscription.findMany({
        where,
        orderBy: { user_id: 'asc' },
        skip: (opts.page - 1) * opts.pageSize,
        take: opts.pageSize,
        // One hop shorter than before: the subscription joins app_user directly now, so the
        // name/email no longer have to be reached through tutor_profile.
        include: { app_user: { select: { name: true, email: true } } },
      }),
    ]);
    return {
      items: rows.map((s) => ({
        tutorId: s.user_id.toString(),
        name: s.app_user.name,
        email: s.app_user.email,
        status: s.status,
        plan: s.plan,
        provider: s.provider,
        amount: s.amount == null ? null : Number(s.amount),
        currency: s.currency,
        autoRenew: s.auto_renew,
        renewalDate: this.dateStr(s.renewal_date),
        graceUntil: this.dateStr(s.grace_until),
      })),
      page: opts.page,
      pageSize: opts.pageSize,
      total,
    };
  }

  /** Extend a tutor's free trial by N days (FR-9.5). */
  async extendTrial(staffId: string, tutorId: string, days: number) {
    const tid = await this.assertTutor(tutorId);
    const tp = await this.prisma.tutor_profile.findUnique({
      where: { user_id: tid },
      select: { trial_end_date: true },
    });
    const base = tp?.trial_end_date ?? this.today();
    const newEnd = this.addDays(base, days);
    await this.prisma.$transaction([
      this.prisma.tutor_profile.update({ where: { user_id: tid }, data: { trial_end_date: newEnd } }),
      this.audit.log(admin_action_type.subscription_extended, {
        staffId,
        targetUser: tid,
        detail: { days, newTrialEnd: this.dateStr(newEnd) },
      }),
    ]);
    return { tutorId, trialEndDate: this.dateStr(newEnd) };
  }

  /** Comp N months: mark active with a future renewal date, no charge (FR-9.5). */
  async comp(staffId: string, tutorId: string, months: number) {
    const tid = await this.assertTutor(tutorId);
    const renewal = this.addMonths(this.today(), months);
    await this.prisma.$transaction([
      this.prisma.subscription.update({
        where: { user_id: tid },
        data: { status: subscription_status.active, renewal_date: renewal, grace_until: null },
      }),
      this.prisma.tutor_profile.update({
        where: { user_id: tid },
        data: { subscription_state: subscription_status.active },
      }),
      this.audit.log(admin_action_type.subscription_comped, {
        staffId,
        targetUser: tid,
        detail: { months, renewalDate: this.dateStr(renewal) },
      }),
    ]);
    return { tutorId, status: subscription_status.active, renewalDate: this.dateStr(renewal) };
  }

  async cancel(staffId: string, tutorId: string) {
    const tid = await this.assertTutor(tutorId);
    await this.prisma.$transaction([
      this.prisma.subscription.update({
        where: { user_id: tid },
        data: { status: subscription_status.cancelled, grace_until: null },
      }),
      this.prisma.tutor_profile.update({
        where: { user_id: tid },
        data: { subscription_state: subscription_status.cancelled },
      }),
      this.audit.log(admin_action_type.subscription_cancelled, { staffId, targetUser: tid }),
    ]);
    return { tutorId, status: subscription_status.cancelled };
  }

  // --- helpers ---

  private async assertTutor(tutorId: string): Promise<bigint> {
    const tid = toBigId(tutorId, 'tutorId');
    const sub = await this.prisma.subscription.findUnique({ where: { user_id: tid }, select: { user_id: true } });
    if (!sub) {
      // Ensure the tutor exists even if a subscription row was never created.
      const tp = await this.prisma.tutor_profile.findUnique({ where: { user_id: tid }, select: { user_id: true } });
      if (!tp) {
        throw new NotFoundException('Tutor not found');
      }
      await this.prisma.subscription.create({ data: { user_id: tid } });
    }
    return tid;
  }

  private today(): Date {
    const d = new Date();
    d.setUTCHours(0, 0, 0, 0);
    return d;
  }

  private addDays(from: Date, days: number): Date {
    const d = new Date(from);
    d.setUTCDate(d.getUTCDate() + days);
    return d;
  }

  private addMonths(from: Date, months: number): Date {
    const d = new Date(from);
    d.setUTCMonth(d.getUTCMonth() + months);
    return d;
  }

  private dateStr(d: Date | null): string | null {
    return d ? d.toISOString().slice(0, 10) : null;
  }
}
