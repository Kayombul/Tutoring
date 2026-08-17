import { Module } from '@nestjs/common';
import { SubscriptionsService } from './subscriptions.service';
import { SubscriptionsController } from './subscriptions.controller';
import { MomoWebhookController } from './webhooks.controller';
import { SubscriptionMaintenanceService } from './subscription-maintenance.service';
import { SubscriptionMaintenanceController } from './subscription-maintenance.controller';
import { EntitlementsService } from './entitlements/entitlements.service';
import { PlansController } from './plans.controller';
import { EntitlementsController } from './entitlements/entitlements.controller';
import { MOMO_GATEWAY } from './momo/momo.gateway';
import { MockMomoGateway } from './momo/mock-momo.gateway';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [AuthModule, NotificationsModule], // AuthModule for JwtAuthGuard
  controllers: [
    SubscriptionsController,
    MomoWebhookController,
    SubscriptionMaintenanceController,
    EntitlementsController,
    PlansController,
  ],
  providers: [
    SubscriptionsService,
    SubscriptionMaintenanceService,
    EntitlementsService,
    // Swap MockMomoGateway for a real aggregator adapter (Flutterwave/MoneyUnify/…).
    { provide: MOMO_GATEWAY, useClass: MockMomoGateway },
  ],
  // Exported so feature modules (attachments, tutoring requests, tutor search) can gate on
  // entitlements without duplicating tier logic.
  exports: [EntitlementsService],
})
export class SubscriptionsModule {}
