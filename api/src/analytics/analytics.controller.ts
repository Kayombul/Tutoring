import { Controller, ForbiddenException, Get, Query, UseGuards } from '@nestjs/common';
import { AnalyticsService } from './analytics.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AnalyticsRangeDto } from './dto/analytics-range.dto';
import { toBigId } from '../common/ids';
import type { AuthUser } from '../auth/types';

@UseGuards(JwtAuthGuard)
@Controller('me')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  // GET /api/me/tutor-analytics?range=7d|30d|90d|all
  @Get('tutor-analytics')
  getMyAnalytics(@CurrentUser() user: AuthUser, @Query() dto: AnalyticsRangeDto) {
    if (!user.isTutor) {
      throw new ForbiddenException('Only tutors have analytics');
    }
    return this.analytics.getTutorAnalytics(toBigId(user.userId), dto.range);
  }
}
