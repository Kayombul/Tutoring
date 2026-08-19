import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ConfigService } from '@nestjs/config';
import { toBigId } from '../common/ids';
import { isBillingEnabled } from '../common/feature-flags';
import {
  ENTITLING_STATUSES,
  EntitlementsService,
} from '../subscriptions/entitlements/entitlements.service';
import { SearchTutorsDto } from './dto/search-tutors.dto';
import { Prisma, session_status } from '../generated/prisma/client';
import { AnalyticsService } from '../analytics/analytics.service';

/** One row from the search SQL. Types are pinned by explicit ::casts in the query. */
interface SearchRow {
  tutor_id: string;
  name: string;
  university_id: string | null;
  university_name: string | null;
  default_rate: number | null;
  default_hours: number | null;
  online_rate: number | null;
  preferred_meetup_location_id: string | null;
  preferred_meetup_location_name: string | null;
  bio: string | null;
  avg_rating: number;
  review_count: number;
  occupied: boolean;
  total_count: number;
  completed_session_count: number;
  has_pro_badge: boolean;
}

@Injectable()
export class TutorsService {
  private readonly logger = new Logger(TutorsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly analytics: AnalyticsService,
    private readonly entitlements: EntitlementsService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Tutor search (FR-2.2). Eligibility to appear: an approved, non-banned tutor whose
   * subscription is trial/active/grace (a lapsed tutor is hidden from search, FR-7.3).
   * Ranked by rating then review count. "occupied" is true while a session is in_progress
   * — i.e. only once both timers are mutually confirmed (FR-3.9). Engagement boost is a
   * Phase-2 ranking input and deliberately not applied here yet.
   */
  /**
   * [viewerId] is excluded from the results. A student who is also a tutor would otherwise
   * find their own profile and could book a session with themselves — which produces a
   * session with one person in both roles, and every timer, payment and review path after it
   * is written on the assumption that those are two different people.
   *
   * Excluded here rather than filtered in the app: the app is not the only caller, and a
   * client-side filter also corrupts paging, since a page of 20 would silently show 19.
   */
  async search(dto: SearchTutorsDto, viewerUserId: string) {
    const conditions: Prisma.Sql[] = [
      Prisma.sql`u.is_tutor = true`,
      Prisma.sql`u.is_banned = false`,
      Prisma.sql`u.deleted_at IS NULL`,
      Prisma.sql`tp.verification_state = 'approved'`,
      Prisma.sql`u.id <> ${toBigId(viewerUserId)}`,
    ];

    // Subscription state only gates search while billing is live. During the launch window a
    // tutor who never subscribes must still be findable — otherwise the marketplace empties
    // out as early signups pass their trial dates, which is the opposite of what a
    // user-acquisition launch needs.
    if (isBillingEnabled(this.config)) {
      conditions.push(Prisma.sql`tp.subscription_state IN ('trial','active','grace')`);
    }

    if (dto.courseId) {
      conditions.push(
        Prisma.sql`EXISTS (SELECT 1 FROM tutor_specialization ts WHERE ts.tutor_id = u.id AND ts.course_id = ${toBigId(dto.courseId, 'courseId')})`,
      );
    }
    if (dto.universityId) {
      conditions.push(Prisma.sql`tp.university_id = ${toBigId(dto.universityId, 'universityId')}`);
    }
    if (dto.minRate != null || dto.maxRate != null) {
      const rateColumns = [
        Prisma.sql`tp.default_rate`,
        Prisma.sql`tp.online_rate`,
      ];
      const perColumnRangeChecks = rateColumns.map((col) => {
        const bounds: Prisma.Sql[] = [];
        if (dto.minRate != null) bounds.push(Prisma.sql`${col} >= ${dto.minRate}`);
        if (dto.maxRate != null) bounds.push(Prisma.sql`${col} <= ${dto.maxRate}`);
        return Prisma.sql`(${Prisma.join(bounds, ' AND ')})`;
      });
      conditions.push(Prisma.sql`(${Prisma.join(perColumnRangeChecks, ' OR ')})`);
    }
    if (dto.meetupLocationId) {
      conditions.push(
        Prisma.sql`tp.preferred_meetup_location_id = ${toBigId(dto.meetupLocationId, 'meetupLocationId')}`,
      );
    }
    if (dto.mode === 'in_person') {
      conditions.push(Prisma.sql`tp.default_rate IS NOT NULL`);
    }
    if (dto.mode === 'online') {
      conditions.push(Prisma.sql`tp.online_rate IS NOT NULL`);
    }
    if (dto.experienceLevel) {
      // Keep these bounds in sync with tierForCompletedSessions() below — they're
      // inverse functions (tier -> range here, count -> tier there) over the same five
      // cutoffs, not a single shared source, so a boundary change must be made in both.
      const bounds: Record<string, [number, number | null]> = {
        new: [0, 0],
        experienced: [1, 10],
        veteran: [11, 20],
        expert: [21, 50],
        master_tutor: [51, null],
      };
      const [min, max] = bounds[dto.experienceLevel];
      conditions.push(
        max == null
          ? Prisma.sql`COALESCE(csc.completed_count, 0) >= ${min}`
          : Prisma.sql`COALESCE(csc.completed_count, 0) BETWEEN ${min} AND ${max}`,
      );
    }
    if (dto.q) {
      conditions.push(Prisma.sql`u.name ILIKE ${'%' + dto.q + '%'}`);
    }
    if (dto.availableOnly) {
      conditions.push(
        Prisma.sql`NOT EXISTS (SELECT 1 FROM booking_session bs WHERE bs.tutor_id = u.id AND bs.status = 'in_progress')`,
      );
    }

    const where = Prisma.join(conditions, ' AND ');
    const offset = (dto.page - 1) * dto.pageSize;

    const rows = await this.prisma.$queryRaw<SearchRow[]>(Prisma.sql`
      SELECT
        u.id::text                                        AS tutor_id,
        u.name                                            AS name,
        tp.university_id::text                            AS university_id,
        univ.name                                         AS university_name,
        tp.default_rate::float                            AS default_rate,
        tp.default_hours::int                             AS default_hours,
        tp.online_rate::float                             AS online_rate,
        tp.preferred_meetup_location_id::text             AS preferred_meetup_location_id,
        pml.name                                          AS preferred_meetup_location_name,
        tp.bio                                            AS bio,
        COALESCE(rv.avg_rating, 0)::float                 AS avg_rating,
        COALESCE(rv.review_count, 0)::int                 AS review_count,
        COALESCE(csc.completed_count, 0)::int             AS completed_session_count,
        EXISTS (
          SELECT 1 FROM booking_session bs
          WHERE bs.tutor_id = u.id AND bs.status = 'in_progress'
        )                                                 AS occupied,
        -- Pro badge. Search is one raw query by design, so this cannot call
        -- EntitlementsService per row; the entitling-status list is interpolated from that
        -- service instead of being retyped here, so the two cannot drift.
        (sub.plan = 'tutor_pro' AND sub.status IN (${Prisma.join(
          ENTITLING_STATUSES.map((st) => Prisma.sql`${st}::subscription_status`),
          ', ',
        )}))                                              AS has_pro_badge,
        COUNT(*) OVER()::int                              AS total_count
      FROM tutor_profile tp
      JOIN app_user u ON u.id = tp.user_id
      LEFT JOIN university univ ON univ.id = tp.university_id
      LEFT JOIN meetup_location pml ON pml.id = tp.preferred_meetup_location_id
      LEFT JOIN subscription sub ON sub.user_id = u.id
      LEFT JOIN (
        SELECT target_id, AVG(rating)::float AS avg_rating, COUNT(*)::int AS review_count
        FROM review GROUP BY target_id
      ) rv ON rv.target_id = u.id
      LEFT JOIN (
        SELECT tutor_id, COUNT(*)::int AS completed_count
        FROM booking_session WHERE status = 'completed' GROUP BY tutor_id
      ) csc ON csc.tutor_id = u.id
      WHERE ${where}
      ORDER BY avg_rating DESC, review_count DESC, u.name ASC
      LIMIT ${dto.pageSize} OFFSET ${offset}
    `);

    return {
      items: rows.map((r) => ({
        id: r.tutor_id,
        name: r.name,
        university: r.university_id
          ? { id: r.university_id, name: r.university_name }
          : null,
        defaultRate: r.default_rate,
        defaultHours: r.default_hours,
        onlineRate: r.online_rate,
        preferredMeetupLocation: r.preferred_meetup_location_id
          ? { id: r.preferred_meetup_location_id, name: r.preferred_meetup_location_name }
          : null,
        bio: r.bio,
        averageRating: Math.round(r.avg_rating * 100) / 100,
        reviewCount: r.review_count,
        completedSessionCount: r.completed_session_count,
        experienceLevel: this.tierForCompletedSessions(r.completed_session_count),
        occupied: r.occupied,
        // Ranking is deliberately untouched: Pro buys a badge, not a better position.
        // Paid search order on a two-sided marketplace steers students by who paid, which
        // is a fairness question that needs its own design pass (see the design doc).
        hasProBadge: r.has_pro_badge ?? false,
      })),
      page: dto.page,
      pageSize: dto.pageSize,
      total: rows.length > 0 ? rows[0].total_count : 0,
    };
  }

  /** Public tutor profile (FR-2.3). More permissive than search so past students can
   *  still view a lapsed tutor to re-book from history — status fields are returned. */
  async getTutorDetail(id: string, viewerUserId: string) {
    const uid = toBigId(id);
    const tp = await this.prisma.tutor_profile.findUnique({
      where: { user_id: uid },
      include: {
        app_user: true,
        university: true,
        meetup_location: true,
        tutor_specialization: { include: { course: true }, orderBy: { course_id: 'asc' } },
      },
    });
    if (!tp || !tp.app_user.is_tutor || tp.app_user.is_banned || tp.app_user.deleted_at) {
      throw new NotFoundException('Tutor not found');
    }

    const viewerId = toBigId(viewerUserId);
    if (viewerId !== uid) {
      // Best-effort: a failure to record the view must never break profile viewing,
      // but it must still surface in logs so a systemic failure isn't silently invisible.
      await this.analytics
        .recordProfileView(uid, viewerId)
        .catch((err) => this.logger.warn(`profile-view record failed for tutor ${uid}: ${err}`));
    }

    const [agg, reviews, occupiedSession, completedSessions] = await Promise.all([
      this.prisma.review.aggregate({
        where: { target_id: uid },
        _avg: { rating: true },
        _count: { _all: true },
      }),
      this.prisma.review.findMany({
        where: { target_id: uid },
        orderBy: { created_at: 'desc' },
        take: 10,
        include: { app_user_review_author_idToapp_user: { select: { name: true } } },
      }),
      this.prisma.booking_session.findFirst({
        where: { tutor_id: uid, status: session_status.in_progress },
        select: { id: true },
      }),
      this.prisma.booking_session.count({
        where: { tutor_id: uid, status: session_status.completed },
      }),
    ]);

    return {
      id: tp.user_id.toString(),
      name: tp.app_user.name,
      university: tp.university
        ? { id: tp.university.id.toString(), name: tp.university.name }
        : null,
      defaultRate: tp.default_rate == null ? null : Number(tp.default_rate),
      defaultHours: tp.default_hours,
      onlineRate: tp.online_rate == null ? null : Number(tp.online_rate),
      preferredMeetupLocation: tp.meetup_location
        ? { id: tp.meetup_location.id.toString(), name: tp.meetup_location.name }
        : null,
      bio: tp.bio,
      verificationState: tp.verification_state,
      subscriptionState: tp.subscription_state,
      hasProBadge: (await this.entitlements.resolve(tp.user_id.toString())).hasProBadge,
      occupied: occupiedSession != null,
      averageRating:
        agg._avg.rating == null ? 0 : Math.round(Number(agg._avg.rating) * 100) / 100,
      reviewCount: agg._count._all,
      completedSessionCount: completedSessions,
      experienceLevel: this.tierForCompletedSessions(completedSessions),
      specializations: tp.tutor_specialization.map((ts) => ({
        id: ts.course.id.toString(),
        code: ts.course.code,
        title: ts.course.title,
      })),
      reviews: reviews.map((r) => ({
        rating: r.rating,
        comment: r.comment,
        author: r.app_user_review_author_idToapp_user.name,
        createdAt: r.created_at.toISOString(),
      })),
    };
  }

  /**
   * Records that this user searched tutors for a given course — feeds
   * DashboardService's "Recommended tutors" relevance. Best-effort (never breaks the
   * search response): upserts one row per (student, course), bumping `searched_at`, so
   * repeat searches for the same course don't grow the table unboundedly. Deliberately
   * called from the controller, not from inside search() itself — dashboard.service.ts
   * also calls search() to build recommendations, and recording those internal calls
   * would create a feedback loop where recommendations perpetuate themselves regardless
   * of the student's actual search activity.
   */
  async recordCourseSearch(userId: string, courseId?: string): Promise<void> {
    if (!courseId) return;
    try {
      const uid = toBigId(userId);
      const cid = toBigId(courseId, 'courseId');
      await this.prisma.course_search_history.upsert({
        where: { student_id_course_id: { student_id: uid, course_id: cid } },
        create: { student_id: uid, course_id: cid },
        update: { searched_at: new Date() },
      });
    } catch (err) {
      this.logger.warn(`course-search-history record failed: ${(err as Error).message}`);
    }
  }

  /**
   * Five evenly-spaced, growth-friendly tiers by all-time completed-session count (not
   * range-scoped like the tutor analytics dashboard's own stat) — see
   * documentation/specs/2026-07-20-experience-level-search-filter-design.md. Keep these
   * cutoffs in sync with the `bounds` map in search() above — inverse functions over the
   * same five boundaries, not a single shared source.
   */
  private tierForCompletedSessions(count: number): string {
    if (count >= 51) return 'master_tutor';
    if (count >= 21) return 'expert';
    if (count >= 11) return 'veteran';
    if (count >= 1) return 'experienced';
    return 'new';
  }
}
