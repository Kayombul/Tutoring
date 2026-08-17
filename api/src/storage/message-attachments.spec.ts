import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MessageAttachmentsService } from './message-attachments.service';
import type { AttachmentContext } from './message-attachments.service';
import type { StorageProvider, StoredObject } from './storage.provider';
import { TIER_ENTITLEMENTS } from '../subscriptions/entitlements/entitlements.service';
import { plan_tier } from '../generated/prisma/client';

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

/** Entitlements for a tier, in the shape `store` expects. */
const ctxFor = (tier: plan_tier, overrides: Partial<AttachmentContext> = {}): AttachmentContext => ({
  entitlements: { tier, ...TIER_ENTITLEMENTS[tier] },
  senderId: 1n,
  thread: { kind: 'session', id: 1n },
  ...overrides,
});

/** Only the two paths `store` touches: the day-boundary query and the per-thread count.
 *  `refuse` also reads app_user to name the right tier. */
const fakePrisma = (attachmentsToday = 0) =>
  ({
    $queryRaw: () => Promise.resolve([{ start: new Date(0) }]),
    message: { count: () => Promise.resolve(attachmentsToday) },
    group_message: { count: () => Promise.resolve(attachmentsToday) },
    request_message: { count: () => Promise.resolve(attachmentsToday) },
    app_user: { findUnique: () => Promise.resolve({ is_tutor: false }) },
  }) as never;

describe('MessageAttachmentsService', () => {
  let storage: FakeStorage;
  let service: MessageAttachmentsService;

  beforeEach(() => {
    storage = new FakeStorage();
    service = new MessageAttachmentsService(storage, fakePrisma());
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
      const stored = await service.store('session-1', upload(mime), ctxFor(plan_tier.student_plus));
      expect(stored.key.endsWith(`.${ext}`)).toBe(true);
      expect(stored.mime).toBe(mime);
      expect(storage.objects.has(stored.key)).toBe(true);
    });

    it('rejects a type that is not on the list', async () => {
      await expect(
        service.store('session-1', upload('application/x-msdownload'), ctxFor(plan_tier.student_plus)),
      ).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('rejects a file over the size ceiling', async () => {
      await expect(
        service.store('session-1', upload('application/pdf', 20_000_000), ctxFor(plan_tier.student_plus)),
      ).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  describe('getNamedObject', () => {
    it('returns the original upload name', async () => {
      const stored = await service.store('session-1', upload('application/pdf'), ctxFor(plan_tier.student_plus));
      const named = await service.getNamedObject(stored.key, 'Past paper 2025.pdf');
      expect(named.filename).toBe('Past paper 2025.pdf');
    });

    it('falls back to a readable name rather than the UUID key', async () => {
      const stored = await service.store('session-1', upload('application/pdf'), ctxFor(plan_tier.student_plus));
      const named = await service.getNamedObject(stored.key, null);
      expect(named.filename).toBe('attachment.pdf');
    });

    it('treats a blank stored name as absent', async () => {
      const stored = await service.store('session-1', upload('application/pdf'), ctxFor(plan_tier.student_plus));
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

  describe('tier gating', () => {
    it('refuses a free account an Office document, with an upgrade path', async () => {
      const err = await service
        .store('session-1', upload('application/msword'), ctxFor(plan_tier.free))
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ForbiddenException);
      expect((err as ForbiddenException).getResponse()).toMatchObject({
        code: 'ENTITLEMENT_REQUIRED',
        reason: 'unsupported_type_for_tier',
        requiredTier: plan_tier.student_plus,
      });
    });

    it('refuses a free account a file over its 2 MiB cap that a paid tier would take', async () => {
      const big = upload('application/pdf', 5 * 1024 * 1024);
      await expect(service.store('s', big, ctxFor(plan_tier.free))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      // Same file, paid tier: fine.
      await expect(service.store('s', big, ctxFor(plan_tier.student_plus))).resolves.toBeDefined();
    });

    it('refuses once the free daily per-thread limit is reached, and never counts for paid tiers', async () => {
      const atLimit = new MessageAttachmentsService(storage, fakePrisma(5));
      await expect(
        atLimit.store('s', upload('application/pdf'), ctxFor(plan_tier.free)),
      ).rejects.toBeInstanceOf(ForbiddenException);
      // student_plus is unmetered — the count is not even queried.
      await expect(
        atLimit.store('s', upload('application/pdf'), ctxFor(plan_tier.student_plus)),
      ).resolves.toBeDefined();
    });

    it('allows a free account the everyday case: a small image', async () => {
      await expect(
        service.store('s', upload('image/jpeg', 500_000), ctxFor(plan_tier.free)),
      ).resolves.toBeDefined();
    });
  });
});
