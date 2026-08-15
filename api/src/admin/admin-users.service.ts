import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from './audit.service';
import { toBigId } from '../common/ids';
import { admin_action_type, Prisma } from '../generated/prisma/client';
import { BanNoticeService } from '../reports/ban-notice.service';

@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly banNotice: BanNoticeService,
  ) {}

  async listUsers(opts: {
    q?: string;
    role?: 'student' | 'tutor';
    banned?: boolean;
    page: number;
    pageSize: number;
  }) {
    const where: Prisma.app_userWhereInput = {
      ...(opts.q ? { OR: [{ name: { contains: opts.q, mode: 'insensitive' } }, { email: { contains: opts.q } }] } : {}),
      ...(opts.role === 'student' ? { is_student: true } : {}),
      ...(opts.role === 'tutor' ? { is_tutor: true } : {}),
      ...(opts.banned != null ? { is_banned: opts.banned } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.app_user.count({ where }),
      this.prisma.app_user.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (opts.page - 1) * opts.pageSize,
        take: opts.pageSize,
      }),
    ]);
    return {
      items: rows.map((u) => ({
        id: u.id.toString(),
        name: u.name,
        email: u.email,
        phone: u.phone,
        isStudent: u.is_student,
        isTutor: u.is_tutor,
        isBanned: u.is_banned,
        createdAt: u.created_at.toISOString(),
      })),
      page: opts.page,
      pageSize: opts.pageSize,
      total,
    };
  }

  async getUser(id: string) {
    const uid = toBigId(id);
    const user = await this.prisma.app_user.findUnique({
      where: { id: uid },
      include: {
        // `subscription` used to be included through tutor_profile but was never read in the
        // response below. It now hangs off app_user, so rather than re-including it one level
        // up, drop it — the returned shape is unchanged.
        tutor_profile: true,
        student_profile: true,
      },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    const strikes = await this.prisma.strike_record.aggregate({
      where: { user_id: uid },
      _sum: { weight: true },
      _count: { _all: true },
    });
    return {
      id: user.id.toString(),
      name: user.name,
      email: user.email,
      phone: user.phone,
      isStudent: user.is_student,
      isTutor: user.is_tutor,
      isBanned: user.is_banned,
      createdAt: user.created_at.toISOString(),
      strikeCount: strikes._count._all,
      strikeWeight: strikes._sum.weight == null ? 0 : Number(strikes._sum.weight),
      tutor: user.tutor_profile
        ? {
            verificationState: user.tutor_profile.verification_state,
            subscriptionState: user.tutor_profile.subscription_state,
            noShowCount: user.tutor_profile.no_show_count,
            defaultRate: user.tutor_profile.default_rate == null ? null : Number(user.tutor_profile.default_rate),
          }
        : null,
    };
  }

  async ban(staffId: string, id: string, reason?: string) {
    const uid = toBigId(id);
    const user = await this.prisma.app_user.findUnique({ where: { id: uid }, select: { is_banned: true } });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    if (user.is_banned) {
      throw new BadRequestException('User is already banned');
    }
    await this.prisma.$transaction([
      this.prisma.app_user.update({ where: { id: uid }, data: { is_banned: true } }),
      this.audit.log(admin_action_type.user_ban, { staffId, targetUser: uid, detail: { reason: reason ?? null } }),
    ]);
    // Item 13. After the transaction, and never allowed to fail the ban: the staff member
    // clicked ban and the ban has happened, so an email problem must not report failure.
    // The staff reason is passed through — a manual ban often has no strike history to
    // cite, and "a member of staff reviewed this" is the only honest explanation.
    await this.banNotice.sendForUser(uid, reason);
    return { id, isBanned: true };
  }

  async unban(staffId: string, id: string) {
    const uid = toBigId(id);
    const user = await this.prisma.app_user.findUnique({ where: { id: uid }, select: { is_banned: true } });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    await this.prisma.$transaction([
      this.prisma.app_user.update({ where: { id: uid }, data: { is_banned: false } }),
      this.audit.log(admin_action_type.user_unban, { staffId, targetUser: uid }),
    ]);
    return { id, isBanned: false };
  }
}
