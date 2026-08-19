import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';
import { Prisma, verification_status } from '../generated/prisma/client';
import { CreateTutoringRequestDto } from './dto/create-tutoring-request.dto';
import { ListMyTutoringRequestsDto } from './dto/list-my-tutoring-requests.dto';
import { SearchTutoringRequestsDto } from './dto/search-tutoring-requests.dto';
import { SendRequestMessageDto } from './dto/send-request-message.dto';
import { EntitlementsService } from '../subscriptions/entitlements/entitlements.service';
import { MessageAttachmentsService, StoredAttachment } from '../storage/message-attachments.service';
import type { NamedStoredObject } from '../storage/message-attachments.service';
import { NotificationsService } from '../notifications/notifications.service';

const requestInclude = {
  course: true,
  tutoring_request_attachment: { orderBy: { id: 'asc' as const } },
  request_interest: {
    include: { app_user: { select: { id: true, name: true } } },
    orderBy: { created_at: 'asc' as const },
  },
} as const;

/** How many files one brief may carry. Not a tier lever — a cap that keeps a request
 *  readable and its storage bounded. Tiers decide *whether* you can attach, not how many. */
const MAX_REQUEST_ATTACHMENTS = 5;

@Injectable()
export class TutoringRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly attachments: MessageAttachmentsService,
    private readonly entitlements: EntitlementsService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Create a budget request. Any authenticated student; no course-teaching restriction
   *  (unlike tutor-side group-session creation) — a student may need help in any course. */
  async createRequest(studentId: string, dto: CreateTutoringRequestDto) {
    const uid = toBigId(studentId);
    const courseId = toBigId(dto.courseId, 'courseId');
    const created = await this.prisma.tutoring_request.create({
      data: {
        student_id: uid,
        course_id: courseId,
        description: dto.description,
        budget_zmw: dto.budgetZmw,
        deadline: dto.deadline ? new Date(dto.deadline) : null,
        year_of_study: dto.yearOfStudy ?? null,
      },
      include: requestInclude,
    });
    return this.mapRequest(created);
  }

  /** The student's own requests (open and closed), each with its interested-tutor list. */
  async listMine(studentId: string, dto: ListMyTutoringRequestsDto) {
    const uid = toBigId(studentId);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.tutoring_request.count({ where: { student_id: uid } }),
      this.prisma.tutoring_request.findMany({
        where: { student_id: uid },
        include: requestInclude,
        orderBy: { created_at: 'desc' },
        skip: (dto.page - 1) * dto.pageSize,
        take: dto.pageSize,
      }),
    ]);
    return {
      items: await Promise.all(rows.map((r) => this.mapRequestWithAvgRating(r))),
      page: dto.page,
      pageSize: dto.pageSize,
      total,
    };
  }

  /** Close a request (owner-only, idempotent — closing an already-closed request just
   *  re-confirms closed_at rather than erroring, matching the "no error on repeat benign
   *  action" pattern used elsewhere in this codebase). */
  async closeRequest(studentId: string, requestId: string) {
    const uid = toBigId(studentId);
    const rid = toBigId(requestId, 'requestId');
    const existing = await this.prisma.tutoring_request.findUnique({ where: { id: rid } });
    if (!existing) {
      throw new NotFoundException('Request not found');
    }
    if (existing.student_id !== uid) {
      throw new ForbiddenException('Not your request');
    }
    const updated = await this.prisma.tutoring_request.update({
      where: { id: rid },
      data: { closed_at: existing.closed_at ?? new Date() },
      include: requestInclude,
    });
    return this.mapRequestWithAvgRating(updated);
  }

  /** Fetches average rating/review count for the interested tutors on one request — a
   *  small N+1-shaped helper kept simple since a request realistically has few interested
   *  tutors; consistent with how group-session detail computes a single tutor's aggregate. */
  private async mapRequestWithAvgRating(
    r: Parameters<typeof this.mapRequest>[0],
  ): Promise<ReturnType<typeof this.mapRequest>> {
    const base = this.mapRequest(r);
    const tutorIds = base.interestedTutors.map((it) => BigInt(it.tutor.id));
    if (tutorIds.length === 0) return base;
    const aggs = await this.prisma.review.groupBy({
      by: ['target_id'],
      where: { target_id: { in: tutorIds } },
      _avg: { rating: true },
      _count: { _all: true },
    });
    const byTutor = new Map<string, (typeof aggs)[number]>(aggs.map((a) => [a.target_id.toString(), a]));
    return {
      ...base,
      interestedTutors: base.interestedTutors.map((it) => {
        const agg = byTutor.get(it.tutor.id);
        return {
          ...it,
          tutor: {
            ...it.tutor,
            averageRating: agg?._avg.rating == null ? 0 : Math.round(Number(agg._avg.rating) * 100) / 100,
            reviewCount: agg?._count._all ?? 0,
          },
        };
      }),
    };
  }

  /** Open requests matching this tutor's own taught courses, at this tutor's own
   *  university — same course-teaching + same-university + approved/subscribed eligibility
   *  pattern as group-session creation. Each row is flagged with whether this tutor has
   *  already expressed interest, so the tutor can jump back into an existing thread rather
   *  than the request disappearing from their feed. */
  async matching(tutorId: string, dto: SearchTutoringRequestsDto) {
    const tid = toBigId(tutorId);
    const tp = await this.prisma.tutor_profile.findUnique({
      where: { user_id: tid },
      select: { verification_state: true, subscription_state: true, university_id: true },
    });
    if (
      !tp ||
      tp.verification_state !== verification_status.approved ||
      !['trial', 'active', 'grace'].includes(tp.subscription_state) ||
      tp.university_id == null
    ) {
      return { items: [], page: dto.page, pageSize: dto.pageSize, total: 0 };
    }

    const rows = await this.prisma.$queryRaw<
      { id: bigint; total_count: number; already_interested: boolean }[]
    >(Prisma.sql`
      SELECT tr.id, COUNT(*) OVER()::int AS total_count,
        EXISTS (
          SELECT 1 FROM request_interest ri2 WHERE ri2.request_id = tr.id AND ri2.tutor_id = ${tid}
        ) AS already_interested
      FROM tutoring_request tr
      JOIN student_profile sp ON sp.user_id = tr.student_id
      JOIN tutor_specialization ts ON ts.course_id = tr.course_id AND ts.tutor_id = ${tid}
      WHERE tr.closed_at IS NULL
        AND sp.university_id = ${tp.university_id}
      ORDER BY tr.created_at DESC
      LIMIT ${dto.pageSize} OFFSET ${(dto.page - 1) * dto.pageSize}
    `);

    if (rows.length === 0) {
      return { items: [], page: dto.page, pageSize: dto.pageSize, total: 0 };
    }
    const full = await this.prisma.tutoring_request.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      include: requestInclude,
    });
    const byId = new Map<bigint, (typeof full)[number]>(full.map((r) => [r.id, r]));
    const alreadyInterestedById = new Map(rows.map((r) => [r.id.toString(), r.already_interested]));

    return {
      items: rows.map((r) => {
        const match = byId.get(r.id)!;
        // Deliberately drop `interestedTutors` here: `mapRequest` is shared with the
        // student-facing mine/detail views, where showing who's interested is the point,
        // but a tutor browsing matching requests has no business seeing which OTHER tutors
        // have expressed interest (their names, ids, and interestId thread keys) on the
        // same request — that would leak every competing tutor's identity to every other
        // tutor. Only alreadyInterested (this tutor's own state) is exposed here.
        const { interestedTutors: _interestedTutors, ...mapped } = this.mapRequest(match);
        return { ...mapped, alreadyInterested: alreadyInterestedById.get(mapped.id) ?? false };
      }),
      page: dto.page,
      pageSize: dto.pageSize,
      total: rows[0].total_count,
    };
  }

  /** This tutor's own request-interest threads, any request state (open or closed) —
   *  unlike matching(), which only surfaces open requests and never exposes interestId
   *  even for the tutor's own interest (to avoid leaking other tutors' identities on the
   *  same request). This endpoint is scoped to the caller's own interests only, so that
   *  privacy boundary doesn't apply here — it's the fix for a tutor otherwise having no
   *  way to reopen a conversation once the request they were discussing closes. */
  async myInterests(tutorId: string, dto: ListMyTutoringRequestsDto) {
    const tid = toBigId(tutorId);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.request_interest.count({ where: { tutor_id: tid } }),
      this.prisma.request_interest.findMany({
        where: { tutor_id: tid },
        include: {
          tutoring_request: {
            include: { course: true, app_user: { select: { id: true, name: true } } },
          },
        },
        orderBy: { created_at: 'desc' },
        skip: (dto.page - 1) * dto.pageSize,
        take: dto.pageSize,
      }),
    ]);
    return {
      items: rows.map((ri) => ({
        interestId: ri.id.toString(),
        request: {
          id: ri.tutoring_request.id.toString(),
          course: {
            id: ri.tutoring_request.course.id.toString(),
            code: ri.tutoring_request.course.code,
            title: ri.tutoring_request.course.title,
          },
          budgetZmw: Number(ri.tutoring_request.budget_zmw),
          isOpen: ri.tutoring_request.closed_at === null,
        },
        student: {
          id: ri.tutoring_request.app_user.id.toString(),
          name: ri.tutoring_request.app_user.name,
        },
        createdAt: ri.created_at.toISOString(),
      })),
      page: dto.page,
      pageSize: dto.pageSize,
      total,
    };
  }

  /** Express interest in an open request (tutor). Own status gate here (open, tutor
   *  teaches the course, same university) — do NOT rely solely on the `matching` browse
   *  query already filtering to eligible rows, since a stale client could call this
   *  directly with an ineligible/closed request id. This mirrors the lesson from Group
   *  Sessions V1's join-endpoint gap: every mutating endpoint gates itself.
   *
   *  Exception: a tutor resuming an EXISTING interest (returned immediately below, before
   *  any of these checks) is intentionally not re-validated against current eligibility —
   *  this call creates nothing new, it only hands back an id the tutor already legitimately
   *  holds from when they first expressed interest. The eligibility gate below only guards
   *  the creation of a brand-new interest row. */
  async expressInterest(tutorId: string, requestId: string) {
    const tid = toBigId(tutorId);
    const rid = toBigId(requestId, 'requestId');

    const request = await this.prisma.tutoring_request.findUnique({ where: { id: rid } });
    if (!request) {
      throw new NotFoundException('Request not found');
    }

    // A student who is also a tutor must not answer their own request: it would open a chat
    // thread with themselves and can lead to a booking where one person holds both roles.
    if (request.student_id === tid) {
      throw new BadRequestException('This is your own request.');
    }

    // Resuming an existing interest/thread must always succeed, even if the request has
    // since closed — closing a request stops NEW interest, not access to a thread that
    // already legitimately exists (Task 9's Flutter "already interested" tap relies on this
    // idempotent resume path).
    const existingInterest = await this.prisma.request_interest.findUnique({
      where: { request_id_tutor_id: { request_id: rid, tutor_id: tid } },
    });
    if (existingInterest) {
      return { interestId: existingInterest.id.toString(), requestId: rid.toString() };
    }

    if (request.closed_at != null) {
      throw new ConflictException('This request is closed');
    }
    const tp = await this.prisma.tutor_profile.findUnique({
      where: { user_id: tid },
      select: { verification_state: true, subscription_state: true, university_id: true },
    });
    if (!tp || tp.verification_state !== verification_status.approved || !['trial', 'active', 'grace'].includes(tp.subscription_state)) {
      throw new ForbiddenException('Only an approved, active tutor can express interest');
    }
    const teaches = await this.prisma.tutor_specialization.findUnique({
      where: { tutor_id_course_id: { tutor_id: tid, course_id: request.course_id } },
    });
    if (!teaches) {
      throw new BadRequestException('You do not teach this course');
    }
    const sp = await this.prisma.student_profile.findUnique({
      where: { user_id: request.student_id },
      select: { university_id: true },
    });
    if (!sp || sp.university_id == null || sp.university_id !== tp.university_id) {
      throw new BadRequestException('This request is not at your university');
    }

    try {
      const created = await this.prisma.request_interest.create({
        data: { request_id: rid, tutor_id: tid },
      });
      const tutor = await this.prisma.app_user.findUnique({ where: { id: tid }, select: { name: true } });
      // Notify only the requesting student — never name or count other interested tutors
      // here (see documentation/specs/2026-08-01-notifications-design.md's privacy note).
      await this.notifications.notify(
        request.student_id.toString(),
        'request_interest',
        'A tutor is interested',
        `${tutor!.name} is interested in your request.`,
        { requestId: rid.toString(), interestId: created.id.toString() },
      );
      return { interestId: created.id.toString(), requestId: rid.toString() };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.prisma.request_interest.findUnique({
          where: { request_id_tutor_id: { request_id: rid, tutor_id: tid } },
        });
        return { interestId: existing!.id.toString(), requestId: rid.toString() };
      }
      throw err;
    }
  }

  /** Post a message on one interest's private thread. Sender must be either the request's
   *  student or that specific interest's tutor — a *different* interested tutor on the
   *  same request must be rejected (this is the whole reason request_message is scoped by
   *  request_interest_id rather than request_id). */
  async sendRequestMessage(userId: string, interestId: string, dto: SendRequestMessageDto) {
    const uid = toBigId(userId);
    const iid = toBigId(interestId, 'interestId');
    await this.assertRequestMessageParticipant(uid, iid);

    const body = dto.body?.trim() ?? '';
    if (!body && !dto.attachmentKey) {
      throw new BadRequestException('Message must have text or an attachment');
    }

    const message = await this.prisma.request_message.create({
      data: {
        request_interest_id: iid,
        sender_id: uid,
        body,
        attachment_key: dto.attachmentKey ?? null,
        attachment_name: dto.attachmentName ?? null,
        attachment_mime: dto.attachmentMime ?? null,
        attachment_size: dto.attachmentSize ? Number(dto.attachmentSize) : null,
      },
      include: { app_user: { select: { id: true, name: true } } },
    });

    const interest = await this.prisma.request_interest.findUnique({
      where: { id: iid },
      select: { tutor_id: true, tutoring_request: { select: { student_id: true } } },
    });
    const recipientId =
      interest!.tutor_id === uid ? interest!.tutoring_request.student_id : interest!.tutor_id;
    await this.notifications.notify(
      recipientId.toString(),
      'request_message_received',
      'New message',
      body || 'Sent an attachment',
      { interestId },
    );

    return this.mapRequestMessage(message);
  }


  // --- brief attachments (URGENT_BUGS item 14, Student+) ---

  /**
   * Attach a file to one's own open request.
   *
   * Paid-only, unlike chat attachments: request attachments are new in this feature, so
   * gating them takes nothing away from anyone. The upload itself still runs through
   * MessageAttachmentsService so size/type validation and storage handling are inherited
   * rather than reimplemented here.
   */
  async addRequestAttachment(
    userId: string,
    requestId: string,
    file?: Express.Multer.File,
  ) {
    const uid = toBigId(userId);
    const rid = toBigId(requestId, 'requestId');

    const req = await this.prisma.tutoring_request.findUnique({
      where: { id: rid },
      select: { student_id: true, closed_at: true, _count: { select: { tutoring_request_attachment: true } } },
    });
    if (!req) throw new NotFoundException('Request not found');
    if (req.student_id !== uid) {
      throw new ForbiddenException('Only the student who posted this request can attach files');
    }
    if (req.closed_at) {
      throw new BadRequestException('This request is closed');
    }
    if (req._count.tutoring_request_attachment >= MAX_REQUEST_ATTACHMENTS) {
      throw new BadRequestException(`A request can carry at most ${MAX_REQUEST_ATTACHMENTS} files`);
    }

    const entitlements = await this.entitlements.assertCan(userId, 'canAttachToRequests');
    const stored = await this.attachments.store(`request-${requestId}`, file, {
      entitlements,
      senderId: uid,
      // Per-thread-per-day counting is a chat concept; a brief is capped by
      // MAX_REQUEST_ATTACHMENTS instead. Point at the request's own id so the count, if it
      // ever runs, is scoped to something real rather than to an unrelated thread.
      thread: { kind: 'request', id: rid },
    });

    const row = await this.prisma.tutoring_request_attachment.create({
      data: {
        tutoring_request_id: rid,
        attachment_key: stored.key,
        attachment_name: stored.name,
        attachment_mime: stored.mime,
        attachment_size: stored.size,
      },
    });
    return { id: row.id.toString(), name: row.attachment_name, mime: row.attachment_mime, size: row.attachment_size };
  }

  /**
   * Stream one brief attachment's bytes.
   *
   * The student who posted it may always open their own file. Anyone else is a tutor
   * previewing someone's brief, which is the Tutor Pro benefit — gated here rather than at
   * the listing, so a Standard tutor can still see that attachments exist and know what
   * upgrading would buy.
   */
  async getBriefAttachment(userId: string, requestId: string, attachmentId: string): Promise<NamedStoredObject> {
    const uid = toBigId(userId);
    const rid = toBigId(requestId, 'requestId');

    const row = await this.prisma.tutoring_request_attachment.findUnique({
      where: { id: toBigId(attachmentId, 'attachmentId') },
      include: { tutoring_request: { select: { id: true, student_id: true } } },
    });
    if (!row || row.tutoring_request.id !== rid) {
      throw new NotFoundException('Attachment not found');
    }
    if (row.tutoring_request.student_id !== uid) {
      await this.entitlements.assertCan(userId, 'canPreviewRequestAttachments');
    }
    return this.attachments.getNamedObject(row.attachment_key, row.attachment_name);
  }

  /** Remove one's own attachment from an open request. */
  async removeRequestAttachment(userId: string, requestId: string, attachmentId: string) {
    const uid = toBigId(userId);
    const rid = toBigId(requestId, 'requestId');
    const row = await this.prisma.tutoring_request_attachment.findUnique({
      where: { id: toBigId(attachmentId, 'attachmentId') },
      include: { tutoring_request: { select: { id: true, student_id: true } } },
    });
    if (!row || row.tutoring_request.id !== rid) {
      throw new NotFoundException('Attachment not found');
    }
    if (row.tutoring_request.student_id !== uid) {
      throw new ForbiddenException('Not your request');
    }
    await this.prisma.tutoring_request_attachment.delete({ where: { id: row.id } });
    return { ok: true };
  }

  /** Validate + store a file for this thread. Same two-sided gate as send. */
  async uploadRequestAttachment(
    userId: string,
    interestId: string,
    file?: Express.Multer.File,
  ): Promise<StoredAttachment> {
    const uid = toBigId(userId);
    const iid = toBigId(interestId, 'interestId');
    await this.assertRequestMessageParticipant(uid, iid);
    return this.attachments.store(interestId, file, {
      entitlements: await this.entitlements.resolve(userId),
      senderId: uid,
      thread: { kind: 'request', id: iid },
    });
  }

  /** Stream one request message's attachment bytes. Same two-sided gate as send. */
  async getRequestAttachment(
    userId: string,
    interestId: string,
    messageId: string,
  ): Promise<NamedStoredObject> {
    const uid = toBigId(userId);
    const iid = toBigId(interestId, 'interestId');
    await this.assertRequestMessageParticipant(uid, iid);

    const message = await this.prisma.request_message.findUnique({
      where: { id: toBigId(messageId, 'messageId') },
      select: { request_interest_id: true, attachment_key: true, attachment_name: true },
    });
    if (!message || message.request_interest_id !== iid || !message.attachment_key) {
      throw new NotFoundException('Attachment not found');
    }
    return this.attachments.getNamedObject(message.attachment_key, message.attachment_name);
  }

  /** List one interest's thread, chronological (ascending). Same two-sided gate as send. */
  async listRequestMessages(userId: string, interestId: string) {
    const uid = toBigId(userId);
    const iid = toBigId(interestId, 'interestId');
    await this.assertRequestMessageParticipant(uid, iid);

    const rows = await this.prisma.request_message.findMany({
      where: { request_interest_id: iid },
      orderBy: { id: 'asc' },
      include: { app_user: { select: { id: true, name: true } } },
    });
    return { items: rows.map((m) => this.mapRequestMessage(m)) };
  }

  private async assertRequestMessageParticipant(userId: bigint, interestId: bigint) {
    const interest = await this.prisma.request_interest.findUnique({
      where: { id: interestId },
      include: { tutoring_request: { select: { student_id: true } } },
    });
    if (!interest) {
      throw new NotFoundException('Thread not found');
    }
    if (interest.tutor_id === userId || interest.tutoring_request.student_id === userId) return;
    throw new ForbiddenException('You are not part of this conversation');
  }

  private mapRequestMessage(m: {
    id: bigint;
    request_interest_id: bigint;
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
      interestId: m.request_interest_id.toString(),
      senderId: m.sender_id.toString(),
      senderName: m.app_user.name,
      body: m.body,
      attachment: m.attachment_key
        ? { name: m.attachment_name!, mime: m.attachment_mime!, size: m.attachment_size! }
        : null,
      createdAt: m.created_at.toISOString(),
    };
  }

  private mapRequest(r: {
    id: bigint;
    course: { id: bigint; code: string; title: string };
    description: string;
    budget_zmw: unknown;
    deadline: Date | null;
    closed_at: Date | null;
    created_at: Date;
    year_of_study?: number | null;
    tutoring_request_attachment?: {
      id: bigint;
      attachment_name: string;
      attachment_mime: string;
      attachment_size: number;
    }[];
    request_interest: { id: bigint; app_user: { id: bigint; name: string } }[];
  }) {
    return {
      id: r.id.toString(),
      course: { id: r.course.id.toString(), code: r.course.code, title: r.course.title },
      description: r.description,
      budgetZmw: Number(r.budget_zmw),
      deadline: r.deadline ? r.deadline.toISOString().slice(0, 10) : null,
      closedAt: r.closed_at ? r.closed_at.toISOString() : null,
      createdAt: r.created_at.toISOString(),
      yearOfStudy: r.year_of_study ?? null,
      // Metadata always; the bytes are a separate, separately-authorized call. A tutor may
      // see THAT a brief has an assignment sheet before deciding to express interest —
      // opening it is the Tutor Pro benefit (item 14, Task 8).
      attachments: (r.tutoring_request_attachment ?? []).map((a) => ({
        id: a.id.toString(),
        name: a.attachment_name,
        mime: a.attachment_mime,
        size: a.attachment_size,
      })),
      interestedTutors: r.request_interest.map((ri) => ({
        interestId: ri.id.toString(),
        tutor: { id: ri.app_user.id.toString(), name: ri.app_user.name, averageRating: 0, reviewCount: 0 },
      })),
    };
  }
}
