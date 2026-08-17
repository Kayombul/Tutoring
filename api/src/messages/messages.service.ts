import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';
import { SendMessageDto } from './dto/send-message.dto';
import { ListMessagesDto } from './dto/list-messages.dto';
import { Prisma } from '../generated/prisma/client';
import { EntitlementsService } from '../subscriptions/entitlements/entitlements.service';
import { MessageAttachmentsService, StoredAttachment } from '../storage/message-attachments.service';
import type { NamedStoredObject } from '../storage/message-attachments.service';
import { NotificationsService } from '../notifications/notifications.service';

const messageInclude = {
  app_user: { select: { id: true, name: true } },
} satisfies Prisma.messageInclude;

type MessageWithSender = Prisma.messageGetPayload<{ include: typeof messageInclude }>;

@Injectable()
export class MessagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly attachments: MessageAttachmentsService,
    private readonly entitlements: EntitlementsService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Post a message to a session thread (FR-5.1). Participants only. Body may be empty
   *  only if an attachment is attached (echoing an upload() result). */
  async sendMessage(userId: string, sessionId: string, dto: SendMessageDto) {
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

    const body = dto.body?.trim() ?? '';
    if (!body && !dto.attachmentKey) {
      throw new BadRequestException('Message must have text or an attachment');
    }

    const message = await this.prisma.message.create({
      data: {
        session_id: sid,
        sender_id: uid,
        body,
        attachment_key: dto.attachmentKey ?? null,
        attachment_name: dto.attachmentName ?? null,
        attachment_mime: dto.attachmentMime ?? null,
        attachment_size: dto.attachmentSize ? Number(dto.attachmentSize) : null,
      },
      include: messageInclude,
    });

    const recipientId = session.student_id === uid ? session.tutor_id : session.student_id;
    await this.notifications.notify(
      recipientId.toString(),
      'message_received',
      'New message',
      body || 'Sent an attachment',
      { sessionId },
    );
    return this.mapMessage(message);
  }

  /** Validate + store a file for this thread; participants only. Returns a key/name/mime/
   *  size the caller echoes back into sendMessage()'s attachment* fields. */
  async uploadAttachment(
    userId: string,
    sessionId: string,
    file?: Express.Multer.File,
  ): Promise<StoredAttachment> {
    const uid = toBigId(userId);
    const sid = toBigId(sessionId, 'sessionId');
    await this.assertParticipant(uid, sid);
    return this.attachments.store(sessionId, file, {
      entitlements: await this.entitlements.resolve(userId),
      senderId: uid,
      thread: { kind: 'session', id: sid },
    });
  }

  /** Stream one message's attachment bytes. Participants only. */
  async getAttachment(userId: string, sessionId: string, messageId: string): Promise<NamedStoredObject> {
    const uid = toBigId(userId);
    const sid = toBigId(sessionId, 'sessionId');
    await this.assertParticipant(uid, sid);

    const message = await this.prisma.message.findUnique({
      where: { id: toBigId(messageId, 'messageId') },
      select: { session_id: true, attachment_key: true, attachment_name: true },
    });
    if (!message || message.session_id !== sid || !message.attachment_key) {
      throw new NotFoundException('Attachment not found');
    }
    return this.attachments.getNamedObject(message.attachment_key, message.attachment_name);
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
      attachment: m.attachment_key
        ? {
            name: m.attachment_name!,
            mime: m.attachment_mime!,
            size: m.attachment_size!,
          }
        : null,
      createdAt: m.created_at.toISOString(),
    };
  }
}
