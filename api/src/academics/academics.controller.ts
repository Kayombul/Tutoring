import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { AcademicsService } from './academics.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

/** All reference-data reads require an authenticated user. */
@UseGuards(JwtAuthGuard)
@Controller()
export class AcademicsController {
  constructor(private readonly academics: AcademicsService) {}

  @Get('universities')
  universities() {
    return this.academics.listUniversities();
  }

  @Get('universities/:id/schools')
  schools(@Param('id') id: string) {
    return this.academics.listSchools(id);
  }

  @Get('schools/:id/programs')
  programs(@Param('id') id: string) {
    return this.academics.listPrograms(id);
  }

  @Get('programs/:id/courses')
  courses(@Param('id') id: string) {
    return this.academics.listCourses(id);
  }

  @Get('universities/:id/meetup-locations')
  meetupLocations(@Param('id') id: string) {
    return this.academics.listMeetupLocations(id);
  }
}
