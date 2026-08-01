import { Module } from '@nestjs/common';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';
import { SessionMaintenanceService } from './session-maintenance.service';
import { MaintenanceController } from './maintenance.controller';
import { NonProductionGuard } from '../common/non-production.guard';
import { AuthModule } from '../auth/auth.module';
import { EngagementModule } from '../engagement/engagement.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [AuthModule, EngagementModule, NotificationsModule], // AuthModule for JwtAuthGuard; EngagementModule for XP hooks
  controllers: [BookingsController, MaintenanceController],
  providers: [BookingsService, SessionMaintenanceService, NonProductionGuard],
})
export class BookingsModule {}
