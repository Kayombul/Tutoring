import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { TutoringRequestsService } from './tutoring-requests.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { CreateTutoringRequestDto } from './dto/create-tutoring-request.dto';
import { ListMyTutoringRequestsDto } from './dto/list-my-tutoring-requests.dto';
import { SearchTutoringRequestsDto } from './dto/search-tutoring-requests.dto';
import { SendRequestMessageDto } from './dto/send-request-message.dto';
import type { AuthUser } from '../auth/types';

@UseGuards(JwtAuthGuard)
@Controller('tutoring-requests')
export class TutoringRequestsController {
  constructor(private readonly requests: TutoringRequestsService) {}

  @Post()
  @HttpCode(201)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateTutoringRequestDto) {
    return this.requests.createRequest(user.userId, dto);
  }

  @Get('mine')
  mine(@CurrentUser() user: AuthUser, @Query() dto: ListMyTutoringRequestsDto) {
    return this.requests.listMine(user.userId, dto);
  }

  @Get('matching')
  matching(@CurrentUser() user: AuthUser, @Query() dto: SearchTutoringRequestsDto) {
    return this.requests.matching(user.userId, dto);
  }

  @Get('my-interests')
  myInterests(@CurrentUser() user: AuthUser, @Query() dto: ListMyTutoringRequestsDto) {
    return this.requests.myInterests(user.userId, dto);
  }

  @Patch(':id/close')
  close(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.requests.closeRequest(user.userId, id);
  }

  @Post(':id/interest')
  @HttpCode(201)
  expressInterest(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.requests.expressInterest(user.userId, id);
  }

  @Post('interests/:interestId/messages')
  @HttpCode(201)
  sendMessage(
    @CurrentUser() user: AuthUser,
    @Param('interestId') interestId: string,
    @Body() dto: SendRequestMessageDto,
  ) {
    return this.requests.sendRequestMessage(user.userId, interestId, dto);
  }

  @Get('interests/:interestId/messages')
  listMessages(@CurrentUser() user: AuthUser, @Param('interestId') interestId: string) {
    return this.requests.listRequestMessages(user.userId, interestId);
  }
}
