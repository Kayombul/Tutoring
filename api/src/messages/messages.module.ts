import { Module } from '@nestjs/common';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';
import { AuthModule } from '../auth/auth.module';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [AuthModule, StorageModule], // AuthModule for JwtAuthGuard; StorageModule for attachments
  controllers: [MessagesController],
  providers: [MessagesService],
})
export class MessagesModule {}
