import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AcademicsService } from './academics.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthUser } from '../auth/types';
import { ResolveTextDto } from './dto/resolve-text.dto';
import { ResolveCourseDto } from './dto/resolve-course.dto';

/** All reference-data reads require an authenticated user. */
@UseGuards(JwtAuthGuard)
@Controller()
export class AcademicsController {
  constructor(private readonly academics: AcademicsService) {}

  @Get('universities')
  universities() {
    return this.academics.listUniversities();
  }

  @Get('programs/suggest')
  suggestPrograms(@Query('q') q: string) {
    return this.academics.suggestPrograms(q);
  }

  @Get('courses/suggest')
  suggestCourses(@Query('q') q: string) {
    return this.academics.suggestCourses(q);
  }

  @Post('programs/resolve')
  resolveProgram(@CurrentUser() user: AuthUser, @Body() dto: ResolveTextDto) {
    return this.academics.resolveProgram(user.userId, dto.text);
  }

  @Post('courses/resolve')
  resolveCourse(@CurrentUser() user: AuthUser, @Body() dto: ResolveCourseDto) {
    return this.academics.resolveCourse(user.userId, dto.text, dto.programId);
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
