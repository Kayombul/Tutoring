import { Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { SubscriptionMaintenanceService } from './subscription-maintenance.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { NonProductionGuard } from '../common/non-production.guard';

/**
 * Manual trigger for the subscription sweep (renewals + grace lapses). Disabled in
 * production, where the daily cron runs it; available in dev/test so the day-scale
 * transitions can be exercised without waiting.
 */
@UseGuards(JwtAuthGuard, NonProductionGuard)
@Controller('maintenance')
export class SubscriptionMaintenanceController {
  constructor(private readonly maintenance: SubscriptionMaintenanceService) {}

  @Post('subscription-sweep')
  @HttpCode(200)
  runSweep() {
    return this.maintenance.runAll();
  }
}
