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
  autoEnded: number;
}

/**
 * Timeout-driven session transitions (the parts of the state machine that fire on the
 * clock rather than a user action). Runs on a cron and can also be triggered manually
 * (non-production) for testing.
 *
 *  - expire   requested requests past request_expires_at              (FR-4.2)
 *  - autoEnd  in_progress, one party stopped, other never confirmed   (URGENT_BUGS item 9)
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
    if (result.expired || result.stalled || result.flagged || result.autoEnded) {
      this.logger.log(
        `sweep: expired=${result.expired} autoEnded=${result.autoEnded} ` +
          `stalled=${result.stalled} flagged=${result.flagged}`,
      );
    }
  }

  async runAll(): Promise<SweepResult> {
    // autoEndUnconfirmedStops runs before resolveStalledTimers, not in parallel with it:
    // it moves sessions out of `in_progress`, and the stall query selects on
    // `in_progress`. Running them concurrently would let a single session be picked up by
    // both in the same tick.
    const autoEnded = await this.autoEndUnconfirmedStops();
    const [expired, stalled, flagged] = await Promise.all([
      this.expireRequests(),
      this.resolveStalledTimers(),
      this.flagMissingPaymentAcks(),
    ]);
    return { expired, stalled, flagged, autoEnded };
  }

  /**
   * Ends sessions where one party stopped the timer and the other never confirmed
   * (URGENT_BUGS item 9).
   *
   * The absent party's end time is set to the *first* party's end time, not to now. The
   * session genuinely stopped when the first person stopped; billing the extra half hour
   * of nobody being there would be charging for the counterparty's inattention. Equal
   * ends also mean the two logged durations agree, so this resolves as `stop_agreed`
   * rather than landing in the disputed path — there is nothing in dispute here, one
   * person simply walked away from their phone.
   *
   * `auto_ended_at` records that this was not a mutual finish, so both the notification
   * wording and the admin view can be honest about it.
   */
  async autoEndUnconfirmedStops(): Promise<number> {
    const cutoffMinutes = this.stopConfirmMinutes();

    // One statement, selecting and transitioning in the same breath, with RETURNING to
    // learn which rows this run actually moved.
    //
    // The alternative — SELECT the due ids, then UPDATE them — has a race: the cron fires
    // every minute, and if a tick ever overruns, two runs select the same rows and both
    // notify, so both parties get the "session ended" alert twice. `FOR UPDATE SKIP
    // LOCKED` on the SELECT does not fix that, because the row locks are released when
    // that statement's implicit transaction ends, well before the UPDATE runs. Making the
    // status condition part of the UPDATE itself means the loser of the race matches zero
    // rows and sends nothing.
    //
    // Every expression on the right-hand side sees the OLD row (Postgres evaluates a SET
    // list against the pre-update tuple), so COALESCE(student_timer_end, tutor_timer_end)
    // is the first party's stop time even though both columns are being written here.
    const ended = await this.prisma.$queryRaw<{ id: bigint }[]>(Prisma.sql`
      UPDATE booking_session
      SET student_timer_end = COALESCE(student_timer_end, tutor_timer_end),
          tutor_timer_end   = COALESCE(tutor_timer_end, student_timer_end),
          status            = ${session_status.completed}::session_status,
          timer_agreement   = ${timer_agreement.stop_agreed}::timer_agreement,
          auto_ended_at     = now(),
          completed_at      = COALESCE(student_timer_end, tutor_timer_end),
          updated_at        = now(),
          -- Measured from the LATER of the two starts (the session was not truly running
          -- until both had started) to the FIRST stop. Both choices favour the shorter
          -- duration, matching the existing FR-4.5 rule that ambiguity resolves in the
          -- paying student's favour.
          dispute_resolution_value = GREATEST(0, round(extract(epoch from (
            COALESCE(student_timer_end, tutor_timer_end)
            - GREATEST(student_timer_start, tutor_timer_start)
          )) / 60))::int,
          payment_ack_deadline = now() + make_interval(hours => ${this.paymentAckWindowHours()})
      WHERE status = 'in_progress'
        AND (student_timer_end IS NULL) <> (tutor_timer_end IS NULL)
        AND student_timer_start IS NOT NULL
        AND tutor_timer_start IS NOT NULL
        AND COALESCE(student_timer_end, tutor_timer_end)
            + make_interval(mins => ${cutoffMinutes}) < now()
      RETURNING id
    `);
    if (ended.length === 0) return 0;

    await this.notifyAutoEnded(ended.map((r) => r.id));
    return ended.length;
  }

  /**
   * Tells both parties the session ended on its own.
   *
   * They get different messages on purpose. The person who stopped is the one the app
   * sends to the rating screen, so their notice is a confirmation. The person who never
   * confirmed is being told something happened without them, so theirs says so plainly
   * and prompts them to rate — item 9 asks for exactly this asymmetry.
   */
  private async notifyAutoEnded(ids: bigint[]): Promise<void> {
    const sessions = await this.prisma.booking_session.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        student_id: true,
        tutor_id: true,
        dispute_resolution_value: true,
        app_user_booking_session_student_idToapp_user: { select: { name: true } },
        app_user_booking_session_tutor_idToapp_user: { select: { name: true } },
      },
    });

    for (const s of sessions) {
      const minutes = s.dispute_resolution_value ?? 0;
      const bookingId = s.id.toString();
      const studentName = s.app_user_booking_session_student_idToapp_user.name;
      const tutorName = s.app_user_booking_session_tutor_idToapp_user.name;

      await this.notifications.notifyMany(
        [s.student_id.toString(), s.tutor_id.toString()],
        'session_auto_ended',
        'Session ended automatically',
        `Your session was logged at ${minutes} minute${minutes === 1 ? '' : 's'} and ended ` +
          'automatically because it was not confirmed by both of you.',
        { bookingId, autoEnded: 'true' },
      );

      // Second, separate nudge to rate — item 9 asks for a rating prompt, and folding it
      // into the message above would make one notification carry two different asks.
      await this.notifications.notify(
        s.student_id.toString(),
        'session_rate_prompt',
        'Rate your session',
        `How was your session with ${tutorName}? Rating is optional.`,
        { bookingId },
      );
      await this.notifications.notify(
        s.tutor_id.toString(),
        'session_rate_prompt',
        'Rate your session',
        `How was your session with ${studentName}? Rating is optional.`,
        { bookingId },
      );
    }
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

  /** Item 9 specifies 30 minutes; configurable so it can be shortened for testing. */
  private stopConfirmMinutes(): number {
    return Number(this.config.get<string>('SESSION_STOP_CONFIRM_MINUTES') ?? 30);
  }

  /** Mirrors BookingsService's window so an auto-ended session gets the same ack deadline. */
  private paymentAckWindowHours(): number {
    return Number(this.config.get<string>('PAYMENT_ACK_WINDOW_HOURS') ?? 48);
  }
}
