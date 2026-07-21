import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';
import { CreateTutoringRequestDto } from './dto/create-tutoring-request.dto';
import { ListMyTutoringRequestsDto } from './dto/list-my-tutoring-requests.dto';

const requestInclude = {
  course: true,
  request_interest: {
    include: { app_user: { select: { id: true, name: true } } },
    orderBy: { created_at: 'asc' as const },
  },
} as const;

@Injectable()
export class TutoringRequestsService {
  constructor(private readonly prisma: PrismaService) {}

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
    const byTutor = new Map(aggs.map((a) => [a.target_id.toString(), a]));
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

  private mapRequest(r: {
    id: bigint;
    course: { id: bigint; code: string; title: string };
    description: string;
    budget_zmw: unknown;
    deadline: Date | null;
    closed_at: Date | null;
    created_at: Date;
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
      interestedTutors: r.request_interest.map((ri) => ({
        interestId: ri.id.toString(),
        tutor: { id: ri.app_user.id.toString(), name: ri.app_user.name, averageRating: 0, reviewCount: 0 },
      })),
    };
  }
}
