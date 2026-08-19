import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { TutorsService } from './tutors.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { SearchTutorsDto } from './dto/search-tutors.dto';
import type { AuthUser } from '../auth/types';

@UseGuards(JwtAuthGuard)
@Controller('tutors')
export class TutorsController {
  constructor(private readonly tutors: TutorsService) {}

  // GET /api/tutors?courseId=&minRate=&maxRate=&universityId=&meetupLocationId=&mode=&experienceLevel=&q=&availableOnly=&page=&pageSize=
  @Get()
  search(@Query() dto: SearchTutorsDto, @CurrentUser() user: AuthUser) {
    void this.tutors.recordCourseSearch(user.userId, dto.courseId);
    return this.tutors.search(dto, user.userId);
  }

  @Get(':id')
  detail(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.tutors.getTutorDetail(id, user.userId);
  }
}
