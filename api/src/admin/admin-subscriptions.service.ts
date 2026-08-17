import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from './audit.service';
import { toBigId } from '../common/ids';
import { admin_action_type, plan_tier, Prisma, subscription_status } from '../generated/prisma/client';

@Injectable()
export class AdminSubscriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listSubscriptions(opts: {
    status?: subscription_status;
    plan?: plan_tier;
    page: number;
    pageSize: number;
  }) {
    const where: Prisma.subscriptionWhereInput = {
      ...(opts.status ? { status: opts.status } : {}),
      ...(opts.plan ? { plan: opts.plan } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.subscription.count({ where }),
      this.prisma.subscription.findMany({
        where,
        orderBy: { user_id: 'asc' },
        skip: (opts.page - 1) * opts.pageSize,
        take: opts.pageSize,
        // One hop shorter than before: the subscription joins app_user directly now, so the
        // name/email no longer have to be reached through tutor_profile.
        include: { app_user: { select: { name: true, email: true, is_tutor: true } } },
      }),
    ]);
    return {
      items: rows.map((s) => ({
        userId: s.user_id.toString(),
        // Kept alongside userId so an older admin build does not lose the identifier the
        // moment this deploys. Subscribers are no longer all tutors, so the name is now a
        // lie for half of them — remove it once the console is known to be updated.
        tutorId: s.user_id.toString(),
        isTutor: s.app_user.is_tutor,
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


  /**
   * Move an account between tiers.
   *
   * Separate from comp/extend/cancel because it changes what someone is ENTITLED to rather
   * than how long they have it, and it is the one staff action that can silently take a
   * capability away from a paying user. Role is enforced here for the same reason it is
   * enforced on the user-facing path: a student on tutor_pro would resolve entitlements that
   * make no sense for their account.
   */
  async setPlan(staffId: string, userId: string, plan: plan_tier) {
    const uid = toBigId(userId);
    const user = await this.prisma.app_user.findUnique({
      where: { id: uid },
      select: { is_tutor: true },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    const tutorTiers: plan_tier[] = [plan_tier.tutor_standard, plan_tier.tutor_pro];
    const studentTiers: plan_tier[] = [plan_tier.student_plus];
    const allowed = plan === plan_tier.free
      ? [plan_tier.free]
      : user.is_tutor
        ? tutorTiers
        : studentTiers;
    if (!allowed.includes(plan)) {
      throw new BadRequestException(
        `${plan} is not valid for this account (allowed: ${allowed.join(', ')})`,
      );
    }

    const existing = await this.prisma.subscription.findUnique({ where: { user_id: uid } });
    if (!existing) {
      throw new NotFoundException('This account has no subscription to change');
    }

    await this.prisma.$transaction([
      this.prisma.subscription.update({ where: { user_id: uid }, data: { plan } }),
      this.audit.log(admin_action_type.subscription_plan_changed, {
        staffId,
        targetUser: uid,
        // Both sides recorded: "moved to pro" is not answerable later without knowing what
        // they were on, and this is exactly the action someone disputes.
        detail: `${existing.plan} -> ${plan}`,
      }),
    ]);
    return { userId, plan };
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
