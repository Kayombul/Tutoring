import { Module } from '@nestjs/common';
import { ProfilesService } from './profiles.service';
import { StudentProfileController } from './student-profile.controller';
import { TutorProfileController } from './tutor-profile.controller';
import { VerificationUploadController } from './verification-upload.controller';
import { VerificationUploadService } from './verification-upload.service';
import { AuthModule } from '../auth/auth.module';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [AuthModule, StorageModule], // AuthModule for JwtAuthGuard; StorageModule for uploads
  controllers: [
    StudentProfileController,
    TutorProfileController,
    VerificationUploadController,
  ],
  providers: [ProfilesService, VerificationUploadService],
})
export class ProfilesModule {}
