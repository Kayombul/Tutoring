import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { MessagesService } from './messages.service';
import { MessageAttachmentsService } from '../storage/message-attachments.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { SendMessageDto } from './dto/send-message.dto';
import { ListMessagesDto } from './dto/list-messages.dto';
import type { AuthUser } from '../auth/types';

// Small margin over the business cap (MAX_BYTES in MessageAttachmentsService) so an
// oversize upload is rejected by the service's explicit check (a clean 400), not by multer.
const ATTACHMENT_MULTER_CEILING_BYTES = 15728640 + 1048576;

@UseGuards(JwtAuthGuard)
@Controller('bookings/:id/messages')
export class MessagesController {
  constructor(private readonly messages: MessagesService) {}

  @Post()
  @HttpCode(201)
  send(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.messages.sendMessage(user.userId, id, dto);
  }

  @Post('attachment')
  @HttpCode(201)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: ATTACHMENT_MULTER_CEILING_BYTES } }))
  uploadAttachment(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.messages.uploadAttachment(user.userId, id, file);
  }

  @Get(':messageId/attachment')
  async attachment(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('messageId') messageId: string,
    @Res() res: Response,
  ): Promise<void> {
    const obj = await this.messages.getAttachment(user.userId, id, messageId);
    res.set({
      'Content-Type': obj.contentType,
      'Content-Length': String(obj.body.length),
      // Names the file for the client's save/share step. Without it a download lands as
      // an extensionless blob named after the route, which is why an image "could only be
      // viewed" (URGENT_BUGS item 7).
      'Content-Disposition': MessageAttachmentsService.contentDisposition(obj.filename),
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(obj.body);
  }

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query() dto: ListMessagesDto,
  ) {
    return this.messages.listMessages(user.userId, id, dto);
  }
}
