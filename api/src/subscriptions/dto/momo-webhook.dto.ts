import { IsEnum, IsOptional, IsString } from 'class-validator';
import { payment_status } from '../../generated/prisma/client';

/**
 * Aggregator → PeerTute callback. A real provider sends its own payload + signature;
 * this is the normalised shape the webhook controller maps onto. Guarded by a shared
 * secret header (MOMO_WEBHOOK_SECRET).
 */
export class MomoWebhookDto {
  @IsString()
  externalRef!: string;

  @IsEnum(payment_status)
  status!: payment_status; // 'successful' | 'failed' | 'cancelled' (pending is a no-op)

  @IsOptional()
  @IsString()
  failureReason?: string;
}
