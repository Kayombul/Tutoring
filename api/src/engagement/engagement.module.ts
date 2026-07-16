import { Module } from '@nestjs/common';
import { EngagementService } from './engagement.service';

/**
 * Engagement/XP write hooks. The UI (levels, leagues, badges) is Phase 2; this module
 * ships the ledger writes so history is captured from day one. Exported for feature
 * modules (reviews now; bookings later) to record XP within their own transactions.
 */
@Module({
  providers: [EngagementService],
  exports: [EngagementService],
})
export class EngagementModule {}
