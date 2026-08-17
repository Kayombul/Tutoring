import { Module } from '@nestjs/common';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { TutorsController } from './tutors.controller';
import { TutorsService } from './tutors.service';
import { AuthModule } from '../auth/auth.module';
import { AnalyticsModule } from '../analytics/analytics.module';

@Module({
  imports: [AuthModule, AnalyticsModule, SubscriptionsModule], // AuthModule for JwtAuthGuard, AnalyticsModule for view tracking
  controllers: [TutorsController],
  providers: [TutorsService],
  exports: [TutorsService],
})
export class TutorsModule {}
