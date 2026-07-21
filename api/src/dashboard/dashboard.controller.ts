import { Controller, Get, UseGuards } from '@nestjs/common';
import { DashboardService } from './dashboard.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthUser } from '../auth/types';

@UseGuards(JwtAuthGuard)
@Controller('me')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('dashboard')
  studentDashboard(@CurrentUser() user: AuthUser) {
    return this.dashboard.studentDashboard(user.userId);
  }
}
