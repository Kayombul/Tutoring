import { Module } from '@nestjs/common';
import { GroupSessionsController } from './group-sessions.controller';
import { GroupSessionsService } from './group-sessions.service';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule], // for JwtAuthGuard
  controllers: [GroupSessionsController],
  providers: [GroupSessionsService],
  exports: [GroupSessionsService],
})
export class GroupSessionsModule {}
