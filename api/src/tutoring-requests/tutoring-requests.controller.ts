import {
  Body,
  Delete,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { TutoringRequestsService } from './tutoring-requests.service';
import { MessageAttachmentsService } from '../storage/message-attachments.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { CreateTutoringRequestDto } from './dto/create-tutoring-request.dto';
import { ListMyTutoringRequestsDto } from './dto/list-my-tutoring-requests.dto';
import { SearchTutoringRequestsDto } from './dto/search-tutoring-requests.dto';
import { SendRequestMessageDto } from './dto/send-request-message.dto';
import type { AuthUser } from '../auth/types';

// Small margin over the business cap (MAX_BYTES in MessageAttachmentsService) so an
// oversize upload is rejected by the service's explicit check (a clean 400), not by multer.
const ATTACHMENT_MULTER_CEILING_BYTES = 15728640 + 1048576;

@UseGuards(JwtAuthGuard)
@Controller('tutoring-requests')
export class TutoringRequestsController {
  constructor(private readonly requests: TutoringRequestsService) {}

  @Post()
  @HttpCode(201)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateTutoringRequestDto) {
    return this.requests.createRequest(user.userId, dto);
  }

  @Get('mine')
  mine(@CurrentUser() user: AuthUser, @Query() dto: ListMyTutoringRequestsDto) {
    return this.requests.listMine(user.userId, dto);
  }

  @Get('matching')
  matching(@CurrentUser() user: AuthUser, @Query() dto: SearchTutoringRequestsDto) {
    return this.requests.matching(user.userId, dto);
  }

  @Get('my-interests')
  myInterests(@CurrentUser() user: AuthUser, @Query() dto: ListMyTutoringRequestsDto) {
    return this.requests.myInterests(user.userId, dto);
  }

  @Patch(':id/close')
  close(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.requests.closeRequest(user.userId, id);
  }

  @Post(':id/interest')
  @HttpCode(201)
  expressInterest(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.requests.expressInterest(user.userId, id);
  }

  @Post('interests/:interestId/messages')
  @HttpCode(201)
  sendMessage(
    @CurrentUser() user: AuthUser,
    @Param('interestId') interestId: string,
    @Body() dto: SendRequestMessageDto,
  ) {
    return this.requests.sendRequestMessage(user.userId, interestId, dto);
  }

  @Post('interests/:interestId/messages/attachment')
  @HttpCode(201)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: ATTACHMENT_MULTER_CEILING_BYTES } }))
  uploadAttachment(
    @CurrentUser() user: AuthUser,
    @Param('interestId') interestId: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.requests.uploadRequestAttachment(user.userId, interestId, file);
  }

  @Get('interests/:interestId/messages/:messageId/attachment')
  async attachment(
    @CurrentUser() user: AuthUser,
    @Param('interestId') interestId: string,
    @Param('messageId') messageId: string,
    @Res() res: Response,
  ): Promise<void> {
    const obj = await this.requests.getRequestAttachment(user.userId, interestId, messageId);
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

  @Get('interests/:interestId/messages')
  listMessages(@CurrentUser() user: AuthUser, @Param('interestId') interestId: string) {
    return this.requests.listRequestMessages(user.userId, interestId);
  }

  // --- brief attachments (URGENT_BUGS item 14, Student+) ---

  @Post(':id/attachments')
  @HttpCode(201)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: ATTACHMENT_MULTER_CEILING_BYTES } }))
  addBriefAttachment(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.requests.addRequestAttachment(user.userId, id, file);
  }

  @Delete(':id/attachments/:attachmentId')
  removeBriefAttachment(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    return this.requests.removeRequestAttachment(user.userId, id, attachmentId);
  }

  @Get(':id/attachments/:attachmentId')
  async briefAttachment(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
    @Res() res: Response,
  ): Promise<void> {
    const obj = await this.requests.getBriefAttachment(user.userId, id, attachmentId);
    res.set({
      'Content-Type': obj.contentType,
      'Content-Length': String(obj.body.length),
      'Content-Disposition': MessageAttachmentsService.contentDisposition(obj.filename),
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(obj.body);
  }
}
