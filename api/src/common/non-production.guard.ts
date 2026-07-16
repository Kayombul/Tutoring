import { CanActivate, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Blocks a route in production. Used to expose operational/test-only endpoints
 * (e.g. the manual maintenance sweep) everywhere except a production deployment.
 */
@Injectable()
export class NonProductionGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(): boolean {
    if (this.config.get<string>('NODE_ENV') === 'production') {
      throw new ForbiddenException('Not available in production');
    }
    return true;
  }
}
