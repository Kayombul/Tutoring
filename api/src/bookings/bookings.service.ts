import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';
import { CreateBookingDto } from './dto/create-booking.dto';
import { SetLocationDto } from './dto/set-location.dto';
import { ListBookingsDto } from './dto/list-bookings.dto';
import { EngagementService } from '../engagement/engagement.service';
import { NotificationsService } from '../notifications/notifications.service';
import { Prisma, session_status, timer_agreement } from '../generated/prisma/client';

const HOUR_MS = 3_600_000;

const sessionInclude = {
  app_user_booking_session_student_idToapp_user: { select: { id: true, name: true } },
  app_user_booking_session_tutor_idToapp_user: { select: { id: true, name: true } },
  course: true,
  meetup_location: true,
} satisfies Prisma.booking_sessionInclude;

type SessionWithRelations = Prisma.booking_sessionGetPayload<{ include: typeof sessionInclude }>;

/**
 * From a mapped session and the acting party's role, returns
 * `[acting party's display name, the *other* party's user id]` — the two things every
 * "tell the other person what just happened" notification needs.
 *
 * Exported so SessionMaintenanceService can word its auto-end notices the same way,
 * rather than re-deriving who is who from raw columns at each call site.
 */
export function counterparties(
  session: { student: { id: string; name: string }; tutor: { id: string; name: string } },
  role: 'student' | 'tutor',
): [string, string] {
  return role === 'student'
    ? [session.student.name, session.tutor.id]
    : [session.tutor.name, session.student.id];
}

/**
 * The booking + session state machine. Every transition is enforced HERE — the client
 * only requests a transition and the server decides if it is legal. Timers, the
 * mutual-agreement rule, the payment-ack gate, and the tutor-occupied flag are all
 * server-authoritative (this is what makes the trust features trustworthy).
 *
 * Coarse lifecycle (booking_session.status):
 *   requested → confirmed → in_progress → completed → closed
 * with declined / expired / cancelled / stalled / staff_flagged as off-ramps.
 * The dual-timer sub-states are derived from the timer columns + timer_agreement.
 * Timeout-driven transitions (expiry, 24h stall, payment-ack window) live in the
 * SessionMaintenanceService sweep.
 */
@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly engagement: EngagementService,
    private readonly notifications: NotificationsService,
  ) {}

  async createBooking(studentId: string, dto: CreateBookingDto) {
    const studentUid = toBigId(studentId);
    const tutorUid = toBigId(dto.tutorId, 'tutorId');
    if (studentUid === tutorUid) {
      throw new BadRequestException('You cannot book yourself');
    }

    const tutor = await this.prisma.app_user.findUnique({
      where: { id: tutorUid },
      include: { tutor_profile: true },
    });
    if (!tutor || !tutor.is_tutor || !tutor.tutor_profile) {
      throw new BadRequestException('Tutor not found');
    }
    if (tutor.is_banned || tutor.deleted_at) {
      throw new BadRequestException('Tutor is not available');
    }

    const courseUid = toBigId(dto.courseId, 'courseId');
    const teaches = await this.prisma.tutor_specialization.findUnique({
      where: { tutor_id_course_id: { tutor_id: tutorUid, course_id: courseUid } },
    });
    if (!teaches) {
      throw new BadRequestException('Tutor does not teach this course');
    }

    let meetupLocationId: bigint | null = null;
    if (dto.meetupLocationId) {
      meetupLocationId = toBigId(dto.meetupLocationId, 'meetupLocationId');
      const loc = await this.prisma.meetup_location.findUnique({ where: { id: meetupLocationId } });
      if (!loc || !loc.is_active) {
        throw new BadRequestException('Meetup location not found');
      }
      if (
        tutor.tutor_profile.university_id &&
        loc.university_id !== tutor.tutor_profile.university_id
      ) {
        throw new BadRequestException("Meetup location is not on the tutor's campus");
      }
    }

    const created = await this.prisma.booking_session.create({
      data: {
        student_id: studentUid,
        tutor_id: tutorUid,
        course_id: courseUid,
        meetup_location_id: meetupLocationId,
        location_note: dto.locationNote ?? null,
        agreed_rate: dto.agreedRate ?? null,
        agreed_period: dto.agreedPeriod ?? null,
        status: session_status.requested,
        request_expires_at: new Date(Date.now() + this.requestTimeoutHours() * HOUR_MS),
      },
    });
    const mapped = await this.fetchAndMap(created.id);
    await this.notifications.notify(
      dto.tutorId,
      'booking_requested',
      'New booking request',
      `${mapped.student.name} requested a session for ${mapped.course.title}`,
      { bookingId: mapped.id },
    );
    return mapped;
  }

  async accept(userId: string, sessionId: string) {
    const { session, role } = await this.loadParticipant(userId, sessionId);
    if (role !== 'tutor') {
      throw new ForbiddenException('Only the tutor can accept a request');
    }
    if (session.status !== session_status.requested) {
      throw new ConflictException(`Cannot accept a ${session.status} session`);
    }
    if (session.request_expires_at && session.request_expires_at < new Date()) {
      throw new ConflictException('This request has expired');
    }

    const now = new Date();
    // FR-7.1: the tutor's 30-day trial clock starts at their FIRST confirmed booking.
    const tp = await this.prisma.tutor_profile.findUnique({
      where: { user_id: session.tutor_id },
      select: { trial_start_date: true },
    });

    const ops: Prisma.PrismaPromise<unknown>[] = [
      this.prisma.booking_session.update({
        where: { id: session.id },
        data: { status: session_status.confirmed, confirmed_at: now, updated_at: now },
      }),
    ];
    if (tp && tp.trial_start_date == null) {
      const end = new Date(now);
      end.setDate(end.getDate() + 30);
      ops.push(
        this.prisma.tutor_profile.update({
          where: { user_id: session.tutor_id },
          data: { trial_start_date: now, trial_end_date: end },
        }),
      );
    }
    await this.prisma.$transaction(ops);
    await this.notifications.notify(
      session.student_id.toString(),
      'booking_accepted',
      'Booking accepted',
      'Your tutor accepted your session request.',
      { bookingId: session.id.toString() },
    );
    return this.fetchAndMap(session.id);
  }

  async decline(userId: string, sessionId: string) {
    const { session, role } = await this.loadParticipant(userId, sessionId);
    if (role !== 'tutor') {
      throw new ForbiddenException('Only the tutor can decline a request');
    }
    if (session.status !== session_status.requested) {
      throw new ConflictException(`Cannot decline a ${session.status} session`);
    }
    await this.setStatus(session.id, session_status.declined);
    await this.notifications.notify(
      session.student_id.toString(),
      'booking_declined',
      'Booking declined',
      'Your tutor declined your session request.',
      { bookingId: session.id.toString() },
    );
    return this.fetchAndMap(session.id);
  }

  async cancel(userId: string, sessionId: string) {
    const { session, role } = await this.loadParticipant(userId, sessionId);
    // FR-4.7: only before the session reaches in_progress.
    if (session.status !== session_status.requested && session.status !== session_status.confirmed) {
      throw new ConflictException('A session can only be cancelled before it starts');
    }
    await this.setStatus(session.id, session_status.cancelled);
    const otherPartyId = role === 'student' ? session.tutor_id : session.student_id;
    await this.notifications.notify(
      otherPartyId.toString(),
      'booking_cancelled',
      'Booking cancelled',
      'A session you were part of was cancelled.',
      { bookingId: session.id.toString() },
    );
    return this.fetchAndMap(session.id);
  }

  /**
   * Start this party's half of the timer (URGENT_BUGS item 8).
   *
   * The mutual-start rule itself is not new — the session has always only gone
   * `in_progress` once both parties start. What was missing is that the other party was
   * never *told*. One person tapped Start and then watched a timer that was not running,
   * with nothing on screen explaining that it was waiting on the person opposite them.
   * The notification below is the whole of item 8.
   */
  async startTimer(userId: string, sessionId: string) {
    const { session, role } = await this.loadParticipant(userId, sessionId);
    if (session.status !== session_status.confirmed) {
      throw new ConflictException('Timers can only start once the session is confirmed');
    }
    const now = new Date();
    const data: Prisma.booking_sessionUncheckedUpdateInput = { updated_at: now };

    if (role === 'student') {
      if (session.student_timer_start) throw new ConflictException('You have already started your timer');
      data.student_timer_start = now;
    } else {
      if (session.tutor_timer_start) throw new ConflictException('You have already started your timer');
      data.tutor_timer_start = now;
    }

    // Item 9: "neither party can begin a new session without ending the previous one."
    // Checked at start rather than at booking, because booking ahead is legitimate — it is
    // running two sessions at once that is not, and a running timer is what makes a
    // duration (and therefore a payment) ambiguous.
    await this.assertNoOtherSessionRunning(userId, session.id);

    // FR-4.4 / FR-3.9: the session only goes in_progress (and shows "occupied") once BOTH start.
    const otherStarted =
      role === 'student' ? session.tutor_timer_start != null : session.student_timer_start != null;
    if (otherStarted) {
      data.status = session_status.in_progress;
      data.timer_agreement = timer_agreement.start_agreed;
    }

    await this.prisma.booking_session.update({ where: { id: session.id }, data });
    const mapped = await this.fetchAndMap(session.id);

    if (!otherStarted) {
      const [starterName, otherPartyId] = counterparties(mapped, role);
      await this.notifications.notify(
        otherPartyId,
        'session_start_awaiting',
        'Ready to start?',
        `${starterName} started the session timer and is waiting for you to confirm. ` +
          'Neither timer runs until you both start.',
        { bookingId: session.id.toString() },
      );
    }
    return mapped;
  }

  /**
   * Stop this party's half of the timer (URGENT_BUGS item 9).
   *
   * Stopping is one-sided in the data but two-sided in effect: from the moment the first
   * party stops, the session's elapsed time is pinned to that instant, so the other
   * party's timer is paused rather than still accruing. Clients render that from
   * `student_timer_end`/`tutor_timer_end` — there is no separate "paused" column, because
   * the first stop timestamp already *is* the pause, and a second source of truth for the
   * same fact would only be something to keep in sync.
   *
   * If the other party never confirms, SessionMaintenanceService ends the session
   * automatically after SESSION_STOP_CONFIRM_MINUTES.
   */
  async stopTimer(userId: string, sessionId: string) {
    const { session, role } = await this.loadParticipant(userId, sessionId);
    if (session.status !== session_status.in_progress) {
      throw new ConflictException('Timers can only stop while the session is in progress');
    }
    const now = new Date();
    const data: Prisma.booking_sessionUncheckedUpdateInput = { updated_at: now };
    if (role === 'student') data.student_timer_end = now;
    else data.tutor_timer_end = now;

    const studentEnd = role === 'student' ? now : session.student_timer_end;
    const tutorEnd = role === 'tutor' ? now : session.tutor_timer_end;
    const firstToStop = studentEnd == null || tutorEnd == null;

    // FR-4.4: a duration only locks when BOTH have stopped.
    if (studentEnd && tutorEnd && session.student_timer_start && session.tutor_timer_start) {
      const studentMin = Math.round(
        (studentEnd.getTime() - session.student_timer_start.getTime()) / 60000,
      );
      const tutorMin = Math.round(
        (tutorEnd.getTime() - session.tutor_timer_start.getTime()) / 60000,
      );
      const locked = Math.min(studentMin, tutorMin);

      if (Math.abs(studentMin - tutorMin) <= this.timerToleranceMinutes()) {
        data.status = session_status.completed;
        data.timer_agreement = timer_agreement.stop_agreed;
        data.completed_at = now;
        data.dispute_resolution_value = locked;
        data.payment_ack_deadline = new Date(now.getTime() + this.paymentAckWindowHours() * HOUR_MS);
      } else {
        // FR-4.5: disagreement — the 24h sweep will auto-resolve to the lower duration.
        data.timer_agreement = timer_agreement.disputed;
      }
    }

    await this.prisma.booking_session.update({ where: { id: session.id }, data });
    const mapped = await this.fetchAndMap(session.id);

    if (firstToStop) {
      const [stopperName, otherPartyId] = counterparties(mapped, role);
      await this.notifications.notify(
        otherPartyId,
        'session_stop_awaiting',
        'Session stopped — confirm to finish',
        `${stopperName} stopped the session timer, so yours is paused too. Confirm to finish ` +
          `and rate the session. If you don't, it ends automatically in ` +
          `${this.stopConfirmMinutes()} minutes.`,
        { bookingId: session.id.toString() },
      );
    }
    return mapped;
  }

  /**
   * Refuses a start while this user has another session whose timer is already running.
   *
   * "Running" means status `in_progress` and this user has not stopped their own half yet.
   * A session where they have stopped and are waiting on the other party is deliberately
   * not a blocker — they have finished their part, and the sweep will close it within the
   * confirmation window. Blocking on it would strand someone behind a counterparty who
   * simply walked off.
   */
  private async assertNoOtherSessionRunning(userId: string, exceptSessionId: bigint): Promise<void> {
    const uid = toBigId(userId);
    const running = await this.prisma.booking_session.findFirst({
      where: {
        id: { not: exceptSessionId },
        status: session_status.in_progress,
        OR: [
          { student_id: uid, student_timer_end: null },
          { tutor_id: uid, tutor_timer_end: null },
        ],
      },
      select: { id: true },
    });
    if (running) {
      throw new ConflictException(
        'You already have a session in progress. Finish that one before starting another.',
      );
    }
  }

  /** Grace period between one party stopping and the sweep ending the session for both. */
  private stopConfirmMinutes(): number {
    return Number(this.config.get<string>('SESSION_STOP_CONFIRM_MINUTES') ?? 30);
  }

  async acknowledgePayment(userId: string, sessionId: string) {
    const { session, role } = await this.loadParticipant(userId, sessionId);
    // FR-4.6: payment can only be acknowledged on a completed (duration-locked) session.
    if (session.status !== session_status.completed) {
      throw new ConflictException('Payment can only be acknowledged on a completed session');
    }
    const data: Prisma.booking_sessionUncheckedUpdateInput = { updated_at: new Date() };
    const studentAck = role === 'student' ? true : session.payment_ack_student;
    const tutorAck = role === 'tutor' ? true : session.payment_ack_tutor;

    if (role === 'student') {
      if (session.payment_ack_student) throw new ConflictException('You have already acknowledged payment');
      data.payment_ack_student = true;
    } else {
      if (session.payment_ack_tutor) throw new ConflictException('You have already acknowledged payment');
      data.payment_ack_tutor = true;
    }
    if (studentAck && tutorAck) {
      // Closing ack: flip to `closed` AND award session_completed_paid eligible XP to both
      // parties in ONE transaction (FR-8.1). This is the only path to `closed`, so the hook
      // fires exactly once per session.
      data.status = session_status.closed;
      await this.prisma.$transaction([
        this.prisma.booking_session.update({ where: { id: session.id }, data }),
        ...this.engagement.sessionCompletedPaidXpOperations({
          studentId: session.student_id,
          tutorId: session.tutor_id,
          sessionId: session.id,
        }),
      ]);
    } else {
      await this.prisma.booking_session.update({ where: { id: session.id }, data });
    }
    return this.fetchAndMap(session.id);
  }

  async setLocation(userId: string, sessionId: string, dto: SetLocationDto) {
    const { session } = await this.loadParticipant(userId, sessionId);
    if (session.status !== session_status.requested && session.status !== session_status.confirmed) {
      throw new ConflictException('The meetup location can only be set before the session starts');
    }
    const data: Prisma.booking_sessionUncheckedUpdateInput = { updated_at: new Date() };
    if (dto.meetupLocationId !== undefined) {
      const locId = toBigId(dto.meetupLocationId, 'meetupLocationId');
      const loc = await this.prisma.meetup_location.findUnique({ where: { id: locId } });
      if (!loc || !loc.is_active) throw new BadRequestException('Meetup location not found');
      data.meetup_location_id = locId;
    }
    if (dto.locationNote !== undefined) data.location_note = dto.locationNote;

    await this.prisma.booking_session.update({ where: { id: session.id }, data });
    return this.fetchAndMap(session.id);
  }

  async getSession(userId: string, sessionId: string) {
    const { session } = await this.loadParticipant(userId, sessionId);
    return this.fetchAndMap(session.id);
  }

  async listSessions(userId: string, dto: ListBookingsDto) {
    const uid = toBigId(userId);
    const where: Prisma.booking_sessionWhereInput = {};
    if (dto.role === 'student') where.student_id = uid;
    else if (dto.role === 'tutor') where.tutor_id = uid;
    else where.OR = [{ student_id: uid }, { tutor_id: uid }];
    if (dto.status) where.status = dto.status as session_status;

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.booking_session.count({ where }),
      this.prisma.booking_session.findMany({
        where,
        orderBy: { created_at: 'desc' },
        skip: (dto.page - 1) * dto.pageSize,
        take: dto.pageSize,
        include: sessionInclude,
      }),
    ]);
    return {
      items: rows.map((r) => this.mapSession(r)),
      page: dto.page,
      pageSize: dto.pageSize,
      total,
    };
  }

  // --- helpers ---

  private async loadParticipant(userId: string, sessionId: string) {
    const uid = toBigId(userId);
    const sid = toBigId(sessionId, 'sessionId');
    const session = await this.prisma.booking_session.findUnique({ where: { id: sid } });
    if (!session) {
      throw new NotFoundException('Session not found');
    }
    const isStudent = session.student_id === uid;
    const isTutor = session.tutor_id === uid;
    if (!isStudent && !isTutor) {
      throw new ForbiddenException('You are not a participant in this session');
    }
    return { session, role: (isTutor ? 'tutor' : 'student') as 'tutor' | 'student' };
  }

  private setStatus(id: bigint, status: session_status) {
    return this.prisma.booking_session.update({
      where: { id },
      data: { status, updated_at: new Date() },
    });
  }

  private async fetchAndMap(id: bigint) {
    const s = await this.prisma.booking_session.findUnique({
      where: { id },
      include: sessionInclude,
    });
    return this.mapSession(s as SessionWithRelations);
  }

  private mapSession(s: SessionWithRelations) {
    const student = s.app_user_booking_session_student_idToapp_user;
    const tutor = s.app_user_booking_session_tutor_idToapp_user;
    return {
      id: s.id.toString(),
      student: { id: student.id.toString(), name: student.name },
      tutor: { id: tutor.id.toString(), name: tutor.name },
      course: { id: s.course.id.toString(), code: s.course.code, title: s.course.title },
      meetupLocation: s.meetup_location
        ? { id: s.meetup_location.id.toString(), name: s.meetup_location.name }
        : null,
      locationNote: s.location_note,
      agreedRate: s.agreed_rate == null ? null : Number(s.agreed_rate),
      agreedPeriod: s.agreed_period,
      status: s.status,
      requestExpiresAt: s.request_expires_at?.toISOString() ?? null,
      studentTimerStart: s.student_timer_start?.toISOString() ?? null,
      studentTimerEnd: s.student_timer_end?.toISOString() ?? null,
      tutorTimerStart: s.tutor_timer_start?.toISOString() ?? null,
      tutorTimerEnd: s.tutor_timer_end?.toISOString() ?? null,
      timerAgreement: s.timer_agreement,
      // Non-null means the sweep ended this session because one party stopped and the
      // other never confirmed. The client needs it to word the outcome honestly rather
      // than implying both people agreed to finish.
      autoEndedAt: s.auto_ended_at?.toISOString() ?? null,
      paymentAckStudent: s.payment_ack_student,
      paymentAckTutor: s.payment_ack_tutor,
      lockedMinutes: s.dispute_resolution_value,
      confirmedAt: s.confirmed_at?.toISOString() ?? null,
      completedAt: s.completed_at?.toISOString() ?? null,
      paymentAckDeadline: s.payment_ack_deadline?.toISOString() ?? null,
      staffFlagReason: s.staff_flag_reason,
      createdAt: s.created_at.toISOString(),
      updatedAt: s.updated_at.toISOString(),
    };
  }

  private requestTimeoutHours(): number {
    return Number(this.config.get<string>('BOOKING_REQUEST_TIMEOUT_HOURS') ?? 12);
  }

  private timerToleranceMinutes(): number {
    return Number(this.config.get<string>('TIMER_TOLERANCE_MINUTES') ?? 1);
  }

  private paymentAckWindowHours(): number {
    return Number(this.config.get<string>('PAYMENT_ACK_WINDOW_HOURS') ?? 48);
  }
}
