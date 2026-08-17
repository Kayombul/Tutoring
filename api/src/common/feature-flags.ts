import { ConfigService } from '@nestjs/config';

/**
 * Temporary launch-window switches.
 *
 * Both of these exist to get the app in front of users before the new academic year while
 * monetisation and verification staffing are not ready. **Both are meant to be turned back on
 * in December 2026**, and both are deliberately opt-IN so that a deployment which forgets them
 * gets the safe behaviour rather than the permissive one.
 */

/**
 * Is billing live?
 *
 * While false: no trial clock runs out, no subscription expires, no collection is attempted,
 * and tutors stay listed in search regardless of subscription state. Nobody is charged and
 * nobody silently disappears from the marketplace 30 days after signing up — which is exactly
 * what would happen during a user-acquisition push if the trial machinery kept running.
 *
 * Turn on in December when the academic year starts.
 */
export const isBillingEnabled = (config: ConfigService): boolean =>
  config.get<string>('BILLING_ENABLED') === 'true';

/**
 * Auto-approve every new tutor.
 *
 * **This is a real trust-and-safety hole, accepted deliberately and temporarily.** While true,
 * the "verified" badge means only "registered", nobody reviews an ID or a result slip, and a
 * student choosing a tutor is getting no vetting at all. The verification UI and the whole
 * staff review queue are untouched — only the initial state changes — so reverting is one env
 * var, not a rebuild.
 *
 * Opt-in on purpose: a deployment that forgets this variable falls back to real review, which
 * is the failure everyone would rather have.
 */
export const isAutoApproveTutors = (config: ConfigService): boolean =>
  config.get<string>('AUTO_APPROVE_TUTORS') === 'true';
