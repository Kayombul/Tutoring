import { Controller, Get, Param, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthService } from '../auth/auth.service';
import { toBigId } from '../common/ids';

/** Public-facing (any signed-in user, not just self) read access to another account's
 *  avatar — used by tutor cards/detail, session/message counterparties, etc. There is no
 *  equivalent for other account fields (name/phone/email); avatars alone are treated as
 *  public within the app, same as on most social/marketplace apps. */
@UseGuards(JwtAuthGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly auth: AuthService) {}

  @Get(':id/avatar')
  async avatar(@Param('id') id: string, @Res() res: Response): Promise<void> {
    const obj = await this.auth.getAvatar(toBigId(id).toString());
    res.set({
      'Content-Type': obj.contentType,
      'Content-Length': String(obj.body.length),
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(obj.body);
  }
}
