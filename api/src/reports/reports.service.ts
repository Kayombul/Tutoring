import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { toBigId } from '../common/ids';
import { CreateReportDto } from './dto/create-report.dto';
import { ListReportsDto } from './dto/list-reports.dto';
import { Prisma, report_type, session_status } from '../generated/prisma/client';

/** Total weighted strikes that trigger an automatic ban pending staff review (FR-6.3). */
const BAN_THRESHOLD = 3;

/** Session statuses that count as genuine shared history between two accounts. */
const GENUINE_STATUSES: session_status[] = [
  session_status.confirmed,
  session_status.in_progress,
  session_status.completed,
  session_status.closed,
  session_status.stalled,
  session_status.staff_flagged,
];

const reportTargetInclude = {
  app_user_report_target_idToapp_user: { select: { id: true, name: true } },
} satisfies Prisma.reportInclude;

type ReportWithTarget = Prisma.reportGetPayload<{ include: typeof reportTargetInclude }>;

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * File a report (FR-2.10 / FR-3.8 / FR-6.2). Weighting (FR-6.3):
   *  - shared history (a real session between the two accounts) → auto-issue a weighted
   *    strike that counts toward a ban immediately;
   *  - no shared history → record the report only; it carries no weight until a staff
   *    member reviews it (in the admin app), so brigading strangers can't stack strikes.
   * Reaching {BAN_THRESHOLD} weighted strikes auto-bans the target, pending staff review.
   * The reporter never sees the enforcement outcome on the target.
   */
  async fileReport(reporterId: string, dto: CreateReportDto) {
    const uid = toBigId(reporterId);
    const tid = toBigId(dto.targetId, 'targetId');
    if (uid === tid) {
      throw new BadRequestException('You cannot report yourself');
    }
    const target = await this.prisma.app_user.findUnique({
      where: { id: tid },
      select: { id: true, is_tutor: true },
    });
    if (!target) {
      throw new NotFoundException('Target user not found');
    }

    let sessionId: bigint | null = null;
    let sharedHistory: boolean;

    if (dto.sessionId) {
      sessionId = toBigId(dto.sessionId, 'sessionId');
      const session = await this.prisma.booking_session.findUnique({
        where: { id: sessionId },
        select: { student_id: true, tutor_id: true },
      });
      if (!session) {
        throw new BadRequestException('session not found');
      }
      const parties = [session.student_id, session.tutor_id];
      if (!parties.includes(uid) || !parties.includes(tid)) {
        throw new BadRequestException(
          'reporter and target must both be participants of the session',
        );
      }
      const duplicate = await this.prisma.report.findFirst({
        where: { reporter_id: uid, target_id: tid, session_id: sessionId },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException('You have already reported this user for this session');
      }
      sharedHistory = true;
    } else {
      sharedHistory = await this.hasSharedHistory(uid, tid);
    }

    // Captured inside the transaction, acted on after it commits: the strike notice must
    // not be sent for a transaction that then rolls back, and notify() does its own writes
    // plus a push send, neither of which belongs inside this one.
    let issuedWeight: number | null = null;
    let strikeTotal = 0;
    let banned = false;

    const created = await this.prisma.$transaction(async (txClient) => {
      // The generated client's transaction-client type doesn't surface model delegates,
      // but the runtime client does — cast to reach them (we only call model methods).
      const tx = txClient as unknown as PrismaService;
      const report = await tx.report.create({
        data: {
          reporter_id: uid,
          target_id: tid,
          session_id: sessionId,
          report_type: dto.reportType,
          reason: dto.reason,
        },
        include: reportTargetInclude,
      });

      if (sharedHistory) {
        issuedWeight = this.weightFor(dto.reportType);
        await tx.strike_record.create({
          data: {
            user_id: tid,
            report_id: report.id,
            weight: issuedWeight,
          },
        });

        // Keep the tutor-side denormalised caches in step (students have no such cache).
        if (target.is_tutor) {
          await tx.tutor_profile.update({
            where: { user_id: tid },
            data: {
              strike_count: { increment: 1 },
              ...(dto.reportType === report_type.no_show
                ? { no_show_count: { increment: 1 } }
                : {}),
            },
          });
        }

        const agg = await tx.strike_record.aggregate({
          where: { user_id: tid },
          _sum: { weight: true },
        });
        const total = agg._sum.weight == null ? 0 : Number(agg._sum.weight);
        strikeTotal = total;
        if (total >= BAN_THRESHOLD) {
          banned = true;
          await tx.app_user.update({ where: { id: tid }, data: { is_banned: true } });
        }
      }

      return report;
    });

    if (issuedWeight !== null) {
      await this.notifyStruckUser(tid, strikeTotal, banned);
    }

    return this.mapReport(created);
  }

  /**
   * Tell the struck user they were struck, and how close that puts them to a ban
   * (URGENT_BUGS item 11). Before this, strikes accrued and a ban landed with no warning
   * at any point — the first thing a user learned was that they could no longer sign in.
   *
   * This is deliberately at odds with nothing in item 10's "the reported party must not be
   * made aware of the report": it names no reporter, no session, no report and no reason,
   * so it cannot be used to work out who filed it. It says only that a guideline was
   * broken and what the consequence is, which is what makes the strike system a deterrent
   * rather than a trapdoor.
   *
   * Never allowed to throw. A notification failure must not fail the report itself — the
   * strike is already committed, and losing the report would be far worse than losing the
   * notice.
   */
  private async notifyStruckUser(userId: bigint, total: number, banned: boolean): Promise<void> {
    try {
      if (banned) {
        await this.notifications.notify(
          userId.toString(),
          'account_banned',
          'Your account has been suspended',
          `You reached ${BAN_THRESHOLD} strikes for breaking PeerTute's community guidelines, ` +
            'and your account is suspended pending staff review.',
          { strikeTotal: String(total) },
        );
        return;
      }

      // Weights are fractional (a no-show is 0.5), so the remaining count is too. Round it
      // *down* to whole strikes — telling someone they have "1.5 strikes left" invites them
      // to test what half a strike means, and understating the allowance is the safe error.
      const remaining = Math.max(0, Math.floor(BAN_THRESHOLD - total));
      const warning =
        remaining === 0
          ? 'One more will suspend your account.'
          : `${remaining} more ${remaining === 1 ? 'strike' : 'strikes'} will suspend your account.`;
      await this.notifications.notify(
        userId.toString(),
        'strike_issued',
        'You’ve received a strike',
        `You broke PeerTute's community guidelines and a strike was added to your account. ${warning}`,
        { strikeTotal: String(total), strikesRemaining: String(remaining) },
      );
    } catch (e) {
      this.logger.warn(
        `Failed to notify user ${userId.toString()} of a strike: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /** Reports the current user has filed. */
  async listMyReports(reporterId: string, dto: ListReportsDto) {
    const uid = toBigId(reporterId);
    const where: Prisma.reportWhereInput = { reporter_id: uid };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.report.count({ where }),
      this.prisma.report.findMany({
        where,
        orderBy: { created_at: 'desc' },
        skip: (dto.page - 1) * dto.pageSize,
        take: dto.pageSize,
        include: reportTargetInclude,
      }),
    ]);
    return {
      items: rows.map((r) => this.mapReport(r)),
      page: dto.page,
      pageSize: dto.pageSize,
      total,
    };
  }

  // --- helpers ---

  private weightFor(type: report_type): number {
    // A no-show is lighter than misconduct (FR-2.10 "lightweight no-show flag").
    return type === report_type.no_show ? 0.5 : 1.0;
  }

  private async hasSharedHistory(a: bigint, b: bigint): Promise<boolean> {
    const shared = await this.prisma.booking_session.findFirst({
      where: {
        status: { in: GENUINE_STATUSES },
        OR: [
          { student_id: a, tutor_id: b },
          { student_id: b, tutor_id: a },
        ],
      },
      select: { id: true },
    });
    return shared != null;
  }

  private mapReport(r: ReportWithTarget) {
    const target = r.app_user_report_target_idToapp_user;
    return {
      id: r.id.toString(),
      target: { id: target.id.toString(), name: target.name },
      reportType: r.report_type,
      reason: r.reason,
      status: r.status,
      sessionId: r.session_id?.toString() ?? null,
      createdAt: r.created_at.toISOString(),
    };
  }
}
