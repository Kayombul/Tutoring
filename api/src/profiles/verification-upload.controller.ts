import {
  Body,
  Controller,
  HttpCode,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { VerificationUploadService } from './verification-upload.service';
import { UploadVerificationDocumentDto } from './dto/upload-verification-document.dto';
import type { AuthUser } from '../auth/types';

// Hard ceiling (abuse guard). The real per-file limit (UPLOAD_MAX_BYTES) is enforced in the service.
const MULTER_CEILING_BYTES = 26214400; // 25 MiB

@UseGuards(JwtAuthGuard)
@Controller('me')
export class VerificationUploadController {
  constructor(private readonly uploads: VerificationUploadService) {}

  @Post('verification-documents')
  @HttpCode(201)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MULTER_CEILING_BYTES } }),
  )
  upload(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: UploadVerificationDocumentDto,
  ) {
    return this.uploads.upload(user.userId, dto.type, file);
  }
}
