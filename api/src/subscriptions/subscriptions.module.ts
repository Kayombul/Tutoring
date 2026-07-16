import { Module } from '@nestjs/common';
import { SubscriptionsService } from './subscriptions.service';
import { SubscriptionsController } from './subscriptions.controller';
import { MomoWebhookController } from './webhooks.controller';
import { SubscriptionMaintenanceService } from './subscription-maintenance.service';
import { SubscriptionMaintenanceController } from './subscription-maintenance.controller';
import { MOMO_GATEWAY } from './momo/momo.gateway';
import { MockMomoGateway } from './momo/mock-momo.gateway';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule], // for JwtAuthGuard
  controllers: [
    SubscriptionsController,
    MomoWebhookController,
    SubscriptionMaintenanceController,
  ],
  providers: [
    SubscriptionsService,
    SubscriptionMaintenanceService,
    // Swap MockMomoGateway for a real aggregator adapter (Flutterwave/MoneyUnify/…).
    { provide: MOMO_GATEWAY, useClass: MockMomoGateway },
  ],
})
export class SubscriptionsModule {}
