import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ProfilesService } from './profiles.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { UpdateStudentProfileDto } from './dto/update-student-profile.dto';
import type { AuthUser } from '../auth/types';

@UseGuards(JwtAuthGuard)
@Controller('me/student-profile')
export class StudentProfileController {
  constructor(private readonly profiles: ProfilesService) {}

  @Get()
  get(@CurrentUser() user: AuthUser) {
    return this.profiles.getStudentProfile(user.userId);
  }

  @Put()
  update(@CurrentUser() user: AuthUser, @Body() dto: UpdateStudentProfileDto) {
    return this.profiles.updateStudentProfile(user.userId, dto);
  }
}
