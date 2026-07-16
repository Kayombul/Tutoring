import { Module } from '@nestjs/common';
import { ProfilesService } from './profiles.service';
import { StudentProfileController } from './student-profile.controller';
import { TutorProfileController } from './tutor-profile.controller';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule], // for JwtAuthGuard
  controllers: [StudentProfileController, TutorProfileController],
  providers: [ProfilesService],
})
export class ProfilesModule {}
