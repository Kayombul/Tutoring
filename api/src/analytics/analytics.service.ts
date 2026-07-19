import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma, analytics_event_type, session_status } from '../generated/prisma/client';
import type { AnalyticsRange } from './dto/analytics-range.dto';

interface ResponseTimeRow {
  responded_count: number;
  avg_seconds: number;
}

function rangeStart(range: AnalyticsRange): Date | null {
  const msPerDay = 24 * 60 * 60 * 1000;
  switch (range) {
    case '7d':
      return new Date(Date.now() - 7 * msPerDay);
    case '30d':
      return new Date(Date.now() - 30 * msPerDay);
    case '90d':
      return new Date(Date.now() - 90 * msPerDay);
    case 'all':
      return null;
  }
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Fired from TutorsService.getTutorDetail() when the viewer isn't the tutor themselves. */
  async recordProfileView(tutorId: bigint, actorUserId: bigint): Promise<void> {
    await this.prisma.tutor_analytics_event.create({
      data: { tutor_id: tutorId, event_type: analytics_event_type.profile_view, actor_user_id: actorUserId },
    });
  }

  /**
   * Tutor-facing analytics summary. `range` bounds profile views, completed sessions, and
   * response time by created_at/occurred_at. avgRating/reviewCount are all-time — the same
   * figures shown in tutor search — not range-scoped.
   *
   * Response time: for status='confirmed' rows, confirmed_at - created_at (confirmed_at is
   * set exactly once, on accept). For status='declined' rows, updated_at - created_at
   * ('declined' is a terminal state, so updated_at is stable). Bookings in any other status
   * are excluded from the average — either not yet responded to, or lacking a reliable
   * second timestamp.
   */
  async getTutorAnalytics(tutorId: bigint, range: AnalyticsRange) {
    const since = rangeStart(range);
    const sinceCreated = since ? Prisma.sql`AND created_at >= ${since}` : Prisma.empty;

    const [profileViews, completedSessions, ratingAgg, responseTimeRows] = await Promise.all([
      this.prisma.tutor_analytics_event.count({
        where: {
          tutor_id: tutorId,
          event_type: analytics_event_type.profile_view,
          ...(since ? { occurred_at: { gte: since } } : {}),
        },
      }),
      this.prisma.booking_session.count({
        where: {
          tutor_id: tutorId,
          status: session_status.completed,
          ...(since ? { created_at: { gte: since } } : {}),
        },
      }),
      this.prisma.review.aggregate({
        where: { target_id: tutorId },
        _avg: { rating: true },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<ResponseTimeRow[]>(Prisma.sql`
        SELECT
          COUNT(*)::int                              AS responded_count,
          COALESCE(AVG(duration_seconds), 0)::float   AS avg_seconds
        FROM (
          SELECT EXTRACT(EPOCH FROM (confirmed_at - created_at)) AS duration_seconds
          FROM booking_session
          WHERE tutor_id = ${tutorId} AND status = 'confirmed' AND confirmed_at IS NOT NULL ${sinceCreated}
          UNION ALL
          SELECT EXTRACT(EPOCH FROM (updated_at - created_at)) AS duration_seconds
          FROM booking_session
          WHERE tutor_id = ${tutorId} AND status = 'declined' ${sinceCreated}
        ) t
      `),
    ]);

    const rt = responseTimeRows[0];
    return {
      profileViews,
      completedSessions,
      avgRating:
        ratingAgg._avg.rating == null ? 0 : Math.round(Number(ratingAgg._avg.rating) * 100) / 100,
      reviewCount: ratingAgg._count._all,
      avgResponseTimeMinutes:
        rt.responded_count > 0 ? Math.round((rt.avg_seconds / 60) * 10) / 10 : null,
      respondedCount: rt.responded_count,
    };
  }
}
