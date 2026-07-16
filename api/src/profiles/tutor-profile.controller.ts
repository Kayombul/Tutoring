import { Body, Controller, Get, HttpCode, Post, Put, UseGuards } from '@nestjs/common';
import { ProfilesService } from './profiles.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { TutorRegistrationDto } from './dto/tutor-registration.dto';
import { UpdateTutorProfileDto } from './dto/update-tutor-profile.dto';
import { SetSpecializationsDto } from './dto/set-specializations.dto';
import { SubmitVerificationDto } from './dto/submit-verification.dto';
import type { AuthUser } from '../auth/types';

@UseGuards(JwtAuthGuard)
@Controller('me')
export class TutorProfileController {
  constructor(private readonly profiles: ProfilesService) {}

  @Post('tutor-registration')
  @HttpCode(201)
  register(@CurrentUser() user: AuthUser, @Body() dto: TutorRegistrationDto) {
    return this.profiles.registerTutor(user.userId, dto);
  }

  @Get('tutor-profile')
  get(@CurrentUser() user: AuthUser) {
    return this.profiles.getTutorProfile(user.userId);
  }

  @Put('tutor-profile')
  update(@CurrentUser() user: AuthUser, @Body() dto: UpdateTutorProfileDto) {
    return this.profiles.updateTutorProfile(user.userId, dto);
  }

  @Put('tutor-profile/specializations')
  setSpecializations(@CurrentUser() user: AuthUser, @Body() dto: SetSpecializationsDto) {
    return this.profiles.setSpecializations(user.userId, dto.courseIds);
  }

  @Post('tutor-verification')
  @HttpCode(200)
  submitVerification(@CurrentUser() user: AuthUser, @Body() dto: SubmitVerificationDto) {
    return this.profiles.submitVerification(user.userId, dto);
  }
}
