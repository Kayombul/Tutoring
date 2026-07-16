import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { SubscriptionsService } from './subscriptions.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { SetPaymentMethodDto } from './dto/set-payment-method.dto';
import { ToggleAutoRenewDto } from './dto/toggle-auto-renew.dto';
import type { AuthUser } from '../auth/types';

class PaymentsQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page: number = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize: number = 20;
}

/** Tutor subscription screen (FR-7.6). Tutors only — non-tutors get 404 from the service. */
@UseGuards(JwtAuthGuard)
@Controller('me/subscription')
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Get()
  get(@CurrentUser() user: AuthUser) {
    return this.subscriptions.getSubscription(user.userId);
  }

  @Put('payment-method')
  setPaymentMethod(@CurrentUser() user: AuthUser, @Body() dto: SetPaymentMethodDto) {
    return this.subscriptions.setPaymentMethod(user.userId, dto);
  }

  @Post('pay')
  @HttpCode(202) // accepted — a collection was requested; confirmation arrives async
  pay(@CurrentUser() user: AuthUser) {
    return this.subscriptions.pay(user.userId);
  }

  @Put('auto-renew')
  setAutoRenew(@CurrentUser() user: AuthUser, @Body() dto: ToggleAutoRenewDto) {
    return this.subscriptions.setAutoRenew(user.userId, dto.autoRenew);
  }

  @Get('payments')
  payments(@CurrentUser() user: AuthUser, @Query() dto: PaymentsQueryDto) {
    return this.subscriptions.listPayments(user.userId, dto.page, dto.pageSize);
  }
}
