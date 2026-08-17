import { Module } from '@nestjs/common';
import { GroupSessionsController } from './group-sessions.controller';
import { GroupSessionsService } from './group-sessions.service';
import { AuthModule } from '../auth/auth.module';
import { StorageModule } from '../storage/storage.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { GroupSessionReminderService } from './group-session-reminder.service';
import { GroupSessionMaintenanceController } from './group-session-maintenance.controller';

@Module({
  imports: [AuthModule, StorageModule, NotificationsModule, SubscriptionsModule], // AuthModule for JwtAuthGuard; StorageModule for attachments
  controllers: [GroupSessionsController, GroupSessionMaintenanceController],
  providers: [GroupSessionsService, GroupSessionReminderService],
  exports: [GroupSessionsService],
})
export class GroupSessionsModule {}
