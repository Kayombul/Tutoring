import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GuidelinesService } from './guidelines.service';
import type { AuthUser } from '../auth/types';

/** Marks a route reachable before the guidelines have been accepted. */
export const SKIP_GUIDELINES_GATE = 'skipGuidelinesGate';
export const AllowWithoutGuidelines = () => SetMetadata(SKIP_GUIDELINES_GATE, true);

/**
 * Server-side half of the guidelines gate (URGENT_BUGS item 12).
 *
 * Item 12 is explicit that a user who has not agreed "cannot proceed, no matter how long
 * they wait or what they try — there must be no way around the gate". A gate that only
 * exists in the Flutter UI is not that: the API is a public HTTP endpoint and a valid
 * access token is all it takes to skip the screen entirely. This guard is what makes the
 * requirement true rather than merely displayed.
 *
 * It is deny-by-default and applied globally, so a new controller is gated the moment it
 * is written. Escaping it requires deliberately marking a route with
 * {@link AllowWithoutGuidelines}, which is a visible decision in a code review rather than
 * an omission nobody notices.
 *
 * Routes that must stay open, and why:
 *  - anything unauthenticated — there is no user to check;
 *  - the guidelines endpoints themselves, or the gate could never be satisfied;
 *  - reading and updating your own account, so a gated user can still see who they are
 *    signed in as, and log out.
 *
 * Rejections carry `code: 'guidelines_required'` so the client can route to the gate
 * instead of showing a bare "Forbidden", which would be indistinguishable from a
 * permissions bug.
 */
@Injectable()
export class GuidelinesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly guidelines: GuidelinesService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_GUIDELINES_GATE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip) return true;

    const request = context.switchToHttp().getRequest<{ user?: AuthUser }>();
    const user = request.user;
    // No authenticated user means either a public route or one JwtAuthGuard will reject on
    // its own. Either way there is nothing here to gate.
    if (!user?.userId) return true;

    if (await this.guidelines.hasAcceptedAll(user.userId)) return true;

    throw new ForbiddenException({
      statusCode: 403,
      code: 'guidelines_required',
      message: 'You need to accept the PeerTute guidelines before you can continue.',
    });
  }
}
