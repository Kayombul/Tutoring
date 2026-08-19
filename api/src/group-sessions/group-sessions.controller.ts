import {
  Body,
  Controller,
  Delete,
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
import { GroupSessionsService } from './group-sessions.service';
import { MessageAttachmentsService } from '../storage/message-attachments.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { SearchGroupSessionsDto } from './dto/search-group-sessions.dto';
import { CreateGroupSessionDto } from './dto/create-group-session.dto';
import { ListMyGroupSessionsDto } from './dto/list-my-group-sessions.dto';
import { SendGroupMessageDto } from './dto/send-group-message.dto';
import { ListGroupMessagesDto } from './dto/list-group-messages.dto';
import { CreateReviewDto } from '../reviews/dto/create-review.dto';
import type { AuthUser } from '../auth/types';

// Small margin over the business cap (MAX_BYTES in MessageAttachmentsService) so an
// oversize upload is rejected by the service's explicit check (a clean 400), not by multer.
const ATTACHMENT_MULTER_CEILING_BYTES = 15728640 + 1048576;

// GET /api/group-sessions?courseId=&universityId=&page=&pageSize=
@UseGuards(JwtAuthGuard)
@Controller('group-sessions')
export class GroupSessionsController {
  constructor(private readonly groupSessions: GroupSessionsService) {}

  @Post()
  @HttpCode(201)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateGroupSessionDto) {
    return this.groupSessions.createGroupSession(user.userId, dto);
  }

  @Get()
  search(@Query() dto: SearchGroupSessionsDto) {
    return this.groupSessions.search(dto);
  }

  @Post(':id/join')
  @HttpCode(201)
  join(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.groupSessions.joinGroupSession(user.userId, id);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.groupSessions.deleteGroupSession(user.userId, id);
  }

  @Post(':id/messages')
  @HttpCode(201)
  sendMessage(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: SendGroupMessageDto,
  ) {
    return this.groupSessions.sendGroupMessage(user.userId, id, dto);
  }

  @Post(':id/messages/attachment')
  @HttpCode(201)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: ATTACHMENT_MULTER_CEILING_BYTES } }))
  uploadAttachment(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.groupSessions.uploadGroupAttachment(user.userId, id, file);
  }

  @Get(':id/messages/:messageId/attachment')
  async attachment(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('messageId') messageId: string,
    @Res() res: Response,
  ): Promise<void> {
    const obj = await this.groupSessions.getGroupAttachment(user.userId, id, messageId);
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

  // GET /api/group-sessions/:id/messages?after=&before=&limit=
  @Get(':id/messages')
  listMessages(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query() dto: ListGroupMessagesDto,
  ) {
    return this.groupSessions.listGroupMessages(user.userId, id, dto);
  }

  @Post(':id/reviews')
  @HttpCode(201)
  review(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: CreateReviewDto) {
    return this.groupSessions.createGroupReview(user.userId, id, dto);
  }

  @Get('mine')
  mine(@CurrentUser() user: AuthUser, @Query() dto: ListMyGroupSessionsDto) {
    return this.groupSessions.listMine(user.userId, dto);
  }

  @Get(':id')
  detail(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.groupSessions.getGroupSessionDetail(id, user.userId);
  }
}
