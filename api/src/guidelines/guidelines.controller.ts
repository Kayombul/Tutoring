import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { GuidelinesService } from './guidelines.service';
import { AcceptGuidelinesDto } from './dto/accept-guidelines.dto';
import { AllowWithoutGuidelines } from './guidelines.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { GUIDELINES_AUDIENCES, GuidelinesAudience, guidelinesFor } from './guidelines.content';
import type { AuthUser } from '../auth/types';

/**
 * Reading and accepting the community guidelines (URGENT_BUGS item 12).
 *
 * Every route here is marked {@link AllowWithoutGuidelines} — a user who has not yet
 * agreed obviously has to be able to read what they are agreeing to and say yes, and
 * gating these would make the gate unsatisfiable.
 */
@Controller()
@AllowWithoutGuidelines()
export class GuidelinesController {
  constructor(private readonly guidelines: GuidelinesService) {}

  /** The documents themselves. Public: these are terms, and terms people cannot read
   *  before signing up are not terms. */
  @Get('guidelines')
  all() {
    return { items: GUIDELINES_AUDIENCES.map((a) => guidelinesFor(a)) };
  }

  @Get('guidelines/:audience')
  one(@Param('audience') audience: string) {
    return guidelinesFor(audience as GuidelinesAudience) ?? null;
  }

  /** What the signed-in user still has to accept before they can use the app. */
  @UseGuards(JwtAuthGuard)
  @Get('me/guidelines/outstanding')
  async outstanding(@CurrentUser() user: AuthUser) {
    const items = await this.guidelines.outstanding(user.userId);
    return {
      // Hydrated with the full document so the gate screen is one round trip, not two.
      items: items.map((i) => guidelinesFor(i.audience)),
    };
  }

  @UseGuards(JwtAuthGuard)
  @Get('me/guidelines')
  async history(@CurrentUser() user: AuthUser) {
    const rows = await this.guidelines.history(user.userId);
    return {
      items: rows.map((r) => ({
        audience: r.audience,
        version: r.version,
        acceptedAt: r.accepted_at.toISOString(),
      })),
    };
  }

  @UseGuards(JwtAuthGuard)
  @Post('me/guidelines/accept')
  @HttpCode(200)
  async accept(@CurrentUser() user: AuthUser, @Body() dto: AcceptGuidelinesDto) {
    await this.guidelines.accept(user.userId, dto.audience, dto.version);
    const remaining = await this.guidelines.outstanding(user.userId);
    // Returns what is left so the client knows whether to close the gate or show the next
    // document, without a follow-up request.
    return { outstanding: remaining.map((r) => r.audience) };
  }
}
