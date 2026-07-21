import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { GroupSessionsService } from './group-sessions.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { SearchGroupSessionsDto } from './dto/search-group-sessions.dto';
import { CreateGroupSessionDto } from './dto/create-group-session.dto';
import { ListMyGroupSessionsDto } from './dto/list-my-group-sessions.dto';
import { SendGroupMessageDto } from './dto/send-group-message.dto';
import { CreateReviewDto } from '../reviews/dto/create-review.dto';
import type { AuthUser } from '../auth/types';

// GET /api/group-sessions?courseId=&universityId=&page=&pageSize=
@UseGuards(JwtAuthGuard)
@Controller('group-sessions')
export class GroupSessionsController {
  constructor(private readonly groupSessions: GroupSessionsService) {}

  @Post()
  @HttpCode(201)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateGroupSessionDto) {
    return this.groupSessions.createGroupSession(user.userId, dto);
  }

  @Get()
  search(@Query() dto: SearchGroupSessionsDto) {
    return this.groupSessions.search(dto);
  }

  @Post(':id/join')
  @HttpCode(201)
  join(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.groupSessions.joinGroupSession(user.userId, id);
  }

  @Post(':id/messages')
  @HttpCode(201)
  sendMessage(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: SendGroupMessageDto,
  ) {
    return this.groupSessions.sendGroupMessage(user.userId, id, dto);
  }

  @Get(':id/messages')
  listMessages(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.groupSessions.listGroupMessages(user.userId, id);
  }

  @Post(':id/reviews')
  @HttpCode(201)
  review(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: CreateReviewDto) {
    return this.groupSessions.createGroupReview(user.userId, id, dto);
  }

  @Get('mine')
  mine(@CurrentUser() user: AuthUser, @Query() dto: ListMyGroupSessionsDto) {
    return this.groupSessions.listMine(user.userId, dto);
  }

  @Get(':id')
  detail(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.groupSessions.getGroupSessionDetail(id, user.userId);
  }
}
