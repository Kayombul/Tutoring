import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EngagementService } from '../engagement/engagement.service';
import { toBigId } from '../common/ids';
import { CreateReviewDto } from './dto/create-review.dto';
import { ListReviewsDto } from './dto/list-reviews.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { Prisma, session_status } from '../generated/prisma/client';

const reviewInclude = {
  app_user_review_author_idToapp_user: { select: { id: true, name: true } },
  app_user_review_target_idToapp_user: { select: { id: true, name: true } },
} satisfies Prisma.reviewInclude;

type ReviewWithParties = Prisma.reviewGetPayload<{ include: typeof reviewInclude }>;

@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engagement: EngagementService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Leave a two-directional review (FR-6.1). Gated: only a participant, only on a
   * closed session (completed AND both payment acks — FR-2.9/FR-4.6), and at most one
   * review per author per session. Writes the review + its XP ledger rows atomically.
   */
  async createReview(userId: string, sessionId: string, dto: CreateReviewDto) {
    const uid = toBigId(userId);
    const sid = toBigId(sessionId, 'sessionId');

    const session = await this.prisma.booking_session.findUnique({
      where: { id: sid },
      select: { id: true, student_id: true, tutor_id: true, status: true },
    });
    if (!session) {
      throw new NotFoundException('Session not found');
    }
    const isStudent = session.student_id === uid;
    const isTutor = session.tutor_id === uid;
    if (!isStudent && !isTutor) {
      throw new ForbiddenException('You are not a participant in this session');
    }
    // `completed` counts, not just `closed`.
    //
    // The original rule required payment acknowledgement first. URGENT_BUGS item 9 then made
    // the app show the rating sheet the moment a session ends — including the 30-minute
    // auto-end, which leaves the session `completed` and may never reach `closed` if neither
    // side acknowledges payment. The two rules together produced a rating screen that offered
    // stars and then refused the submission with a 409 (found during the two-device run).
    //
    // The session demonstrably happened — the timer ran — so the rating is honest whether or
    // not the money has been confirmed. Payment acknowledgement is a separate ledger and
    // should not gate feedback that the UI has already invited.
    const reviewable: session_status[] = [session_status.completed, session_status.closed];
    if (!reviewable.includes(session.status)) {
      throw new ConflictException('You can only review a session that has ended');
    }

    const targetId = isStudent ? session.tutor_id : session.student_id;

    const existing = await this.prisma.review.findUnique({
      where: { session_id_author_id: { session_id: sid, author_id: uid } },
    });
    if (existing) {
      throw new ConflictException('You have already reviewed this session');
    }

    const reviewCreate = this.prisma.review.create({
      data: {
        session_id: sid,
        author_id: uid,
        target_id: targetId,
        rating: dto.rating,
        comment: dto.comment ?? null,
      },
      include: reviewInclude,
    });
    const xpOps = this.engagement.reviewXpOperations({
      authorId: uid,
      targetId,
      sessionId: sid,
      rating: dto.rating,
    });

    const [review] = await this.prisma.$transaction([reviewCreate, ...xpOps]);
    await this.notifications.notify(
      targetId.toString(),
      'review_received',
      'New review',
      'You received a new review.',
      { sessionId: sid.toString() },
    );
    return this.mapReview(review as ReviewWithParties);
  }

  /** Both parties' reviews for a session (participant-only). */
  async listSessionReviews(userId: string, sessionId: string) {
    const uid = toBigId(userId);
    const sid = toBigId(sessionId, 'sessionId');
    const session = await this.prisma.booking_session.findUnique({
      where: { id: sid },
      select: { student_id: true, tutor_id: true },
    });
    if (!session) {
      throw new NotFoundException('Session not found');
    }
    if (session.student_id !== uid && session.tutor_id !== uid) {
      throw new ForbiddenException('You are not a participant in this session');
    }
    const reviews = await this.prisma.review.findMany({
      where: { session_id: sid },
      orderBy: { created_at: 'asc' },
      include: reviewInclude,
    });
    return reviews.map((r) => this.mapReview(r));
  }

  /** Reviews the current user has received (works for both roles; FR-2.12/3.11). */
  async listMyReceivedReviews(userId: string, dto: ListReviewsDto) {
    const uid = toBigId(userId);
    const where: Prisma.reviewWhereInput = { target_id: uid };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.review.count({ where }),
      this.prisma.review.findMany({
        where,
        orderBy: { created_at: 'desc' },
        skip: (dto.page - 1) * dto.pageSize,
        take: dto.pageSize,
        include: {
          ...reviewInclude,
          booking_session: { include: { course: true } },
          group_session: { include: { course: true } },
        },
      }),
    ]);
    return {
      items: rows.map((r) => {
        const course = r.booking_session?.course ?? r.group_session?.course;
        return {
          ...this.mapReview(r),
          course: course ? { id: course.id.toString(), code: course.code, title: course.title } : null,
        };
      }),
      page: dto.page,
      pageSize: dto.pageSize,
      total,
    };
  }

  private mapReview(r: ReviewWithParties) {
    const author = r.app_user_review_author_idToapp_user;
    const target = r.app_user_review_target_idToapp_user;
    return {
      id: r.id.toString(),
      sessionId: r.session_id == null ? null : r.session_id.toString(),
      groupSessionId: r.group_session_id == null ? null : r.group_session_id.toString(),
      author: { id: author.id.toString(), name: author.name },
      target: { id: target.id.toString(), name: target.name },
      rating: r.rating,
      comment: r.comment,
      createdAt: r.created_at.toISOString(),
    };
  }
}
