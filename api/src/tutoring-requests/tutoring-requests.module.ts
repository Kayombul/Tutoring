import { Module } from '@nestjs/common';
import { TutoringRequestsController } from './tutoring-requests.controller';
import { TutoringRequestsService } from './tutoring-requests.service';
import { AuthModule } from '../auth/auth.module';
import { StorageModule } from '../storage/storage.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [AuthModule, StorageModule, NotificationsModule, SubscriptionsModule], // AuthModule for JwtAuthGuard; StorageModule for attachments
  controllers: [TutoringRequestsController],
  providers: [TutoringRequestsService],
  exports: [TutoringRequestsService],
})
export class TutoringRequestsModule {}
