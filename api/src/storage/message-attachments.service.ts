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
  // PowerPoint was missing entirely (URGENT_BUGS item 7). A .ppt/.pptx was rejected at
  // upload with "Unsupported file type", which is why it read as "can be neither viewed
  // nor downloaded" — it could never be sent in the first place.
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
};

/** Every MIME type the system is capable of storing — the ceiling, not a permission.
 *  Entitlements select a subset of this per tier (see EntitlementsService); exported here so
 *  the tier table cannot drift out of sync when a new type is added above. */
export const ATTACHMENT_MIME_SUPERSET: readonly string[] = Object.keys(MIME_TO_EXT);

export interface StoredAttachment {
  key: string;
  name: string;
  mime: string;
  size: number;
}

/** A stored object plus the filename to hand back to the client on download. */
export interface NamedStoredObject extends StoredObject {
  filename: string;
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

  /** As getObject, but carrying the original upload filename for Content-Disposition. */
  async getNamedObject(key: string, name: string | null): Promise<NamedStoredObject> {
    const obj = await this.getObject(key);
    // Storage keys are server-generated UUIDs, so falling back to the key would hand the
    // user a file called "9f3c…-e21a.pdf". Better a generic name with the right extension.
    return { ...obj, filename: name?.trim() || `attachment.${key.split('.').pop() ?? 'bin'}` };
  }

  /**
   * A Content-Disposition value that survives a non-ASCII filename.
   *
   * Two forms are emitted because they cover different clients: a quoted ASCII-only
   * `filename` that every HTTP client understands, and the RFC 5987 `filename*` that
   * carries the real UTF-8 name for clients that read it. Quotes, backslashes and control
   * characters are stripped from the ASCII form — an unescaped quote in a filename would
   * otherwise terminate the header value early and let the rest of the name be read as
   * header syntax.
   */
  static contentDisposition(filename: string, disposition: 'inline' | 'attachment' = 'attachment'): string {
    // eslint-disable-next-line no-control-regex
    const ascii = filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
    return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
  }
}
