import { momo_provider } from '../../generated/prisma/client';

/**
 * Abstraction over a mobile-money aggregator (MTN/Airtel/Zamtel via e.g. Flutterwave /
 * MoneyUnify). Collections are asynchronous: initiateCollection only *requests* a charge
 * and returns pending — success/failure arrives later on the webhook. Swap MockMomoGateway
 * for a real implementation without touching the subscription logic.
 */
export interface CollectionRequest {
  tutorId: string;
  provider: momo_provider;
  payerRef: string;
  amount: number;
  currency: string;
  /** Our payment_transaction id, echoed back so we can reconcile the webhook. */
  reference: string;
}

export interface CollectionResult {
  externalRef: string;
  status: 'pending';
}

export interface MomoGateway {
  initiateCollection(req: CollectionRequest): Promise<CollectionResult>;
}

export const MOMO_GATEWAY = Symbol('MOMO_GATEWAY');
