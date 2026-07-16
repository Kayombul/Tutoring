import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import { PrismaService } from '../../prisma/prisma.service';
import { staff_role } from '../../generated/prisma/client';

/**
 * Bootstraps the first admin so the admin app is reachable on a fresh database. Runs
 * only when the staff table is empty and STAFF_BOOTSTRAP_EMAIL/PASSWORD are set. In
 * production, set real values (and change the password after first login) or remove them.
 */
@Injectable()
export class StaffBootstrapService implements OnModuleInit {
  private readonly logger = new Logger(StaffBootstrapService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async onModuleInit(): Promise<void> {
    const email = this.config.get<string>('STAFF_BOOTSTRAP_EMAIL');
    const password = this.config.get<string>('STAFF_BOOTSTRAP_PASSWORD');
    if (!email || !password) {
      return;
    }
    const count = await this.prisma.staff_user.count();
    if (count > 0) {
      return;
    }
    await this.prisma.staff_user.create({
      data: {
        name: 'Bootstrap Admin',
        email,
        password_hash: await argon2.hash(password),
        role: staff_role.admin,
      },
    });
    this.logger.warn(`Bootstrapped initial admin staff: ${email} — change the password after first login.`);
  }
}
