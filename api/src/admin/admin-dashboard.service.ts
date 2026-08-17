import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  report_status,
  session_status,
  subscription_status,
  verification_status, plan_tier } from '../generated/prisma/client';

@Injectable()
export class AdminDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  /** Basic operational metrics (FR-9.1). */
  async getDashboard() {
    const weekAgo = new Date(Date.now() - 7 * 86400000);
    const [
      users,
      students,
      tutors,
      banned,
      sessionsThisWeek,
      openReports,
      flaggedSessions,
      paidSubscriptions,
      trialSubscriptions,
      pendingVerifications,
      byTier,
    ] = await Promise.all([
      this.prisma.app_user.count(),
      this.prisma.app_user.count({ where: { is_student: true } }),
      this.prisma.app_user.count({ where: { is_tutor: true } }),
      this.prisma.app_user.count({ where: { is_banned: true } }),
      this.prisma.booking_session.count({ where: { created_at: { gte: weekAgo } } }),
      this.prisma.report.count({ where: { status: report_status.open } }),
      this.prisma.booking_session.count({
        where: { status: { in: [session_status.stalled, session_status.staff_flagged] } },
      }),
      this.prisma.subscription.count({ where: { status: subscription_status.active } }),
      this.prisma.subscription.count({ where: { status: subscription_status.trial } }),
      this.prisma.tutor_profile.count({ where: { verification_state: verification_status.pending } }),
      // Split by tier as well as status: "12 paid subscriptions" stopped being a useful
      // number the moment students could subscribe too, since it silently mixes K10 and K99
      // rows into one count.
      this.prisma.subscription.groupBy({
        by: ['plan'],
        where: {
          status: {
            in: [subscription_status.active, subscription_status.trial, subscription_status.grace],
          },
        },
        _count: { _all: true },
      }),
    ]);
    return {
      users,
      students,
      tutors,
      banned,
      sessionsThisWeek,
      openReports,
      flaggedSessions,
      paidSubscriptions,
      trialSubscriptions,
      pendingVerifications,
      subscriptionsByTier: Object.fromEntries(
        // Every tier present, including zeros: a missing key reads as "no data" in the
        // console, which is a different thing from "nobody bought it".
        Object.values(plan_tier).map((t) => [
          t,
          byTier.find((r) => r.plan === t)?._count._all ?? 0,
        ]),
      ),
    };
  }

  /** Recent staff audit trail (FR-9.7). */
  async getAudit(page: number, pageSize: number) {
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.admin_action.count(),
      this.prisma.admin_action.findMany({
        orderBy: { created_at: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { staff_user: { select: { name: true } } },
      }),
    ]);
    return {
      items: rows.map((a) => ({
        id: a.id.toString(),
        staff: a.staff_user.name,
        action: a.action,
        targetUser: a.target_user?.toString() ?? null,
        targetSession: a.target_session?.toString() ?? null,
        detail: a.detail,
        createdAt: a.created_at.toISOString(),
      })),
      page,
      pageSize,
      total,
    };
  }
}
