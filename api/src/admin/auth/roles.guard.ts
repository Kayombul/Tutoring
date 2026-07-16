import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { staff_role } from '../../generated/prisma/client';
import { ROLES_KEY } from './roles.decorator';
import { StaffContext } from './staff-types';

/** Enforces @Roles(...). Must run after StaffJwtGuard (which sets req.staff). */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<staff_role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) {
      return true;
    }
    const req = context.switchToHttp().getRequest<Request & { staff?: StaffContext }>();
    if (!req.staff || !required.includes(req.staff.role)) {
      throw new ForbiddenException('Insufficient staff role');
    }
    return true;
  }
}
