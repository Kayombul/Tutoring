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

// Multer's ceiling tracks the configured business cap (UPLOAD_MAX_BYTES), with a small margin
// so an oversize request is rejected by the service's explicit check (which returns a 400)
// rather than by multer itself.
const rawMax = Number(process.env.UPLOAD_MAX_BYTES);
const MAX_UPLOAD_BYTES =
  Number.isFinite(rawMax) && rawMax > 0 ? rawMax : 8388608;
const MULTER_CEILING_BYTES = MAX_UPLOAD_BYTES + 1048576 * 4;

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
