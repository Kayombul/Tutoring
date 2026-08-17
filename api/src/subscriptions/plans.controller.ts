import { Body, Controller, Delete, Get, Post, UseGuards } from '@nestjs/common';
import { SubscriptionsService } from './subscriptions.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { ChangePlanDto } from './dto/change-plan.dto';
import type { AuthUser } from '../auth/types';

/**
 * Plan selection for BOTH roles.
 *
 * Separate from SubscriptionsController, which is the tutor billing screen and 404s anyone
 * without a tutor_profile. These routes are open to every authenticated user because students
 * can now hold a subscription too — that was the whole point of the re-key in migration 0026.
 */
@UseGuards(JwtAuthGuard)
@Controller()
export class PlansController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  /** What this account may buy, with prices and what each tier grants. */
  @Get('subscriptions/plans')
  listPlans(@CurrentUser() user: AuthUser) {
    return this.subscriptions.listPlans(user.userId);
  }

  /** The caller's current plan, in a shape a student can read. */
  @Get('me/plan')
  getPlan(@CurrentUser() user: AuthUser) {
    return this.subscriptions.getPlanState(user.userId);
  }

  /** Subscribe, upgrade or downgrade. */
  @Post('me/plan')
  changePlan(@CurrentUser() user: AuthUser, @Body() dto: ChangePlanDto) {
    return this.subscriptions.changePlan(user.userId, dto);
  }

  /** Stop renewing. Access continues to period end — see cancelPlan. */
  @Delete('me/plan')
  cancelPlan(@CurrentUser() user: AuthUser) {
    return this.subscriptions.cancelPlan(user.userId);
  }
}
