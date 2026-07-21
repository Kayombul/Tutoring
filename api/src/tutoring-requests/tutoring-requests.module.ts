import { Module } from '@nestjs/common';
import { TutoringRequestsController } from './tutoring-requests.controller';
import { TutoringRequestsService } from './tutoring-requests.service';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule],
  controllers: [TutoringRequestsController],
  providers: [TutoringRequestsService],
  exports: [TutoringRequestsService],
})
export class TutoringRequestsModule {}
