import { Global, Module } from '@nestjs/common';
import { GuidelinesController } from './guidelines.controller';
import { GuidelinesService } from './guidelines.service';
import { AuthModule } from '../auth/auth.module';

/**
 * Global because GuidelinesGuard is registered as an APP_GUARD in AppModule and therefore
 * resolves GuidelinesService from the root injector, and because the ban notice (item 13)
 * needs the acceptance history from a different module graph.
 */
@Global()
@Module({
  imports: [AuthModule], // for JwtAuthGuard
  controllers: [GuidelinesController],
  providers: [GuidelinesService],
  exports: [GuidelinesService],
})
export class GuidelinesModule {}
