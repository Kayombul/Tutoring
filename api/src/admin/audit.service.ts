import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { admin_action_type, Prisma } from '../generated/prisma/client';

/**
 * Writes the admin_action audit trail (FR-9.7). log() returns a composable PrismaPromise
 * so callers can persist the audit row in the same transaction as the action it records.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  log(
    action: admin_action_type,
    opts: {
      staffId: string;
      targetUser?: bigint | null;
      targetSession?: bigint | null;
      detail?: Prisma.InputJsonValue;
    },
  ): Prisma.PrismaPromise<unknown> {
    return this.prisma.admin_action.create({
      data: {
        staff_id: BigInt(opts.staffId),
        action,
        target_user: opts.targetUser ?? null,
        target_session: opts.targetSession ?? null,
        detail: opts.detail,
      },
    });
  }
}
