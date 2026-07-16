import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma, xp_bucket, xp_event_type } from '../generated/prisma/client';

// Placeholder point values — the exact numbers, caps and decay are Phase-2 tuning
// parameters (see PeerTute_Engagement.md §7). What ships in the MVP is the append-only
// ledger so no history is lost before the leaderboard/leagues UI exists.
const POINTS = {
  reviewLeft: 5, // cosmetic
  reviewReceivedHigh: 10, // eligible (4–5★)
  sessionCompletedPaid: 20, // eligible (both parties)
} as const;

/**
 * Writes to the append-only xp_event ledger (FR-8.1). Everything else — levels,
 * leagues, streaks, the capped search boost — is COMPUTED from this ledger in Phase 2.
 *
 * XP is bucketed: only 'eligible' XP may ever feed the search boost, and it comes only
 * from genuine, completed, payment-acknowledged (non-stalled) sessions. Callers gate on
 * that before asking for eligible XP; 'cosmetic' XP is unrestricted (FR-8.2 / FR-8.5).
 *
 * Methods return composable PrismaPromises so callers can include them in the same
 * transaction as the action that earned the XP.
 */
@Injectable()
export class EngagementService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * XP for a review left on a *closed* (both-payment-acked) session:
   *  - author earns cosmetic XP for participating in the trust loop
   *  - a 4–5★ target earns eligible XP (quality signal)
   * Caller must ensure the session is closed so the eligible bucket stays clean.
   */
  reviewXpOperations(input: {
    authorId: bigint;
    targetId: bigint;
    sessionId: bigint;
    rating: number;
  }): Prisma.PrismaPromise<unknown>[] {
    const ops: Prisma.PrismaPromise<unknown>[] = [
      this.prisma.xp_event.create({
        data: {
          user_id: input.authorId,
          session_id: input.sessionId,
          type: xp_event_type.review_left,
          bucket: xp_bucket.cosmetic,
          points: POINTS.reviewLeft,
        },
      }),
    ];
    if (input.rating >= 4) {
      ops.push(
        this.prisma.xp_event.create({
          data: {
            user_id: input.targetId,
            session_id: input.sessionId,
            type: xp_event_type.review_received_high,
            bucket: xp_bucket.eligible,
            points: POINTS.reviewReceivedHigh,
          },
        }),
      );
    }
    return ops;
  }

  /**
   * XP for a genuine, completed, both-payment-acknowledged session at the moment it
   * transitions to `closed` (FR-8.1). BOTH participants earn *eligible* XP — this is the
   * canonical proof-of-real-tutoring event, so it feeds the search boost in Phase 2.
   * The caller (BookingsService.acknowledgePayment) invokes this ONLY on the closing ack,
   * within the same transaction as the status flip, so the ledger write is atomic with the
   * close and can never double-fire (the second ack is the sole path to `closed`).
   */
  sessionCompletedPaidXpOperations(input: {
    studentId: bigint;
    tutorId: bigint;
    sessionId: bigint;
  }): Prisma.PrismaPromise<unknown>[] {
    return [input.studentId, input.tutorId].map((userId) =>
      this.prisma.xp_event.create({
        data: {
          user_id: userId,
          session_id: input.sessionId,
          type: xp_event_type.session_completed_paid,
          bucket: xp_bucket.eligible,
          points: POINTS.sessionCompletedPaid,
        },
      }),
    );
  }
}
