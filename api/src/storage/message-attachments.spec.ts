import { BadRequestException } from '@nestjs/common';
import { MessageAttachmentsService } from './message-attachments.service';
import type { StorageProvider, StoredObject } from './storage.provider';

/** In-memory stand-in for the storage provider; records what was written. */
class FakeStorage implements StorageProvider {
  readonly objects = new Map<string, StoredObject>();

  put(key: string, body: Buffer, contentType: string): Promise<void> {
    this.objects.set(key, { body, contentType });
    return Promise.resolve();
  }

  getObject(key: string): Promise<StoredObject> {
    const found = this.objects.get(key);
    if (!found) return Promise.reject(new Error(`missing ${key}`));
    return Promise.resolve(found);
  }

  delete(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }
}

function upload(mimetype: string, size = 1024): Express.Multer.File {
  return {
    originalname: 'notes',
    mimetype,
    size,
    buffer: Buffer.alloc(size),
  } as Express.Multer.File;
}

describe('MessageAttachmentsService', () => {
  let storage: FakeStorage;
  let service: MessageAttachmentsService;

  beforeEach(() => {
    storage = new FakeStorage();
    service = new MessageAttachmentsService(storage);
  });

  describe('accepted types', () => {
    it.each([
      ['image/jpeg', 'jpg'],
      ['image/png', 'png'],
      ['application/pdf', 'pdf'],
      ['application/msword', 'doc'],
      ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
      // These two were absent, which is why a PowerPoint could not be sent at all.
      ['application/vnd.ms-powerpoint', 'ppt'],
      ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx'],
    ])('stores %s with a .%s key', async (mime, ext) => {
      const stored = await service.store('session-1', upload(mime));
      expect(stored.key.endsWith(`.${ext}`)).toBe(true);
      expect(stored.mime).toBe(mime);
      expect(storage.objects.has(stored.key)).toBe(true);
    });

    it('rejects a type that is not on the list', async () => {
      await expect(service.store('session-1', upload('application/x-msdownload'))).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('rejects a file over the size ceiling', async () => {
      await expect(service.store('session-1', upload('application/pdf', 20_000_000))).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  describe('getNamedObject', () => {
    it('returns the original upload name', async () => {
      const stored = await service.store('session-1', upload('application/pdf'));
      const named = await service.getNamedObject(stored.key, 'Past paper 2025.pdf');
      expect(named.filename).toBe('Past paper 2025.pdf');
    });

    it('falls back to a readable name rather than the UUID key', async () => {
      const stored = await service.store('session-1', upload('application/pdf'));
      const named = await service.getNamedObject(stored.key, null);
      expect(named.filename).toBe('attachment.pdf');
    });

    it('treats a blank stored name as absent', async () => {
      const stored = await service.store('session-1', upload('application/pdf'));
      const named = await service.getNamedObject(stored.key, '   ');
      expect(named.filename).toBe('attachment.pdf');
    });
  });

  describe('contentDisposition', () => {
    it('names the file for the client', () => {
      expect(MessageAttachmentsService.contentDisposition('notes.pdf')).toBe(
        `attachment; filename="notes.pdf"; filename*=UTF-8''notes.pdf`,
      );
    });

    it('carries a non-ASCII name in filename* and degrades the ASCII copy', () => {
      const header = MessageAttachmentsService.contentDisposition('résumé.pdf');
      expect(header).toContain('filename="r_sum_.pdf"');
      expect(header).toContain(`filename*=UTF-8''r%C3%A9sum%C3%A9.pdf`);
    });

    it('neutralises a quote that would otherwise end the header value early', () => {
      const header = MessageAttachmentsService.contentDisposition('a".pdf');
      expect(header).toContain('filename="a_.pdf"');
    });
  });
});
