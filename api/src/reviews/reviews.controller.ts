import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ReviewsService } from './reviews.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { CreateReviewDto } from './dto/create-review.dto';
import { ListReviewsDto } from './dto/list-reviews.dto';
import type { AuthUser } from '../auth/types';

@UseGuards(JwtAuthGuard)
@Controller()
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Post('bookings/:id/reviews')
  @HttpCode(201)
  create(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CreateReviewDto,
  ) {
    return this.reviews.createReview(user.userId, id, dto);
  }

  @Get('bookings/:id/reviews')
  listForSession(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.reviews.listSessionReviews(user.userId, id);
  }

  @Get('me/reviews')
  listMine(@CurrentUser() user: AuthUser, @Query() dto: ListReviewsDto) {
    return this.reviews.listMyReceivedReviews(user.userId, dto);
  }
}
