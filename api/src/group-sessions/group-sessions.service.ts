import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';
import { SearchGroupSessionsDto } from './dto/search-group-sessions.dto';
import { Prisma, group_session_mode, verification_status } from '../generated/prisma/client';
import { CreateGroupSessionDto } from './dto/create-group-session.dto';
import { ListMyGroupSessionsDto } from './dto/list-my-group-sessions.dto';
import { SendGroupMessageDto } from './dto/send-group-message.dto';
import { ListGroupMessagesDto } from './dto/list-group-messages.dto';
import { CreateReviewDto } from '../reviews/dto/create-review.dto';
import { EntitlementsService } from '../subscriptions/entitlements/entitlements.service';
import { MessageAttachmentsService, StoredAttachment } from '../storage/message-attachments.service';
import type { NamedStoredObject } from '../storage/message-attachments.service';
import { NotificationsService } from '../notifications/notifications.service';

/** One row from the browse SQL. Types are pinned by explicit ::casts in the query. */
interface GroupSessionRow {
  id: string;
  title: string;
  mode: string;
  meetup_location_id: string | null;
  meetup_location_name: string | null;
  scheduled_start_at: Date;
  duration_minutes: number;
  price_per_student: number;
  max_seats: number;
  tutor_id: string;
  tutor_name: string;
  course_id: string;
  course_code: string;
  course_title: string;
  avg_rating: number;
  review_count: number;
  seats_taken: number;
  total_count: number;
}

/**
 * Computed, never stored — shared between GroupSessionsService and the read-only admin
 * listing so there is exactly one definition of "upcoming vs in_progress vs completed vs
 * full", not two that could drift.
 */
export function computeGroupSessionStatus(
  scheduledStartAt: Date,
  durationMinutes: number,
  seatsTaken: number,
  maxSeats: number,
): string {
  const now = new Date();
  const end = new Date(scheduledStartAt.getTime() + durationMinutes * 60_000);
  if (now >= end) return 'completed';
  if (now >= scheduledStartAt) return 'in_progress';
  return seatsTaken >= maxSeats ? 'full' : 'upcoming';
}

@Injectable()
export class GroupSessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly attachments: MessageAttachmentsService,
    private readonly entitlements: EntitlementsService,
    private readonly notifications: NotificationsService,
  ) {}

  /** A participant's own group sessions (any computed status), for the Sessions tab / tutor
   *  home screen. Reuses the same SearchGroupSessionsDto-shaped raw-SQL row mapping.
   *  Deliberately does not filter on tutor eligibility/subscription state the way `search()`
   *  does — a participant should still see their own past/upcoming sessions even if the
   *  tutor's subscription later lapses; only the public browse listing applies that
   *  eligibility gate. */
  async listMine(userId: string, dto: ListMyGroupSessionsDto) {
    const uid = toBigId(userId);
    const offset = (dto.page - 1) * dto.pageSize;
    const roleCondition =
      dto.role === 'tutor'
        ? Prisma.sql`gs.tutor_id = ${uid}`
        : Prisma.sql`EXISTS (SELECT 1 FROM group_session_participant gsp2 WHERE gsp2.group_session_id = gs.id AND gsp2.student_id = ${uid})`;

    const rows = await this.prisma.$queryRaw<GroupSessionRow[]>(Prisma.sql`
      SELECT
        gs.id::text                                       AS id,
        gs.title                                          AS title,
        gs.mode::text                                     AS mode,
        gs.meetup_location_id::text                       AS meetup_location_id,
        pml.name                                          AS meetup_location_name,
        gs.scheduled_start_at                             AS scheduled_start_at,
        gs.duration_minutes                               AS duration_minutes,
        gs.price_per_student::float                       AS price_per_student,
        gs.max_seats                                      AS max_seats,
        u.id::text                                        AS tutor_id,
        u.name                                            AS tutor_name,
        c.id::text                                        AS course_id,
        c.code                                             AS course_code,
        c.title                                           AS course_title,
        COALESCE(rv.avg_rating, 0)::float                 AS avg_rating,
        COALESCE(rv.review_count, 0)::int                 AS review_count,
        COALESCE(gsp.seats_taken, 0)::int                 AS seats_taken,
        COUNT(*) OVER()::int                              AS total_count
      FROM group_session gs
      JOIN app_user u ON u.id = gs.tutor_id
      JOIN course c ON c.id = gs.course_id
      LEFT JOIN meetup_location pml ON pml.id = gs.meetup_location_id
      LEFT JOIN (
        SELECT target_id, AVG(rating)::float AS avg_rating, COUNT(*)::int AS review_count
        FROM review GROUP BY target_id
      ) rv ON rv.target_id = u.id
      LEFT JOIN (
        SELECT group_session_id, COUNT(*)::int AS seats_taken
        FROM group_session_participant GROUP BY group_session_id
      ) gsp ON gsp.group_session_id = gs.id
      WHERE ${roleCondition}
      ORDER BY gs.scheduled_start_at DESC
      LIMIT ${dto.pageSize} OFFSET ${offset}
    `);

    return {
      items: rows.map((r) => this.mapRow(r)),
      page: dto.page,
      pageSize: dto.pageSize,
      total: rows.length > 0 ? rows[0].total_count : 0,
    };
  }

  /**
   * Browse upcoming group sessions (V1). Eligibility mirrors one-on-one tutor search: an
   * approved, non-banned tutor with an active/trial/grace subscription. Only `upcoming`
   * sessions (including `full` ones) are browsable — matches "browse upcoming group
   * sessions" literally; in_progress/completed sessions don't appear here.
   */
  async search(dto: SearchGroupSessionsDto) {
    const conditions: Prisma.Sql[] = [
      Prisma.sql`gs.scheduled_start_at > now()`,
      Prisma.sql`u.is_banned = false`,
      Prisma.sql`u.deleted_at IS NULL`,
      Prisma.sql`tp.verification_state = 'approved'`,
      Prisma.sql`tp.subscription_state IN ('trial','active','grace')`,
    ];
    if (dto.courseId) {
      conditions.push(Prisma.sql`gs.course_id = ${toBigId(dto.courseId, 'courseId')}`);
    }
    if (dto.universityId) {
      conditions.push(Prisma.sql`tp.university_id = ${toBigId(dto.universityId, 'universityId')}`);
    }
    const where = Prisma.join(conditions, ' AND ');
    const offset = (dto.page - 1) * dto.pageSize;

    const rows = await this.prisma.$queryRaw<GroupSessionRow[]>(Prisma.sql`
      SELECT
        gs.id::text                                       AS id,
        gs.title                                          AS title,
        gs.mode::text                                     AS mode,
        gs.meetup_location_id::text                       AS meetup_location_id,
        pml.name                                          AS meetup_location_name,
        gs.scheduled_start_at                             AS scheduled_start_at,
        gs.duration_minutes                               AS duration_minutes,
        gs.price_per_student::float                       AS price_per_student,
        gs.max_seats                                      AS max_seats,
        u.id::text                                        AS tutor_id,
        u.name                                            AS tutor_name,
        c.id::text                                        AS course_id,
        c.code                                             AS course_code,
        c.title                                           AS course_title,
        COALESCE(rv.avg_rating, 0)::float                 AS avg_rating,
        COALESCE(rv.review_count, 0)::int                 AS review_count,
        COALESCE(gsp.seats_taken, 0)::int                 AS seats_taken,
        COUNT(*) OVER()::int                              AS total_count
      FROM group_session gs
      JOIN app_user u ON u.id = gs.tutor_id
      JOIN tutor_profile tp ON tp.user_id = gs.tutor_id
      JOIN course c ON c.id = gs.course_id
      LEFT JOIN meetup_location pml ON pml.id = gs.meetup_location_id
      LEFT JOIN (
        SELECT target_id, AVG(rating)::float AS avg_rating, COUNT(*)::int AS review_count
        FROM review GROUP BY target_id
      ) rv ON rv.target_id = u.id
      LEFT JOIN (
        SELECT group_session_id, COUNT(*)::int AS seats_taken
        FROM group_session_participant GROUP BY group_session_id
      ) gsp ON gsp.group_session_id = gs.id
      WHERE ${where}
      ORDER BY gs.scheduled_start_at ASC
      LIMIT ${dto.pageSize} OFFSET ${offset}
    `);

    return {
      items: rows.map((r) => this.mapRow(r)),
      page: dto.page,
      pageSize: dto.pageSize,
      total: rows.length > 0 ? rows[0].total_count : 0,
    };
  }

  /** Create a group session (V1). Only an approved tutor who teaches the given course. */
  async createGroupSession(userId: string, dto: CreateGroupSessionDto) {
    const tutorId = toBigId(userId);
    const tp = await this.prisma.tutor_profile.findUnique({
      where: { user_id: tutorId },
      select: { verification_state: true },
    });
    if (!tp || tp.verification_state !== verification_status.approved) {
      throw new ForbiddenException('Only an approved tutor can create a group session');
    }

    const courseId = toBigId(dto.courseId, 'courseId');
    const teaches = await this.prisma.tutor_specialization.findUnique({
      where: { tutor_id_course_id: { tutor_id: tutorId, course_id: courseId } },
    });
    if (!teaches) {
      throw new BadRequestException('You do not teach this course');
    }

    let meetupLocationId: bigint | null = null;
    if (dto.mode === 'in_person') {
      if (!dto.meetupLocationId) {
        throw new BadRequestException('meetupLocationId is required for an in-person session');
      }
      meetupLocationId = toBigId(dto.meetupLocationId, 'meetupLocationId');
      const loc = await this.prisma.meetup_location.findUnique({ where: { id: meetupLocationId } });
      if (!loc || !loc.is_active) {
        throw new BadRequestException('Meetup location not found');
      }
    } else if (dto.meetupLocationId) {
      throw new BadRequestException('meetupLocationId must not be set for an online session');
    }

    // A session in the past is immediately 'in_progress' or 'completed' by
    // computeGroupSessionStatus, so it can never be joined and only clutters search. Reject
    // it at creation rather than letting one exist in a state nothing can act on.
    //
    // The tolerance is for clock skew between a phone and the server, not for scheduling in
    // the past: a tutor creating a session starting "now" must not be refused because their
    // handset runs a few minutes fast.
    const startAt = new Date(dto.scheduledStartAt);
    if (Number.isNaN(startAt.getTime())) {
      throw new BadRequestException('scheduledStartAt is not a valid date');
    }
    const CLOCK_SKEW_MS = 5 * 60_000;
    if (startAt.getTime() < Date.now() - CLOCK_SKEW_MS) {
      throw new BadRequestException('Pick a start time in the future.');
    }

    const created = await this.prisma.group_session.create({
      data: {
        tutor_id: tutorId,
        course_id: courseId,
        title: dto.title,
        description: dto.description ?? null,
        mode: dto.mode as group_session_mode,
        meetup_location_id: meetupLocationId,
        scheduled_start_at: startAt,
        duration_minutes: dto.durationMinutes,
        price_per_student: dto.pricePerStudent,
        max_seats: dto.maxSeats,
      },
    });
    return this.getGroupSessionDetail(created.id.toString(), userId);
  }

  /**
   * Delete a group session the caller created.
   *
   * Only while nobody has joined. Every relation cascades — participants, the discussion
   * thread and any reviews all disappear with the row — so deleting a session students had
   * joined would erase their side of it without telling them, and take a tutor's reviews
   * with it. A tutor who needs to call off a session people are counting on should message
   * them; there is no cancel-and-notify flow yet, and pretending otherwise by deleting
   * quietly is worse than refusing.
   *
   * Not gated on whether the session has already run: an empty session that never happened
   * is exactly the kind of clutter a tutor should be able to clear.
   */
  async deleteGroupSession(userId: string, groupSessionId: string) {
    const uid = toBigId(userId);
    const gid = toBigId(groupSessionId, 'groupSessionId');

    const gs = await this.prisma.group_session.findUnique({
      where: { id: gid },
      select: { id: true, tutor_id: true },
    });
    if (!gs) throw new NotFoundException('Group session not found');
    if (gs.tutor_id !== uid) {
      // Not found rather than forbidden: whether a session exists is not something a
      // non-owner needs confirmed.
      throw new NotFoundException('Group session not found');
    }

    const joined = await this.prisma.group_session_participant.count({
      where: { group_session_id: gid },
    });
    if (joined > 0) {
      throw new BadRequestException(
        'Students have already joined this session, so it cannot be deleted. Message them in the discussion to let them know if it is not going ahead.',
      );
    }

    await this.prisma.group_session.delete({ where: { id: gid } });
    return { deleted: true };
  }

  /**
   * Join a group session (V1). Atomic: locks the group_session row, counts current
   * participants, and only inserts if still under max_seats — this is what prevents two
   * students racing for the last seat from both succeeding (a plain count-then-insert
   * outside a lock is a classic TOCTOU race).
   */
  async joinGroupSession(userId: string, groupSessionId: string) {
    const uid = toBigId(userId);
    const gsId = toBigId(groupSessionId, 'groupSessionId');

    // The tutor running the session cannot also be a student in it: they would take a seat
    // from a real student, appear in their own participant list, and end up able to review
    // themselves.
    const owner = await this.prisma.group_session.findUnique({
      where: { id: gsId },
      select: { tutor_id: true },
    });
    if (!owner) {
      throw new NotFoundException('Group session not found');
    }
    if (owner.tutor_id === uid) {
      throw new BadRequestException('You are running this session — you cannot join it as a student.');
    }

    const existing = await this.prisma.group_session_participant.findUnique({
      where: { group_session_id_student_id: { group_session_id: gsId, student_id: uid } },
    });
    if (existing) {
      throw new ConflictException('You have already joined this session');
    }

    await this.prisma.$transaction(async (txClient) => {
      const tx = txClient as unknown as PrismaService;
      const locked = await tx.$queryRaw<
        { id: bigint; max_seats: number; scheduled_start_at: Date; duration_minutes: number }[]
      >(
        Prisma.sql`SELECT id, max_seats, scheduled_start_at, duration_minutes FROM group_session WHERE id = ${gsId} FOR UPDATE`,
      );
      if (locked.length === 0) {
        throw new NotFoundException('Group session not found');
      }
      const seatCount = await tx.group_session_participant.count({
        where: { group_session_id: gsId },
      });
      const status = computeGroupSessionStatus(
        locked[0].scheduled_start_at,
        locked[0].duration_minutes,
        seatCount,
        locked[0].max_seats,
      );
      if (status !== 'upcoming') {
        throw new ConflictException('This session is no longer open for joining');
      }
      try {
        await tx.group_session_participant.create({
          data: { group_session_id: gsId, student_id: uid },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw new ConflictException('You have already joined this session');
        }
        throw err;
      }
    });

    const gs = await this.prisma.group_session.findUnique({
      where: { id: gsId },
      select: { tutor_id: true, title: true },
    });
    await this.notifications.notify(
      gs!.tutor_id.toString(),
      'group_session_joined',
      'New participant',
      `A student joined "${gs!.title}".`,
      { groupSessionId },
    );

    return this.getGroupSessionDetail(groupSessionId, userId);
  }

  /** Post a message to a group session's thread. Tutor or an enrolled participant only.
   *  Body may be empty only if an attachment is attached (echoing an upload() result). */
  async sendGroupMessage(userId: string, groupSessionId: string, dto: SendGroupMessageDto) {
    const uid = toBigId(userId);
    const gsId = toBigId(groupSessionId, 'groupSessionId');
    await this.assertGroupMessageParticipant(uid, gsId);

    const body = dto.body?.trim() ?? '';
    if (!body && !dto.attachmentKey) {
      throw new BadRequestException('Message must have text or an attachment');
    }

    const message = await this.prisma.group_message.create({
      data: {
        group_session_id: gsId,
        sender_id: uid,
        body,
        attachment_key: dto.attachmentKey ?? null,
        attachment_name: dto.attachmentName ?? null,
        attachment_mime: dto.attachmentMime ?? null,
        attachment_size: dto.attachmentSize ? Number(dto.attachmentSize) : null,
      },
      include: { app_user: { select: { id: true, name: true } } },
    });

    const gs = await this.prisma.group_session.findUnique({
      where: { id: gsId },
      select: {
        tutor_id: true,
        title: true,
        group_session_participant: { select: { student_id: true } },
      },
    });
    const recipients = new Set<string>();
    if (gs!.tutor_id !== uid) recipients.add(gs!.tutor_id.toString());
    for (const p of gs!.group_session_participant) {
      if (p.student_id !== uid) recipients.add(p.student_id.toString());
    }
    await this.notifications.notifyMany(
      [...recipients],
      'group_message_received',
      `New message in ${gs!.title}`,
      body || 'Sent an attachment',
      { groupSessionId },
    );

    return this.mapGroupMessage(message);
  }

  /** Validate + store a file for this thread; tutor or an enrolled participant only. */
  async uploadGroupAttachment(
    userId: string,
    groupSessionId: string,
    file?: Express.Multer.File,
  ): Promise<StoredAttachment> {
    const uid = toBigId(userId);
    const gsId = toBigId(groupSessionId, 'groupSessionId');
    await this.assertGroupMessageParticipant(uid, gsId);
    return this.attachments.store(groupSessionId, file, {
      entitlements: await this.entitlements.resolve(userId),
      senderId: uid,
      thread: { kind: 'group', id: gsId },
    });
  }

  /** Stream one group message's attachment bytes. Tutor or an enrolled participant only. */
  async getGroupAttachment(
    userId: string,
    groupSessionId: string,
    messageId: string,
  ): Promise<NamedStoredObject> {
    const uid = toBigId(userId);
    const gsId = toBigId(groupSessionId, 'groupSessionId');
    await this.assertGroupMessageParticipant(uid, gsId);

    const message = await this.prisma.group_message.findUnique({
      where: { id: toBigId(messageId, 'messageId') },
      select: { group_session_id: true, attachment_key: true, attachment_name: true },
    });
    if (!message || message.group_session_id !== gsId || !message.attachment_key) {
      throw new NotFoundException('Attachment not found');
    }
    return this.attachments.getNamedObject(message.attachment_key, message.attachment_name);
  }

  /** List a group session's thread, chronological (ascending). Tutor or an enrolled
   *  participant only. */
  async listGroupMessages(userId: string, groupSessionId: string, dto: ListGroupMessagesDto) {
    const uid = toBigId(userId);
    const gsId = toBigId(groupSessionId, 'groupSessionId');
    await this.assertGroupMessageParticipant(uid, gsId);

    let rows: {
      id: bigint;
      group_session_id: bigint;
      sender_id: bigint;
      body: string;
      attachment_key: string | null;
      attachment_name: string | null;
      attachment_mime: string | null;
      attachment_size: number | null;
      created_at: Date;
      app_user: { id: bigint; name: string };
    }[];
    if (dto.after) {
      rows = await this.prisma.group_message.findMany({
        where: { group_session_id: gsId, id: { gt: toBigId(dto.after, 'after') } },
        orderBy: { id: 'asc' },
        take: dto.limit,
        include: { app_user: { select: { id: true, name: true } } },
      });
    } else {
      rows = await this.prisma.group_message.findMany({
        where: {
          group_session_id: gsId,
          ...(dto.before ? { id: { lt: toBigId(dto.before, 'before') } } : {}),
        },
        orderBy: { id: 'desc' },
        take: dto.limit,
        include: { app_user: { select: { id: true, name: true } } },
      });
      rows.reverse();
    }
    return { items: rows.map((m) => this.mapGroupMessage(m)) };
  }

  private async assertGroupMessageParticipant(userId: bigint, groupSessionId: bigint) {
    const gs = await this.prisma.group_session.findUnique({
      where: { id: groupSessionId },
      select: { tutor_id: true },
    });
    if (!gs) {
      throw new NotFoundException('Group session not found');
    }
    if (gs.tutor_id === userId) return;
    const participant = await this.prisma.group_session_participant.findUnique({
      where: { group_session_id_student_id: { group_session_id: groupSessionId, student_id: userId } },
    });
    if (!participant) {
      throw new ForbiddenException('You are not a participant in this group session');
    }
  }

  private mapGroupMessage(m: {
    id: bigint;
    group_session_id: bigint;
    sender_id: bigint;
    body: string;
    attachment_key: string | null;
    attachment_name: string | null;
    attachment_mime: string | null;
    attachment_size: number | null;
    created_at: Date;
    app_user: { id: bigint; name: string };
  }) {
    return {
      id: m.id.toString(),
      groupSessionId: m.group_session_id.toString(),
      senderId: m.sender_id.toString(),
      senderName: m.app_user.name,
      body: m.body,
      attachment: m.attachment_key
        ? { name: m.attachment_name!, mime: m.attachment_mime!, size: m.attachment_size! }
        : null,
      createdAt: m.created_at.toISOString(),
    };
  }

  /**
   * Leave a review for a completed group session. Gated: only a participant, only once the
   * computed status is `completed`, at most one review per author per group session. No XP
   * hook for V1 (EngagementService.reviewXpOperations() requires a real booking_session id;
   * extending it to group sessions is out of scope here — see the plan's Global
   * Constraints).
   */
  async createGroupReview(userId: string, groupSessionId: string, dto: CreateReviewDto) {
    const uid = toBigId(userId);
    const gsId = toBigId(groupSessionId, 'groupSessionId');

    const gs = await this.prisma.group_session.findUnique({
      where: { id: gsId },
      select: { tutor_id: true, scheduled_start_at: true, duration_minutes: true },
    });
    if (!gs) {
      throw new NotFoundException('Group session not found');
    }
    const participant = await this.prisma.group_session_participant.findUnique({
      where: { group_session_id_student_id: { group_session_id: gsId, student_id: uid } },
    });
    if (!participant) {
      throw new ForbiddenException('You are not a participant in this group session');
    }
    const seatsTaken = await this.prisma.group_session_participant.count({
      where: { group_session_id: gsId },
    });
    const status = this.computeStatus(gs.scheduled_start_at, gs.duration_minutes, seatsTaken, 1);
    if (status !== 'completed') {
      throw new ConflictException('You can only review a completed session');
    }

    const existing = await this.prisma.review.findFirst({
      where: { group_session_id: gsId, author_id: uid },
    });
    if (existing) {
      throw new ConflictException('You have already reviewed this session');
    }

    const review = await this.prisma.review.create({
      data: {
        group_session_id: gsId,
        author_id: uid,
        target_id: gs.tutor_id,
        rating: dto.rating,
        comment: dto.comment ?? null,
      },
      include: {
        app_user_review_author_idToapp_user: { select: { id: true, name: true } },
        app_user_review_target_idToapp_user: { select: { id: true, name: true } },
      },
    });
    return {
      id: review.id.toString(),
      groupSessionId: review.group_session_id!.toString(),
      author: {
        id: review.app_user_review_author_idToapp_user.id.toString(),
        name: review.app_user_review_author_idToapp_user.name,
      },
      target: {
        id: review.app_user_review_target_idToapp_user.id.toString(),
        name: review.app_user_review_target_idToapp_user.name,
      },
      rating: review.rating,
      comment: review.comment,
      createdAt: review.created_at.toISOString(),
    };
  }

  /** Detail view (any authenticated user). Roster is only exposed to a participant or the
   *  session's own tutor. */
  async getGroupSessionDetail(id: string, userId: string) {
    const gsId = toBigId(id);
    const uid = toBigId(userId);
    const gs = await this.prisma.group_session.findUnique({
      where: { id: gsId },
      include: {
        app_user: { select: { id: true, name: true } },
        course: true,
        meetup_location: true,
        group_session_participant: {
          include: { app_user: { select: { id: true, name: true } } },
          orderBy: { joined_at: 'asc' },
        },
      },
    });
    if (!gs) {
      throw new NotFoundException('Group session not found');
    }
    const agg = await this.prisma.review.aggregate({
      where: { target_id: gs.tutor_id },
      _avg: { rating: true },
      _count: { _all: true },
    });
    const seatsTaken = gs.group_session_participant.length;
    const isParticipant = gs.group_session_participant.some((p) => p.student_id === uid);
    const isTutor = gs.tutor_id === uid;

    return {
      id: gs.id.toString(),
      tutor: {
        id: gs.app_user.id.toString(),
        name: gs.app_user.name,
        averageRating: agg._avg.rating == null ? 0 : Math.round(Number(agg._avg.rating) * 100) / 100,
        reviewCount: agg._count._all,
      },
      course: { id: gs.course.id.toString(), code: gs.course.code, title: gs.course.title },
      title: gs.title,
      description: gs.description,
      mode: gs.mode,
      meetupLocation: gs.meetup_location
        ? { id: gs.meetup_location.id.toString(), name: gs.meetup_location.name }
        : null,
      scheduledStartAt: gs.scheduled_start_at.toISOString(),
      durationMinutes: gs.duration_minutes,
      pricePerStudent: Number(gs.price_per_student),
      maxSeats: gs.max_seats,
      seatsTaken,
      status: this.computeStatus(gs.scheduled_start_at, gs.duration_minutes, seatsTaken, gs.max_seats),
      isParticipant,
      isTutor,
      participants:
        isParticipant || isTutor
          ? gs.group_session_participant.map((p) => ({
              id: p.app_user.id.toString(),
              name: p.app_user.name,
              joinedAt: p.joined_at.toISOString(),
            }))
          : null,
    };
  }

  /**
   * Computed, never stored — a background job flipping a status column would drift out of
   * sync with wall-clock time. `full` is a qualifier of `upcoming` only: a full session that
   * has already started reports `in_progress`, never `full`.
   */
  private computeStatus(
    scheduledStartAt: Date,
    durationMinutes: number,
    seatsTaken: number,
    maxSeats: number,
  ): string {
    return computeGroupSessionStatus(scheduledStartAt, durationMinutes, seatsTaken, maxSeats);
  }

  private mapRow(r: GroupSessionRow) {
    return {
      id: r.id,
      tutor: {
        id: r.tutor_id,
        name: r.tutor_name,
        averageRating: Math.round(r.avg_rating * 100) / 100,
        reviewCount: r.review_count,
      },
      course: { id: r.course_id, code: r.course_code, title: r.course_title },
      title: r.title,
      mode: r.mode,
      meetupLocation: r.meetup_location_id
        ? { id: r.meetup_location_id, name: r.meetup_location_name }
        : null,
      scheduledStartAt: r.scheduled_start_at.toISOString(),
      durationMinutes: r.duration_minutes,
      pricePerStudent: r.price_per_student,
      maxSeats: r.max_seats,
      seatsTaken: r.seats_taken,
      status: this.computeStatus(r.scheduled_start_at, r.duration_minutes, r.seats_taken, r.max_seats),
    };
  }
}
