import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { GroupSessionsService } from './group-sessions.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { SearchGroupSessionsDto } from './dto/search-group-sessions.dto';
import type { AuthUser } from '../auth/types';

// GET /api/group-sessions?courseId=&universityId=&page=&pageSize=
@UseGuards(JwtAuthGuard)
@Controller('group-sessions')
export class GroupSessionsController {
  constructor(private readonly groupSessions: GroupSessionsService) {}

  @Get()
  search(@Query() dto: SearchGroupSessionsDto) {
    return this.groupSessions.search(dto);
  }

  @Get(':id')
  detail(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.groupSessions.getGroupSessionDetail(id, user.userId);
  }
}
