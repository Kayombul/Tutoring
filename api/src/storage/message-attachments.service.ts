import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { STORAGE_PROVIDER, StorageObjectNotFoundError } from './storage.provider';
import type { StorageProvider, StoredObject } from './storage.provider';

const MAX_BYTES = 15728640; // 15 MiB — documents run larger than an avatar photo.
const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'text/plain': 'txt',
};

export interface StoredAttachment {
  key: string;
  name: string;
  mime: string;
  size: number;
}

/** Shared upload plumbing for the one-optional-attachment-per-message feature across all
 *  three chat surfaces (session messages, group-session messages, request messages). Each
 *  surface still owns its own participant-authorization and message row — this only
 *  validates and persists the file. */
@Injectable()
export class MessageAttachmentsService {
  constructor(@Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider) {}

  async store(scope: string, file?: Express.Multer.File): Promise<StoredAttachment> {
    if (!file) throw new BadRequestException('No file uploaded');
    const ext = MIME_TO_EXT[file.mimetype];
    if (!ext) {
      throw new BadRequestException(`Unsupported file type: ${file.mimetype}`);
    }
    if (file.size > MAX_BYTES) {
      throw new BadRequestException('File is too large');
    }

    const key = `message-attachments/${scope}/${randomUUID()}.${ext}`;
    await this.storage.put(key, file.buffer, file.mimetype);
    return { key, name: file.originalname, mime: file.mimetype, size: file.size };
  }

  async getObject(key: string): Promise<StoredObject> {
    try {
      return await this.storage.getObject(key);
    } catch (e) {
      if (e instanceof StorageObjectNotFoundError) throw new NotFoundException('Attachment not found');
      throw e;
    }
  }
}
