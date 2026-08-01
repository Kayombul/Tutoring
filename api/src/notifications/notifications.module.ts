import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { PUSH_PROVIDER } from './push/push.provider';
import { NoopPushProvider } from './push/noop-push.provider';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule], // for JwtAuthGuard
  controllers: [NotificationsController],
  providers: [NotificationsService, { provide: PUSH_PROVIDER, useClass: NoopPushProvider }],
  exports: [NotificationsService],
})
export class NotificationsModule {}
