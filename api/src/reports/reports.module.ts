import { Module } from '@nestjs/common';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { BanNoticeService } from './ban-notice.service';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [AuthModule, NotificationsModule], // AuthModule for JwtAuthGuard
  controllers: [ReportsController],
  // BanNoticeService is exported so the admin module's two manual ban paths raise the same
  // notice as the automatic one — a ban explained only when a threshold happened to trip
  // it would be the same gap item 13 was filed about.
  providers: [ReportsService, BanNoticeService],
  exports: [BanNoticeService],
})
export class ReportsModule {}
