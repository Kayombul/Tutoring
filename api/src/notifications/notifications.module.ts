import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { PUSH_PROVIDER } from './push/push.provider';
import { FcmPushProvider } from './push/fcm-push.provider';
import { NoopPushProvider } from './push/noop-push.provider';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule, ConfigModule], // AuthModule for JwtAuthGuard
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    {
      provide: PUSH_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const json = config.get<string>('FIREBASE_SERVICE_ACCOUNT_JSON');
        return json ? new FcmPushProvider(json) : new NoopPushProvider();
      },
    },
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
