import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { computeGroupSessionStatus } from '../group-sessions/group-sessions.service';

@Injectable()
export class AdminGroupSessionsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Read-only list of every group session, for staff visibility (V1 has no moderation
   *  actions on group sessions). */
  async listGroupSessions(page: number, pageSize: number) {
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.group_session.count(),
      this.prisma.group_session.findMany({
        orderBy: { scheduled_start_at: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          app_user: { select: { id: true, name: true } },
          course: true,
          group_session_participant: true,
        },
      }),
    ]);
    return {
      items: rows.map((gs) => {
        const seatsTaken = gs.group_session_participant.length;
        return {
          id: gs.id.toString(),
          tutor: { id: gs.app_user.id.toString(), name: gs.app_user.name },
          course: { id: gs.course.id.toString(), code: gs.course.code, title: gs.course.title },
          title: gs.title,
          scheduledStartAt: gs.scheduled_start_at.toISOString(),
          durationMinutes: gs.duration_minutes,
          seatsTaken,
          maxSeats: gs.max_seats,
          status: computeGroupSessionStatus(gs.scheduled_start_at, gs.duration_minutes, seatsTaken, gs.max_seats),
        };
      }),
      page,
      pageSize,
      total,
    };
  }
}
