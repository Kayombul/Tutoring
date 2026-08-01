import { Injectable, Logger } from '@nestjs/common';
import type { PushProvider } from './push.provider';

/**
 * Used until FIREBASE_SERVICE_ACCOUNT_JSON is configured. Logs instead of sending — lets the
 * entire notifications feature (DB rows, in-app tab, all trigger points) work and be tested
 * end-to-end with zero external dependency, the same role LocalDiskStorage/MockMomoGateway
 * play for their respective providers.
 */
@Injectable()
export class NoopPushProvider implements PushProvider {
  private readonly logger = new Logger(NoopPushProvider.name);

  async send(tokens: string[], title: string, body: string): Promise<{ failedTokens: string[] }> {
    this.logger.log(`[noop push] would send "${title}" / "${body}" to ${tokens.length} device(s)`);
    return { failedTokens: [] };
  }
}
