import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { Prisma, session_status, timer_agreement } from '../generated/prisma/client';

export interface SweepResult {
  expired: number;
  stalled: number;
  flagged: number;
}

/**
 * Timeout-driven session transitions (the parts of the state machine that fire on the
 * clock rather than a user action). Runs on a cron and can also be triggered manually
 * (non-production) for testing.
 *
 *  - expire   requested requests past request_expires_at              (FR-4.2)
 *  - stall    in_progress + disputed timers, 24h after both stopped   (FR-4.5) → lock to lower
 *  - flag     completed sessions past the payment-ack window          (FR-4.6)
 */
@Injectable()
export class SessionMaintenanceService {
  private readonly logger = new Logger(SessionMaintenanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async runScheduled(): Promise<void> {
    const result = await this.runAll();
    if (result.expired || result.stalled || result.flagged) {
      this.logger.log(
        `sweep: expired=${result.expired} stalled=${result.stalled} flagged=${result.flagged}`,
      );
    }
  }

  async runAll(): Promise<SweepResult> {
    const [expired, stalled, flagged] = await Promise.all([
      this.expireRequests(),
      this.resolveStalledTimers(),
      this.flagMissingPaymentAcks(),
    ]);
    return { expired, stalled, flagged };
  }

  /** Auto-decline booking requests nobody answered in time (FR-4.2). */
  async expireRequests(): Promise<number> {
    const expiring = await this.prisma.booking_session.findMany({
      where: { status: session_status.requested, request_expires_at: { lt: new Date() } },
      select: { id: true, student_id: true },
    });
    if (expiring.length === 0) return 0;
    await this.prisma.booking_session.updateMany({
      where: { id: { in: expiring.map((s) => s.id) } },
      data: { status: session_status.expired, updated_at: new Date() },
    });
    for (const s of expiring) {
      await this.notifications.notify(
        s.student_id.toString(),
        'booking_timeout',
        'Request timed out',
        'Your booking request timed out with no response.',
        { bookingId: s.id.toString() },
      );
    }
    return expiring.length;
  }

  /**
   * Disputed timers unresolved 24h after both parties stopped auto-resolve to the LOWER
   * logged duration (protects the paying student), mark the session stalled, and flag it
   * for staff (FR-4.5). The lower duration is computed in SQL from the timer columns.
   */
  async resolveStalledTimers(): Promise<number> {
    const stallHours = this.stallHours();
    const affected = await this.prisma.$executeRaw(Prisma.sql`
      UPDATE booking_session
      SET status = ${session_status.stalled}::session_status,
          timer_agreement = ${timer_agreement.disputed}::timer_agreement,
          staff_flag_reason = 'timer_stall',
          completed_at = now(),
          updated_at = now(),
          dispute_resolution_value = LEAST(
            round(extract(epoch from (student_timer_end - student_timer_start)) / 60),
            round(extract(epoch from (tutor_timer_end   - tutor_timer_start))   / 60)
          )::int
      WHERE status = 'in_progress'
        AND timer_agreement = 'disputed'
        AND student_timer_end IS NOT NULL AND tutor_timer_end IS NOT NULL
        AND GREATEST(student_timer_end, tutor_timer_end) + make_interval(hours => ${stallHours}) < now()
    `);
    return affected;
  }

  /** Completed sessions that didn't get both payment acks in time flag for staff (FR-4.6). */
  async flagMissingPaymentAcks(): Promise<number> {
    const res = await this.prisma.booking_session.updateMany({
      where: {
        status: session_status.completed,
        payment_ack_deadline: { lt: new Date() },
        NOT: { AND: [{ payment_ack_student: true }, { payment_ack_tutor: true }] },
      },
      data: {
        status: session_status.staff_flagged,
        staff_flag_reason: 'missing_payment_ack',
        updated_at: new Date(),
      },
    });
    return res.count;
  }

  private stallHours(): number {
    return Number(this.config.get<string>('TIMER_STALL_HOURS') ?? 24);
  }
}
