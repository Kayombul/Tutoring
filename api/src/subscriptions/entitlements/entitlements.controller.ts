import { Controller, Get, UseGuards } from '@nestjs/common';
import { EntitlementsService } from './entitlements.service';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { CurrentUser } from '../../auth/current-user.decorator';
import type { AuthUser } from '../../auth/types';

/**
 * The client renders every gate from this endpoint rather than checking a tier name itself.
 * That keeps the limits movable without an app release — the numbers live in one table on the
 * server, and a build from six months ago still gates correctly.
 *
 * Open to every authenticated user, not just subscribers: an account with no subscription is
 * `free`, which is a real answer, not an error.
 */
@UseGuards(JwtAuthGuard)
@Controller('me')
export class EntitlementsController {
  constructor(private readonly entitlements: EntitlementsService) {}

  @Get('entitlements')
  get(@CurrentUser() user: AuthUser) {
    return this.entitlements.resolve(user.userId);
  }
}
