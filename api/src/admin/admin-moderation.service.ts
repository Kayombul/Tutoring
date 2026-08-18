import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from './audit.service';
import { toBigId } from '../common/ids';
import {
  admin_action_type,
  Prisma,
  report_status,
  report_type,
  session_status,
} from '../generated/prisma/client';

import { findViolationCategory } from '../reports/violation-categories';
import { BanNoticeService } from '../reports/ban-notice.service';

const BAN_THRESHOLD = 3;
const FLAGGED_STATUSES: session_status[] = [session_status.stalled, session_status.staff_flagged];

@Injectable()
export class AdminModerationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly banNotice: BanNoticeService,
  ) {}

  async listReports(opts: { status?: report_status; page: number; pageSize: number }) {
    const where: Prisma.reportWhereInput = { status: opts.status ?? report_status.open };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.report.count({ where }),
      this.prisma.report.findMany({
        where,
        orderBy: { created_at: 'asc' },
        skip: (opts.page - 1) * opts.pageSize,
        take: opts.pageSize,
        include: {
          // Emails included per URGENT_BUGS item 10: staff must be able to contact either
          // party. Live values, so a changed address is still reachable; the snapshot below
          // separately preserves what they were when the report was filed.
          app_user_report_reporter_idToapp_user: { select: { id: true, name: true, email: true } },
          app_user_report_target_idToapp_user: { select: { id: true, name: true, email: true } },
        },
      }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id.toString(),
        reporter: {
          id: r.app_user_report_reporter_idToapp_user.id.toString(),
          name: r.app_user_report_reporter_idToapp_user.name,
          email: r.app_user_report_reporter_idToapp_user.email,
        },
        target: {
          id: r.app_user_report_target_idToapp_user.id.toString(),
          name: r.app_user_report_target_idToapp_user.name,
          email: r.app_user_report_target_idToapp_user.email,
        },
        reportType: r.report_type,
        violationCategory: r.violation_category,
        violationLabel: r.violation_category
          ? (findViolationCategory(r.violation_category)?.label ?? r.violation_category)
          : null,
        reason: r.reason,
        status: r.status,
        sessionId: r.session_id?.toString() ?? null,
        // Where they met, what was agreed, and both parties as at report time.
        sessionSnapshot: r.session_snapshot ?? null,
        createdAt: r.created_at.toISOString(),
      })),
      page: opts.page,
      pageSize: opts.pageSize,
      total,
    };
  }

  async resolveReport(staffId: string, reportId: string, note?: string) {
    const rid = toBigId(reportId, 'reportId');
    const report = await this.prisma.report.findUnique({ where: { id: rid }, select: { id: true, target_id: true } });
    if (!report) {
      throw new NotFoundException('Report not found');
    }
    await this.prisma.$transaction([
      this.prisma.report.update({
        where: { id: rid },
        data: { status: report_status.resolved, reviewed_by_staff_id: BigInt(staffId) },
      }),
      this.audit.log(admin_action_type.report_resolved, {
        staffId,
        targetUser: report.target_id,
        detail: { reportId, note: note ?? null },
      }),
    ]);
    return { id: reportId, status: report_status.resolved };
  }

  /**
   * Manually issue a weighted strike from a report (FR-6.3 — the path for no-shared-history
   * reports that require staff review before counting). Recomputes the ban threshold.
   */
  async issueStrike(staffId: string, reportId: string, weight: number) {
    if (!(weight >= 0 && weight <= 5)) {
      throw new BadRequestException('weight must be between 0 and 5');
    }
    const rid = toBigId(reportId, 'reportId');
    const report = await this.prisma.report.findUnique({
      where: { id: rid },
      select: { id: true, target_id: true, report_type: true },
    });
    if (!report) {
      throw new NotFoundException('Report not found');
    }
    const targetId = report.target_id;

    const banned = await this.prisma.$transaction(async (txClient) => {
      const tx = txClient as unknown as PrismaService;
      await tx.strike_record.create({ data: { user_id: targetId, report_id: rid, weight } });
      const tp = await tx.tutor_profile.findUnique({ where: { user_id: targetId }, select: { user_id: true } });
      if (tp) {
        await tx.tutor_profile.update({
          where: { user_id: targetId },
          data: {
            strike_count: { increment: 1 },
            ...(report.report_type === report_type.no_show ? { no_show_count: { increment: 1 } } : {}),
          },
        });
      }
      const agg = await tx.strike_record.aggregate({ where: { user_id: targetId }, _sum: { weight: true } });
      const total = agg._sum.weight == null ? 0 : Number(agg._sum.weight);
      let didBan = false;
      if (total >= BAN_THRESHOLD) {
        await tx.app_user.update({ where: { id: targetId }, data: { is_banned: true } });
        didBan = true;
      }
      await tx.admin_action.create({
        data: {
          staff_id: BigInt(staffId),
          action: admin_action_type.strike_issued,
          target_user: targetId,
          detail: { reportId, weight, totalWeight: total, autoBanned: didBan },
        },
      });
      return didBan;
    });

    // Item 13, outside the transaction: a staff-issued strike that trips the threshold is
    // still a ban, and must be explained the same way an automatic one is.
    if (banned) await this.banNotice.sendForUser(targetId);

    return { reportId, weight, targetBanned: banned };
  }

  async listFlaggedSessions(opts: { page: number; pageSize: number }) {
    const where: Prisma.booking_sessionWhereInput = { status: { in: FLAGGED_STATUSES } };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.booking_session.count({ where }),
      this.prisma.booking_session.findMany({
        where,
        orderBy: { updated_at: 'asc' },
        skip: (opts.page - 1) * opts.pageSize,
        take: opts.pageSize,
        include: {
          app_user_booking_session_student_idToapp_user: { select: { id: true, name: true } },
          app_user_booking_session_tutor_idToapp_user: { select: { id: true, name: true } },
          course: { select: { code: true, title: true } },
        },
      }),
    ]);
    return {
      items: rows.map((s) => ({
        id: s.id.toString(),
        status: s.status,
        staffFlagReason: s.staff_flag_reason,
        student: { id: s.app_user_booking_session_student_idToapp_user.id.toString(), name: s.app_user_booking_session_student_idToapp_user.name },
        tutor: { id: s.app_user_booking_session_tutor_idToapp_user.id.toString(), name: s.app_user_booking_session_tutor_idToapp_user.name },
        course: `${s.course.code} — ${s.course.title}`,
        disputeResolutionValue: s.dispute_resolution_value,
        updatedAt: s.updated_at.toISOString(),
      })),
      page: opts.page,
      pageSize: opts.pageSize,
      total,
    };
  }


  /**
   * Tutors whose completed sessions students repeatedly never confirm payment for.
   *
   * Payment happens off-platform, so PeerTute cannot see whether money moved — only whether
   * the student was willing to say it did. A student who felt short-changed simply never
   * confirms, which used to be an invisible dead end: no report, no review, nothing for staff
   * to look at.
   *
   * This is a SIGNAL, not an accusation. Students forget, sessions end awkwardly, phones die.
   * That is why it ranks on **distinct students** rather than raw session count: one person
   * never confirming says nothing, five different people never confirming is a pattern. Staff
   * still have to look.
   *
   * Only sessions past their acknowledgement deadline count, so a session that ended an hour
   * ago is not evidence of anything yet.
   */
  async listUnacknowledgedSignals(opts: { minStudents: number; page: number; pageSize: number }) {
    const rows = await this.prisma.$queryRaw<
      {
        tutor_id: bigint;
        name: string;
        email: string;
        distinct_students: number;
        session_count: number;
        unpaid_minutes: number;
        last_session_at: Date;
        total_count: number;
      }[]
    >(Prisma.sql`
      WITH unacked AS (
        SELECT bs.tutor_id,
               bs.student_id,
               bs.dispute_resolution_value,
               COALESCE(bs.updated_at, bs.created_at) AS at
        FROM booking_session bs
        WHERE bs.status IN ('completed', 'closed')
          AND bs.payment_ack_student = false
          -- Past the window the student had to confirm in. Without this, every session that
          -- ended in the last hour would look like a refusal.
          AND (bs.payment_ack_deadline IS NULL OR bs.payment_ack_deadline < now())
      ),
      agg AS (
        SELECT tutor_id,
               COUNT(DISTINCT student_id)::int AS distinct_students,
               COUNT(*)::int                   AS session_count,
               COALESCE(SUM(dispute_resolution_value), 0)::int AS unpaid_minutes,
               MAX(at)                         AS last_session_at
        FROM unacked
        GROUP BY tutor_id
        HAVING COUNT(DISTINCT student_id) >= ${opts.minStudents}
      )
      SELECT a.*, u.name, u.email, COUNT(*) OVER()::int AS total_count
      FROM agg a
      JOIN app_user u ON u.id = a.tutor_id
      ORDER BY a.distinct_students DESC, a.session_count DESC
      LIMIT ${opts.pageSize} OFFSET ${(opts.page - 1) * opts.pageSize}
    `);

    return {
      items: rows.map((r) => ({
        tutor: { id: r.tutor_id.toString(), name: r.name, email: r.email },
        distinctStudents: r.distinct_students,
        sessionCount: r.session_count,
        unpaidMinutes: r.unpaid_minutes,
        lastSessionAt: r.last_session_at.toISOString(),
      })),
      page: opts.page,
      pageSize: opts.pageSize,
      total: rows.length > 0 ? rows[0].total_count : 0,
    };
  }

  async forceResolveSession(staffId: string, sessionId: string, note?: string) {
    const sid = toBigId(sessionId, 'sessionId');
    const session = await this.prisma.booking_session.findUnique({ where: { id: sid }, select: { id: true, status: true } });
    if (!session) {
      throw new NotFoundException('Session not found');
    }
    if (!FLAGGED_STATUSES.includes(session.status)) {
      throw new BadRequestException('Only stalled or staff-flagged sessions can be force-resolved');
    }
    await this.prisma.$transaction([
      this.prisma.booking_session.update({
        where: { id: sid },
        data: { status: session_status.closed, staff_flag_reason: null, updated_at: new Date() },
      }),
      this.audit.log(admin_action_type.session_force_resolved, {
        staffId,
        targetSession: sid,
        detail: { note: note ?? null, previousStatus: session.status },
      }),
    ]);
    return { id: sessionId, status: session_status.closed };
  }
}
