import { Injectable, Logger } from '@nestjs/common';
import { cert, getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import type { PushProvider } from './push.provider';

/**
 * Wraps firebase-admin's multicast send. Constructed from a single env var,
 * FIREBASE_SERVICE_ACCOUNT_JSON — the full service-account JSON as one string, parsed and
 * passed to cert(). One env var, no committed secret file, consistent with this project's
 * env-driven config elsewhere (see documentation/specs/2026-08-01-notifications-design.md).
 */
@Injectable()
export class FcmPushProvider implements PushProvider {
  private readonly logger = new Logger(FcmPushProvider.name);
  private readonly app: App;

  constructor(serviceAccountJson: string) {
    const credential = cert(JSON.parse(serviceAccountJson));
    this.app = getApps().length ? getApp() : initializeApp({ credential });
  }

  async send(
    tokens: string[],
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<{ failedTokens: string[] }> {
    if (tokens.length === 0) return { failedTokens: [] };
    const res = await getMessaging(this.app).sendEachForMulticast({
      tokens,
      notification: { title, body },
      data: data ?? {},
    });
    const failedTokens = res.responses
      .map((r, i) => (r.success ? null : tokens[i]))
      .filter((t): t is string => t != null);
    if (failedTokens.length > 0) {
      this.logger.warn(`${failedTokens.length} token(s) rejected by FCM, will be removed`);
    }
    return { failedTokens };
  }
}
