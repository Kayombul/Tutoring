import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';
import { STORAGE_PROVIDER } from '../storage/storage.provider';
import type { StorageProvider } from '../storage/storage.provider';
import { allowedMimes, keyFor } from '../storage/mime';
import { doc_type } from '../generated/prisma/client';

const DEFAULT_MAX_BYTES = 8388608; // 8 MiB

@Injectable()
export class VerificationUploadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  /** Store one verification document for the calling tutor; returns its storage key. */
  async upload(
    userId: string,
    type: doc_type,
    file?: Express.Multer.File,
  ): Promise<{ key: string }> {
    const uid = toBigId(userId);
    const tp = await this.prisma.tutor_profile.findUnique({
      where: { user_id: uid },
      select: { user_id: true },
    });
    if (!tp)
      throw new ForbiddenException(
        'Only tutors can upload verification documents',
      );
    if (!file) throw new BadRequestException('No file uploaded');
    if (!allowedMimes(type).has(file.mimetype)) {
      throw new BadRequestException(
        `Unsupported file type for ${type}: ${file.mimetype}`,
      );
    }
    const raw = Number(this.config.get<string>('UPLOAD_MAX_BYTES'));
    const max = Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_MAX_BYTES;
    if (file.size > max) throw new BadRequestException('File is too large');

    const key = keyFor(uid.toString(), type, file.mimetype);
    await this.storage.put(key, file.buffer, file.mimetype);
    return { key };
  }
}
