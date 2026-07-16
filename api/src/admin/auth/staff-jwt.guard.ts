import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { StaffContext, StaffJwtPayload } from './staff-types';

/** Verifies a STAFF bearer token (separate secret from user tokens) and attaches StaffContext. */
@Injectable()
export class StaffJwtGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & { staff?: StaffContext }>();
    const header = req.headers['authorization'];
    if (!header || !header.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing bearer token');
    }
    try {
      const payload = await this.jwt.verifyAsync<StaffJwtPayload>(header.slice(7).trim(), {
        secret: this.config.get<string>('JWT_STAFF_ACCESS_SECRET'),
      });
      if (payload.type !== 'staff') {
        throw new UnauthorizedException('Not a staff token');
      }
      req.staff = { staffId: payload.sub, role: payload.role };
      return true;
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
  }
}
