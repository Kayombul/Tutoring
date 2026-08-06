import { Module } from '@nestjs/common';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [AuthModule, NotificationsModule], // AuthModule for JwtAuthGuard
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
