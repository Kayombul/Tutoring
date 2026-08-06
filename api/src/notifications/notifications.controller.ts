import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { ListNotificationsDto } from './dto/list-notifications.dto';
import { RegisterDeviceTokenDto } from './dto/register-device-token.dto';
import type { AuthUser } from '../auth/types';
import { AllowWithoutGuidelines } from '../guidelines/guidelines.guard';

@UseGuards(JwtAuthGuard)
@Controller('me')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('notifications')
  list(@CurrentUser() user: AuthUser, @Query() dto: ListNotificationsDto) {
    return this.notifications.list(user.userId, dto);
  }

  @Get('notifications/unread-count')
  unreadCount(@CurrentUser() user: AuthUser) {
    return this.notifications.unreadCount(user.userId);
  }

  @Post('notifications/:id/read')
  @HttpCode(200)
  markRead(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.notifications.markRead(user.userId, id);
  }

  @Post('notifications/read-all')
  @HttpCode(200)
  markAllRead(@CurrentUser() user: AuthUser) {
    return this.notifications.markAllRead(user.userId);
  }

  // Exempt from the guidelines gate: the app registers its push token immediately after
  // sign-in, which is necessarily before the gate can have been satisfied. Registering a
  // device is not "using PeerTute", and failing it would silently cost a brand-new user
  // their notifications until some later launch happened to retry.
  @AllowWithoutGuidelines()
  @Post('device-tokens')
  @HttpCode(201)
  registerDevice(@CurrentUser() user: AuthUser, @Body() dto: RegisterDeviceTokenDto) {
    return this.notifications.registerDeviceToken(user.userId, dto);
  }

  // Same reasoning, and additionally: logging out must work from behind the gate.
  @AllowWithoutGuidelines()
  @Delete('device-tokens/:token')
  @HttpCode(200)
  unregisterDevice(@Param('token') token: string) {
    return this.notifications.unregisterDeviceToken(token);
  }
}
