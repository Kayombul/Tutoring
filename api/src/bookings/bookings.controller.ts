import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { BookingsService } from './bookings.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { CreateBookingDto } from './dto/create-booking.dto';
import { SetLocationDto } from './dto/set-location.dto';
import { ListBookingsDto } from './dto/list-bookings.dto';
import type { AuthUser } from '../auth/types';

@UseGuards(JwtAuthGuard)
@Controller('bookings')
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Post()
  @HttpCode(201)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateBookingDto) {
    return this.bookings.createBooking(user.userId, dto);
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() dto: ListBookingsDto) {
    return this.bookings.listSessions(user.userId, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.bookings.getSession(user.userId, id);
  }

  @Post(':id/accept')
  @HttpCode(200)
  accept(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.bookings.accept(user.userId, id);
  }

  @Post(':id/decline')
  @HttpCode(200)
  decline(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.bookings.decline(user.userId, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.bookings.cancel(user.userId, id);
  }

  @Post(':id/timer/start')
  @HttpCode(200)
  startTimer(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.bookings.startTimer(user.userId, id);
  }

  @Post(':id/timer/stop')
  @HttpCode(200)
  stopTimer(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.bookings.stopTimer(user.userId, id);
  }

  @Post(':id/payment-ack')
  @HttpCode(200)
  acknowledgePayment(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.bookings.acknowledgePayment(user.userId, id);
  }

  @Put(':id/location')
  @HttpCode(200)
  setLocation(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: SetLocationDto,
  ) {
    return this.bookings.setLocation(user.userId, id, dto);
  }
}
