import { Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { SessionMaintenanceService } from './session-maintenance.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { NonProductionGuard } from '../common/non-production.guard';

/**
 * Manual trigger for the session maintenance sweep. Disabled in production
 * (the cron runs it there); available in dev/test so the timeout-driven
 * transitions can be exercised without waiting hours.
 */
@UseGuards(JwtAuthGuard, NonProductionGuard)
@Controller('maintenance')
export class MaintenanceController {
  constructor(private readonly maintenance: SessionMaintenanceService) {}

  @Post('session-sweep')
  @HttpCode(200)
  runSweep() {
    return this.maintenance.runAll();
  }
}
