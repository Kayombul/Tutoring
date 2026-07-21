import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { AuthModule } from '../auth/auth.module';
import { TutorsModule } from '../tutors/tutors.module';
import { GroupSessionsModule } from '../group-sessions/group-sessions.module';

@Module({
  imports: [AuthModule, TutorsModule, GroupSessionsModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
