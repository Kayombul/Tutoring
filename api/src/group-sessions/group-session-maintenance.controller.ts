import { Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { GroupSessionReminderService } from './group-session-reminder.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { NonProductionGuard } from '../common/non-production.guard';

/**
 * Manual trigger for the group-session reminder sweep. Disabled in production (the cron runs
 * it there); available in dev/test so the reminder can be exercised without waiting on the
 * clock — mirrors bookings/maintenance.controller.ts's session-sweep trigger.
 */
@UseGuards(JwtAuthGuard, NonProductionGuard)
@Controller('maintenance')
export class GroupSessionMaintenanceController {
  constructor(private readonly reminders: GroupSessionReminderService) {}

  @Post('group-session-reminder-sweep')
  @HttpCode(200)
  runSweep() {
    return this.reminders.sendReminders();
  }
}
