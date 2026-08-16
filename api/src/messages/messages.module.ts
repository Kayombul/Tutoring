import { Module } from '@nestjs/common';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';
import { AuthModule } from '../auth/auth.module';
import { StorageModule } from '../storage/storage.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [AuthModule, StorageModule, NotificationsModule, SubscriptionsModule], // AuthModule for JwtAuthGuard; StorageModule for attachments
  controllers: [MessagesController],
  providers: [MessagesService],
})
export class MessagesModule {}
