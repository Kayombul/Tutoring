import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';
import {
  GUIDELINES_AUDIENCES,
  GuidelinesAudience,
  guidelinesFor,
} from './guidelines.content';

export interface OutstandingGuidelines {
  audience: GuidelinesAudience;
  version: string;
}

/**
 * Which guidelines a user still owes, and recording that they agreed (URGENT_BUGS item 12).
 *
 * Two gates, decided by what the account *is*, not by what it has done:
 *  - every account owes the student/user guidelines;
 *  - an account with `is_tutor` additionally owes the tutor guidelines.
 *
 * That means becoming a tutor automatically raises a new gate on the next request, which
 * is exactly the "pops up once, after becoming a tutor" behaviour, without needing a
 * separate trigger at the point of tutor registration.
 */
@Injectable()
export class GuidelinesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Documents this user has not yet accepted at their current version. */
  async outstanding(userId: string): Promise<OutstandingGuidelines[]> {
    const uid = toBigId(userId);
    const [user, accepted] = await Promise.all([
      this.prisma.app_user.findUnique({ where: { id: uid }, select: { is_tutor: true } }),
      this.prisma.guidelines_acceptance.findMany({
        where: { user_id: uid },
        select: { audience: true, version: true },
      }),
    ]);
    if (!user) return [];

    const required: GuidelinesAudience[] = user.is_tutor ? ['student', 'tutor'] : ['student'];
    const has = new Set(accepted.map((a) => `${a.audience}@${a.version}`));

    return required
      .map((audience) => ({ audience, version: guidelinesFor(audience).version }))
      .filter((d) => !has.has(`${d.audience}@${d.version}`));
  }

  /** True when the user owes nothing — the check the gate guard makes. */
  async hasAcceptedAll(userId: string): Promise<boolean> {
    return (await this.outstanding(userId)).length === 0;
  }

  /**
   * Records agreement. Idempotent: re-accepting the same version is a no-op rather than an
   * error, because a retried request after a dropped response must not fail.
   *
   * The version is validated against the current document rather than trusted. A client
   * that could post an arbitrary version string could satisfy the gate by claiming to have
   * accepted a version that does not exist.
   */
  async accept(userId: string, audience: string, version: string): Promise<void> {
    if (!GUIDELINES_AUDIENCES.includes(audience as GuidelinesAudience)) {
      throw new BadRequestException(`Unknown guidelines audience: ${audience}`);
    }
    const doc = guidelinesFor(audience as GuidelinesAudience);
    if (version !== doc.version) {
      throw new BadRequestException(
        `Those guidelines are out of date — the current version is ${doc.version}`,
      );
    }
    await this.prisma.guidelines_acceptance.upsert({
      where: {
        user_id_audience_version: { user_id: toBigId(userId), audience, version },
      },
      create: { user_id: toBigId(userId), audience, version },
      update: {},
    });
  }

  /**
   * Every guideline version this user has ever agreed to, newest first. Used by the ban
   * notice (item 13) to cite the document they actually signed up to, and available to
   * staff as the record of what was agreed and when.
   */
  async history(userId: string) {
    return this.prisma.guidelines_acceptance.findMany({
      where: { user_id: toBigId(userId) },
      orderBy: { accepted_at: 'desc' },
      select: { audience: true, version: true, accepted_at: true },
    });
  }
}
