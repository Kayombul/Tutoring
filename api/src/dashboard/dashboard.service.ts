import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';
import { TutorsService } from '../tutors/tutors.service';
import { GroupSessionsService } from '../group-sessions/group-sessions.service';
import { SearchTutorsDto } from '../tutors/dto/search-tutors.dto';
import { SearchGroupSessionsDto } from '../group-sessions/dto/search-group-sessions.dto';
import { Prisma } from '../generated/prisma/client';

interface TrendingCourseRow {
  course_id: string;
  code: string;
  title: string;
  session_count: number;
}

interface TestimonialRow {
  rating: number;
  comment: string;
  tutor_name: string;
  course_title: string | null;
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tutors: TutorsService,
    private readonly groupSessions: GroupSessionsService,
  ) {}

  /** The student home-tab dashboard: recommended tutors + upcoming group sessions at the
   *  student's own university (derived server-side from student_profile, never trusted from
   *  the client), plus platform-wide trending courses and testimonials. */
  async studentDashboard(studentId: string) {
    const uid = toBigId(studentId);
    const sp = await this.prisma.student_profile.findUnique({
      where: { user_id: uid },
      include: { university: true },
    });

    const universityId = sp?.university_id?.toString();
    const [recommendedTutors, upcomingGroupSessions, trendingCourses, testimonials] = await Promise.all([
      universityId ? this.recommendedTutors(uid, universityId) : Promise.resolve([]),
      universityId
        ? this.groupSessions
            .search(this.buildGroupSessionsSearchDto(universityId))
            .then((r) => r.items)
        : Promise.resolve([]),
      this.trendingCourses(),
      this.testimonials(),
    ]);

    return {
      university: sp?.university ? { id: sp.university.id.toString(), name: sp.university.name } : null,
      recommendedTutors,
      upcomingGroupSessions,
      trendingCourses,
      testimonials,
    };
  }

  /**
   * Recommended tutors, ranked by the student's own recent course searches
   * (`course_search_history`, most-recently-searched course first) rather than a blanket
   * university-wide list — recorded by TutorsController.search(), see that method. Each
   * returned tutor carries the `course` that earned its recommendation, so the Flutter
   * card has somewhere real to deep-link to.
   *
   * Cold start (no search history yet): falls back to the previous blanket
   * university-wide search, but still attaches each tutor's own first teaching
   * specialization as `course` — every recommended tutor always has a course to link to,
   * fixing what would otherwise be a dead tap target on that card.
   */
  private async recommendedTutors(studentId: bigint, universityId: string) {
    const PAGE_SIZE = 5;
    const recentCourses = await this.prisma.course_search_history.findMany({
      where: { student_id: studentId },
      orderBy: { searched_at: 'desc' },
      take: 3,
      include: { course: true },
    });

    if (recentCourses.length === 0) {
      const { items } = await this.tutors.search(
        this.buildTutorsSearchDto(universityId),
        studentId.toString(),
      );
      const courseByTutor = await this.primaryCourseByTutor(items.map((t) => toBigId(t.id)));
      return items.map((t) => ({ ...t, course: courseByTutor.get(t.id) ?? null }));
    }

    const seen = new Set<string>();
    const result: unknown[] = [];
    for (const rc of recentCourses) {
      if (result.length >= PAGE_SIZE) break;
      const remaining = PAGE_SIZE - result.length;
      const { items } = await this.tutors.search(
        this.buildTutorsSearchDto(universityId, rc.course_id.toString(), remaining),
        studentId.toString(),
      );
      const course = { id: rc.course.id.toString(), code: rc.course.code, title: rc.course.title };
      for (const t of items) {
        if (seen.has(t.id)) continue;
        seen.add(t.id);
        result.push({ ...t, course });
        if (result.length >= PAGE_SIZE) break;
      }
    }
    return result;
  }

  /** For each tutor id, their first teaching specialization (lowest course_id) — used only
   *  as the cold-start fallback's "why this tutor" course, since search history is empty. */
  private async primaryCourseByTutor(
    tutorIds: bigint[],
  ): Promise<Map<string, { id: string; code: string; title: string }>> {
    const map = new Map<string, { id: string; code: string; title: string }>();
    if (tutorIds.length === 0) return map;
    const rows = await this.prisma.tutor_specialization.findMany({
      where: { tutor_id: { in: tutorIds } },
      orderBy: [{ tutor_id: 'asc' }, { course_id: 'asc' }],
      include: { course: true },
    });
    for (const r of rows) {
      const key = r.tutor_id.toString();
      if (!map.has(key)) {
        map.set(key, { id: r.course.id.toString(), code: r.course.code, title: r.course.title });
      }
    }
    return map;
  }

  /** Constructs a real `SearchTutorsDto` instance (rather than a bare object-literal cast)
   *  so the compiler still checks the shape passed into `TutorsService.search()`. */
  private buildTutorsSearchDto(universityId: string, courseId?: string, pageSize = 5): SearchTutorsDto {
    const dto = new SearchTutorsDto();
    dto.universityId = universityId;
    if (courseId) dto.courseId = courseId;
    dto.page = 1;
    dto.pageSize = pageSize;
    return dto;
  }

  /** Same rationale as `buildTutorsSearchDto()` above, for `GroupSessionsService.search()`. */
  private buildGroupSessionsSearchDto(universityId: string): SearchGroupSessionsDto {
    const dto = new SearchGroupSessionsDto();
    dto.universityId = universityId;
    dto.page = 1;
    dto.pageSize = 5;
    return dto;
  }

  /** Top courses by completed-session count (one-on-one `closed`/`completed` bookings plus
   *  group sessions whose scheduled end has passed) over the last 30 days. Platform-wide —
   *  not scoped by university, since course popularity is a signal worth surfacing broadly. */
  private async trendingCourses() {
    const rows = await this.prisma.$queryRaw<TrendingCourseRow[]>(Prisma.sql`
      SELECT c.id::text AS course_id, c.code, c.title, COUNT(*)::int AS session_count
      FROM course c
      JOIN (
        SELECT course_id FROM booking_session
        WHERE status IN ('completed', 'closed') AND updated_at > now() - interval '30 days'
        UNION ALL
        SELECT course_id FROM group_session
        WHERE scheduled_start_at + (duration_minutes || ' minutes')::interval < now()
          AND scheduled_start_at > now() - interval '30 days'
      ) recent ON recent.course_id = c.id
      GROUP BY c.id, c.code, c.title
      ORDER BY session_count DESC
      LIMIT 5
    `);
    return rows.map((r) => ({
      course: { id: r.course_id, code: r.code, title: r.title },
      sessionCount: r.session_count,
    }));
  }

  /** Testimonials a tutor has explicitly chosen to feature (`tutor_profile.featured_review_id`,
   *  documentation/specs/2026-07-28-tutor-curated-testimonials-design.md) — not an algorithmic
   *  pick. Covers both one-on-one (`booking_session.course_id`) and group-session
   *  (`group_session.course_id`) reviews via the widened `review` table from Group Sessions V1. */
  private async testimonials() {
    const rows = await this.prisma.$queryRaw<TestimonialRow[]>(Prisma.sql`
      SELECT r.rating::int AS rating, r.comment, u.name AS tutor_name,
        COALESCE(bc.title, gc.title) AS course_title
      FROM tutor_profile tp
      JOIN review r ON r.id = tp.featured_review_id
      JOIN app_user u ON u.id = tp.user_id
      LEFT JOIN booking_session bs ON bs.id = r.session_id
      LEFT JOIN course bc ON bc.id = bs.course_id
      LEFT JOIN group_session gs ON gs.id = r.group_session_id
      LEFT JOIN course gc ON gc.id = gs.course_id
      WHERE tp.featured_review_id IS NOT NULL
      ORDER BY r.created_at DESC
      LIMIT 5
    `);
    return rows.map((r) => ({
      rating: r.rating,
      comment: r.comment,
      tutorName: r.tutor_name,
      courseTitle: r.course_title,
    }));
  }
}
