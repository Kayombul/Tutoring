import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';
import { ListNotificationsDto } from './dto/list-notifications.dto';
import { RegisterDeviceTokenDto } from './dto/register-device-token.dto';
import { PUSH_PROVIDER } from './push/push.provider';
import type { PushProvider } from './push/push.provider';
import type { NotificationType } from './notification-types';

interface NotificationRow {
  id: bigint;
  type: string;
  title: string;
  body: string;
  data: unknown;
  read_at: Date | null;
  created_at: Date;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PUSH_PROVIDER) private readonly push: PushProvider,
  ) {}

  /**
   * The single entry point every other service calls to raise a notification. The in-app row
   * is awaited (must persist reliably); the push send is fire-and-forget and never allowed to
   * break the caller's transaction — a Firebase outage, or push simply not being configured
   * yet, must never stop a booking accept/decline or any other business action from
   * succeeding.
   */
  async notify(
    userId: string,
    type: NotificationType,
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<void> {
    const uid = toBigId(userId);
    await this.prisma.notification.create({
      data: { user_id: uid, type, title, body, data: data ?? undefined },
    });
    // The push payload includes `type` (unlike the stored `data` column, which already has
    // its own `type` field) so a tapped system notification can route the same way an
    // in-app row tap does — data alone is ambiguous (e.g. message_received and
    // review_received both only carry a sessionId key).
    void this.sendPushBestEffort(uid, title, body, { ...(data ?? {}), type });
  }

  /** Same as notify(), for events with more than one recipient. Never include the actor. */
  async notifyMany(
    userIds: string[],
    type: NotificationType,
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<void> {
    await Promise.all(userIds.map((id) => this.notify(id, type, title, body, data)));
  }

  async list(userId: string, dto: ListNotificationsDto) {
    const uid = toBigId(userId);
    const [total, unreadCount, rows] = await this.prisma.$transaction([
      this.prisma.notification.count({ where: { user_id: uid } }),
      this.prisma.notification.count({ where: { user_id: uid, read_at: null } }),
      this.prisma.notification.findMany({
        where: { user_id: uid },
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        skip: (dto.page - 1) * dto.pageSize,
        take: dto.pageSize,
      }),
    ]);
    return {
      items: rows.map((n: NotificationRow) => this.mapNotification(n)),
      page: dto.page,
      pageSize: dto.pageSize,
      total,
      unreadCount,
    };
  }

  async unreadCount(userId: string) {
    const count = await this.prisma.notification.count({
      where: { user_id: toBigId(userId), read_at: null },
    });
    return { count };
  }

  /** Idempotent: the where clause makes marking an already-read (or someone else's) id a
   *  zero-row no-op rather than an error. */
  async markRead(userId: string, id: string) {
    await this.prisma.notification.updateMany({
      where: { id: toBigId(id, 'id'), user_id: toBigId(userId), read_at: null },
      data: { read_at: new Date() },
    });
    return { id, read: true };
  }

  async markAllRead(userId: string) {
    const res = await this.prisma.notification.updateMany({
      where: { user_id: toBigId(userId), read_at: null },
      data: { read_at: new Date() },
    });
    return { updated: res.count };
  }

  async registerDeviceToken(userId: string, dto: RegisterDeviceTokenDto) {
    await this.prisma.device_token.upsert({
      where: { token: dto.token },
      create: { token: dto.token, user_id: toBigId(userId), platform: dto.platform },
      update: { user_id: toBigId(userId), platform: dto.platform, last_seen_at: new Date() },
    });
    return { registered: true };
  }

  async unregisterDeviceToken(token: string) {
    await this.prisma.device_token.deleteMany({ where: { token } });
    return { unregistered: true };
  }

  private async sendPushBestEffort(
    userId: bigint,
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<void> {
    try {
      const tokens = await this.prisma.device_token.findMany({
        where: { user_id: userId },
        select: { token: true },
      });
      if (tokens.length === 0) return;
      const { failedTokens } = await this.push.send(
        tokens.map((t) => t.token),
        title,
        body,
        data,
      );
      if (failedTokens.length > 0) {
        await this.prisma.device_token.deleteMany({ where: { token: { in: failedTokens } } });
      }
    } catch (err) {
      this.logger.warn(`Push send failed for user ${userId}: ${(err as Error).message}`);
    }
  }

  private mapNotification(n: NotificationRow) {
    return {
      id: n.id.toString(),
      type: n.type,
      title: n.title,
      body: n.body,
      data: (n.data as Record<string, string> | null) ?? null,
      read: n.read_at != null,
      createdAt: n.created_at.toISOString(),
    };
  }
}
