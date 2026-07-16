import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';
import { SendMessageDto } from './dto/send-message.dto';
import { ListMessagesDto } from './dto/list-messages.dto';
import { Prisma } from '../generated/prisma/client';

const messageInclude = {
  app_user: { select: { id: true, name: true } },
} satisfies Prisma.messageInclude;

type MessageWithSender = Prisma.messageGetPayload<{ include: typeof messageInclude }>;

@Injectable()
export class MessagesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Post a message to a session thread (FR-5.1). Participants only. */
  async sendMessage(userId: string, sessionId: string, dto: SendMessageDto) {
    const uid = toBigId(userId);
    const sid = toBigId(sessionId, 'sessionId');
    await this.assertParticipant(uid, sid);

    const message = await this.prisma.message.create({
      data: { session_id: sid, sender_id: uid, body: dto.body },
      include: messageInclude,
    });
    return this.mapMessage(message);
  }

  /**
   * List a session thread (participants only), chronological (ascending). Supports
   * incremental fetch: `after` (newer, for polling), `before` (older, for scroll-up),
   * or the latest page by default.
   */
  async listMessages(userId: string, sessionId: string, dto: ListMessagesDto) {
    const uid = toBigId(userId);
    const sid = toBigId(sessionId, 'sessionId');
    await this.assertParticipant(uid, sid);

    let rows: MessageWithSender[];
    if (dto.after) {
      rows = await this.prisma.message.findMany({
        where: { session_id: sid, id: { gt: toBigId(dto.after, 'after') } },
        orderBy: { id: 'asc' },
        take: dto.limit,
        include: messageInclude,
      });
    } else {
      // `before` (older) or default (latest): take newest-first then flip to ascending.
      rows = await this.prisma.message.findMany({
        where: {
          session_id: sid,
          ...(dto.before ? { id: { lt: toBigId(dto.before, 'before') } } : {}),
        },
        orderBy: { id: 'desc' },
        take: dto.limit,
        include: messageInclude,
      });
      rows.reverse();
    }

    return { items: rows.map((m) => this.mapMessage(m)) };
  }

  private async assertParticipant(userId: bigint, sessionId: bigint): Promise<void> {
    const session = await this.prisma.booking_session.findUnique({
      where: { id: sessionId },
      select: { student_id: true, tutor_id: true },
    });
    if (!session) {
      throw new NotFoundException('Session not found');
    }
    if (session.student_id !== userId && session.tutor_id !== userId) {
      throw new ForbiddenException('You are not a participant in this session');
    }
  }

  private mapMessage(m: MessageWithSender) {
    return {
      id: m.id.toString(),
      sessionId: m.session_id.toString(),
      senderId: m.sender_id.toString(),
      senderName: m.app_user.name,
      body: m.body,
      createdAt: m.created_at.toISOString(),
    };
  }
}
