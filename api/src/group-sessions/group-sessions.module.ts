import { Module } from '@nestjs/common';
import { GroupSessionsController } from './group-sessions.controller';
import { GroupSessionsService } from './group-sessions.service';
import { AuthModule } from '../auth/auth.module';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [AuthModule, StorageModule], // AuthModule for JwtAuthGuard; StorageModule for attachments
  controllers: [GroupSessionsController],
  providers: [GroupSessionsService],
  exports: [GroupSessionsService],
})
export class GroupSessionsModule {}
