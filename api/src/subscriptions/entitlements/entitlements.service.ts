import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { plan_tier, subscription_status } from '../../generated/prisma/client';
import { ConfigService } from '@nestjs/config';
import { toBigId } from '../../common/ids';
import { isBillingEnabled } from '../../common/feature-flags';
import { ATTACHMENT_MIME_SUPERSET } from '../../storage/attachment-mime';

/** What a user on a given tier is allowed to do. Resolved per request from their
 *  subscription row — never inferred from role, and never hardcoded in a feature service. */
export interface Entitlements {
  tier: plan_tier;
  attachmentMaxBytes: number;
  attachmentMimeAllowlist: readonly string[];
  /** null = unmetered. */
  attachmentsPerThreadPerDay: number | null;
  /** Attach files to a tutoring request brief. Paid-only, and gating it takes nothing away:
   *  request attachments did not exist before this feature, so no free user loses a
   *  capability they had. Chat attachments are the opposite case and stay partly free. */
  canAttachToRequests: boolean;
  canPreviewRequestAttachments: boolean;
  canUseAdvancedRequestFilters: boolean;
  hasProBadge: boolean;
}

/** The boolean permissions `assertCan` can be asked about. */
export type Capability =
  | 'canAttachToRequests'
  | 'canPreviewRequestAttachments'
  | 'canUseAdvancedRequestFilters';

const MIB = 1024 * 1024;

/** What a free account may attach: a photo of a problem or a small PDF — the common case —
 *  without the Office formats or the large files. Attachments were free for everyone before
 *  tiers existed (URGENT_BUGS item 7 fixed them days earlier), so this deliberately keeps the
 *  everyday path working rather than taking the feature away. */
const FREE_ATTACHMENT_MIMES: readonly string[] = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'text/plain',
];

/**
 * The tier table. **This is the file to edit when the numbers change** — every gate in the
 * codebase reads them from here, so nothing else needs touching.
 *
 * The free row's limits are a proposal, not a settled decision (see the design doc): too tight
 * and the pilot feels worse than it did before tiers landed, too loose and Student+ has nothing
 * to sell. Expect to revisit these once there is real usage data.
 *
 * Tutors are not sold attachment limits at all: a tutor paying K69 whose replies were metered
 * would be absurd, so both tutor tiers get the full attachment behaviour and differ only in the
 * professional tools below.
 */
export const TIER_ENTITLEMENTS: Record<plan_tier, Omit<Entitlements, 'tier'>> = {
  [plan_tier.free]: {
    attachmentMaxBytes: 2 * MIB,
    attachmentMimeAllowlist: FREE_ATTACHMENT_MIMES,
    attachmentsPerThreadPerDay: 5,
    canAttachToRequests: false,
    canPreviewRequestAttachments: false,
    canUseAdvancedRequestFilters: false,
    hasProBadge: false,
  },
  [plan_tier.student_plus]: {
    attachmentMaxBytes: 15 * MIB,
    attachmentMimeAllowlist: ATTACHMENT_MIME_SUPERSET,
    attachmentsPerThreadPerDay: null,
    canAttachToRequests: true,
    canPreviewRequestAttachments: false,
    canUseAdvancedRequestFilters: false,
    hasProBadge: false,
  },
  [plan_tier.tutor_standard]: {
    attachmentMaxBytes: 15 * MIB,
    attachmentMimeAllowlist: ATTACHMENT_MIME_SUPERSET,
    attachmentsPerThreadPerDay: null,
    canAttachToRequests: true,
    canPreviewRequestAttachments: false,
    canUseAdvancedRequestFilters: false,
    hasProBadge: false,
  },
  [plan_tier.tutor_pro]: {
    attachmentMaxBytes: 15 * MIB,
    attachmentMimeAllowlist: ATTACHMENT_MIME_SUPERSET,
    attachmentsPerThreadPerDay: null,
    canAttachToRequests: true,
    canPreviewRequestAttachments: true,
    canUseAdvancedRequestFilters: true,
    hasProBadge: true,
  },
};

/** The lowest tier that grants each capability — used only to tell a refused caller what they
 *  would need, so the client can name the right tier in its upgrade prompt. */
const CAPABILITY_MIN_TIER: Record<Capability, plan_tier> = {
  canAttachToRequests: plan_tier.student_plus,
  canPreviewRequestAttachments: plan_tier.tutor_pro,
  canUseAdvancedRequestFilters: plan_tier.tutor_pro,
};

/**
 * Statuses under which the row's plan is actually in force.
 *
 * `grace` counts. Mobile money cannot silently auto-charge — every renewal needs the payer to
 * approve a USSD PIN prompt, which they routinely miss — so grace is the normal path after a
 * missed prompt, not an exception. Revoking features mid-grace would defeat the window's
 * entire purpose.
 */
export const ENTITLING_STATUSES: readonly subscription_status[] = [
  subscription_status.active,
  subscription_status.trial,
  subscription_status.grace,
];

/**
 * What everyone gets while billing is switched off (see feature-flags.ts).
 *
 * Full attachment behaviour, no professional tools. Deliberately NOT the `free` row: gating
 * uploads during a user-acquisition push would make the app feel worse than it did the week
 * before, which is the opposite of the point. The Pro-only flags stay false so the badge and
 * the request-attachment preview keep meaning something when billing comes back.
 */
const LAUNCH_WINDOW_ENTITLEMENTS: Omit<Entitlements, 'tier'> = {
  ...TIER_ENTITLEMENTS[plan_tier.tutor_standard],
  canPreviewRequestAttachments: false,
  canUseAdvancedRequestFilters: false,
  hasProBadge: false,
};

@Injectable()
export class EntitlementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** Resolve a user's entitlements. Never throws for a missing subscription — an account with
   *  no row is simply `free`, which is the majority of users and not an error. */
  async resolve(userId: string): Promise<Entitlements> {
    // Billing off: everyone is on `free` and nothing is metered. No lookup needed, and no
    // subscription row can accidentally grant or withhold anything in the meantime.
    if (!isBillingEnabled(this.config)) {
      return { tier: plan_tier.free, ...LAUNCH_WINDOW_ENTITLEMENTS };
    }

    const sub = await this.prisma.subscription.findUnique({
      where: { user_id: toBigId(userId) },
      select: { plan: true, status: true },
    });

    const tier =
      sub && ENTITLING_STATUSES.includes(sub.status) ? sub.plan : plan_tier.free;

    return { tier, ...TIER_ENTITLEMENTS[tier] };
  }

  /**
   * Throw unless the user holds `capability`.
   *
   * The thrown body carries a machine-readable `code` and the tier that would grant it, so the
   * client can offer a specific upgrade at the point of refusal instead of showing a generic
   * failure. A refusal the user cannot act on is just a broken feature.
   */
  async assertCan(userId: string, capability: Capability): Promise<Entitlements> {
    const ent = await this.resolve(userId);
    if (!ent[capability]) {
      throw new ForbiddenException({
        code: 'ENTITLEMENT_REQUIRED',
        capability,
        currentTier: ent.tier,
        requiredTier: CAPABILITY_MIN_TIER[capability],
        message: 'Your plan does not include this feature.',
      });
    }
    return ent;
  }
}
