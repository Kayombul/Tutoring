import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';

/** Staff-side moderation of the user-submitted program/course catalog (see
 *  documentation/specs/2026-07-28-input-experience-redesign-design.md). Endorsement-count
 *  promotion (2 distinct users) is the primary path; this covers the legitimate
 *  one-person-knows-a-real-course case, plus rejecting spam/junk. */
@Injectable()
export class AdminCatalogService {
  constructor(private readonly prisma: PrismaService) {}

  async listPending(type: 'program' | 'course', page: number, pageSize: number) {
    if (type === 'program') {
      const [total, rows] = await this.prisma.$transaction([
        this.prisma.program.count({ where: { status: 'pending', rejected_at: null } }),
        this.prisma.program.findMany({
          where: { status: 'pending', rejected_at: null },
          include: { app_user: { select: { id: true, name: true } }, program_endorsement: true },
          orderBy: { id: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ]);
      return {
        items: rows.map((p) => ({
          id: p.id.toString(),
          text: p.name,
          submittedBy: p.app_user?.name ?? null,
          endorsementCount: p.program_endorsement.length,
        })),
        page,
        pageSize,
        total,
      };
    }

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.course.count({ where: { status: 'pending', rejected_at: null } }),
      this.prisma.course.findMany({
        where: { status: 'pending', rejected_at: null },
        include: { app_user: { select: { id: true, name: true } }, course_endorsement: true },
        orderBy: { id: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      items: rows.map((c) => ({
        id: c.id.toString(),
        // A `#`-prefixed code is a placeholder the server generated because the submitted text
        // had no code-like token in it (see splitCourseText). The app already hides those;
        // the console was still printing them, so staff reviewing the approval queue saw
        // "#MSXSYHVC6AFH · Internet Technology" and had to guess what they were approving.
        text: c.code.startsWith('#') ? c.title : `${c.code} · ${c.title}`,
        submittedBy: c.app_user?.name ?? null,
        endorsementCount: c.course_endorsement.length,
      })),
      page,
      pageSize,
      total,
    };
  }

  async approve(type: 'program' | 'course', idString: string) {
    const id = toBigId(idString, 'id');
    if (type === 'program') {
      const row = await this.prisma.program.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Program not found');
      if (row.rejected_at) throw new BadRequestException('Cannot approve a rejected entry');
      await this.prisma.program.update({ where: { id }, data: { status: 'approved' } });
      return { id: id.toString(), status: 'approved' };
    }
    const row = await this.prisma.course.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Course not found');
    if (row.rejected_at) throw new BadRequestException('Cannot approve a rejected entry');
    await this.prisma.course.update({ where: { id }, data: { status: 'approved' } });
    return { id: id.toString(), status: 'approved' };
  }

  async reject(type: 'program' | 'course', idString: string) {
    const id = toBigId(idString, 'id');
    if (type === 'program') {
      const row = await this.prisma.program.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Program not found');
      await this.prisma.program.update({ where: { id }, data: { rejected_at: new Date() } });
      return { id: id.toString(), status: 'rejected' };
    }
    const row = await this.prisma.course.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Course not found');
    await this.prisma.course.update({ where: { id }, data: { rejected_at: new Date() } });
    return { id: id.toString(), status: 'rejected' };
  }
}
