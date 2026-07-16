import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { TutorsService } from './tutors.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { SearchTutorsDto } from './dto/search-tutors.dto';

@UseGuards(JwtAuthGuard)
@Controller('tutors')
export class TutorsController {
  constructor(private readonly tutors: TutorsService) {}

  // GET /api/tutors?courseId=&minRate=&maxRate=&universityId=&q=&availableOnly=&page=&pageSize=
  @Get()
  search(@Query() dto: SearchTutorsDto) {
    return this.tutors.search(dto);
  }

  @Get(':id')
  detail(@Param('id') id: string) {
    return this.tutors.getTutorDetail(id);
  }
}
