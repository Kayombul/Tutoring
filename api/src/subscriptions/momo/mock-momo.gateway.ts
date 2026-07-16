import { Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { CollectionRequest, CollectionResult, MomoGateway } from './momo.gateway';

/**
 * Development/test stand-in for a real aggregator. It "accepts" the collection and
 * returns pending — it never auto-confirms. Confirmation is delivered exactly as a real
 * aggregator would: a later POST to /api/webhooks/momo with the returned externalRef.
 * (In tests we make that call ourselves to model the tutor approving the USSD prompt.)
 */
@Injectable()
export class MockMomoGateway implements MomoGateway {
  private readonly logger = new Logger(MockMomoGateway.name);

  initiateCollection(req: CollectionRequest): Promise<CollectionResult> {
    const externalRef = `mock_${req.reference}_${randomBytes(6).toString('hex')}`;
    this.logger.log(
      `Collection requested: ${req.amount} ${req.currency} from ${req.provider}:${req.payerRef} (ref ${externalRef}) — awaiting webhook`,
    );
    return Promise.resolve({ externalRef, status: 'pending' });
  }
}
