import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

/**
 * ~1h-before reminders for group sessions (one-on-one bookings have no fixed schedule to
 * remind about, so this only applies to group_session). Guarded by reminder_sent_at so a
 * cron ticking every few minutes never re-notifies the same session.
 */
@Injectable()
export class GroupSessionReminderService {
  private readonly logger = new Logger(GroupSessionReminderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async runScheduled(): Promise<void> {
    const sent = await this.sendReminders();
    if (sent > 0) this.logger.log(`sent ${sent} group-session reminder(s)`);
  }

  /** Sessions starting in the next 55-65 minutes that haven't been reminded yet. The 10-minute
   *  window matches the 5-minute cron cadence with margin, so no session is skipped between
   *  ticks. */
  async sendReminders(): Promise<number> {
    const now = new Date();
    const windowStart = new Date(now.getTime() + 55 * 60_000);
    const windowEnd = new Date(now.getTime() + 65 * 60_000);
    const due = await this.prisma.group_session.findMany({
      where: {
        reminder_sent_at: null,
        scheduled_start_at: { gte: windowStart, lte: windowEnd },
      },
      select: {
        id: true,
        title: true,
        tutor_id: true,
        group_session_participant: { select: { student_id: true } },
      },
    });
    for (const gs of due) {
      const recipients = [
        gs.tutor_id.toString(),
        ...gs.group_session_participant.map((p) => p.student_id.toString()),
      ];
      await this.notifications.notifyMany(
        recipients,
        'group_session_reminder',
        'Session starting soon',
        `"${gs.title}" starts in about an hour.`,
        { groupSessionId: gs.id.toString() },
      );
      await this.prisma.group_session.update({
        where: { id: gs.id },
        data: { reminder_sent_at: new Date() },
      });
    }
    return due.length;
  }
}
