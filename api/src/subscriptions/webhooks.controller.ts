import {
  Body,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  Post,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SubscriptionsService } from './subscriptions.service';
import { MomoWebhookDto } from './dto/momo-webhook.dto';

/**
 * Mobile-money aggregator callback (FR-10.2). NOT behind JwtAuthGuard — the caller is the
 * aggregator, authenticated by a shared secret header. A real provider would additionally
 * verify a signature over the raw body; the secret check is the MVP equivalent.
 */
@Controller('webhooks/momo')
export class MomoWebhookController {
  constructor(
    private readonly subscriptions: SubscriptionsService,
    private readonly config: ConfigService,
  ) {}

  @Post()
  @HttpCode(200)
  handle(
    @Headers('x-webhook-secret') secret: string | undefined,
    @Body() dto: MomoWebhookDto,
  ) {
    const expected = this.config.get<string>('MOMO_WEBHOOK_SECRET');
    if (!expected || secret !== expected) {
      throw new ForbiddenException('Invalid webhook secret');
    }
    return this.subscriptions.confirmFromWebhook(dto);
  }
}
