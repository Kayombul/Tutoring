import { IsEnum } from 'class-validator';
import { plan_tier } from '../../generated/prisma/client';

/** Tiers a user may actually buy. `free` is excluded deliberately: dropping to free is a
 *  cancellation, which has its own endpoint and its own end-of-period semantics. */
export const PURCHASABLE_TIERS = [
  plan_tier.student_plus,
  plan_tier.tutor_standard,
  plan_tier.tutor_pro,
] as const;

export type PurchasableTier = (typeof PURCHASABLE_TIERS)[number];

export class ChangePlanDto {
  @IsEnum(PURCHASABLE_TIERS, {
    message: `tier must be one of: ${PURCHASABLE_TIERS.join(', ')}`,
  })
  tier!: PurchasableTier;
}
