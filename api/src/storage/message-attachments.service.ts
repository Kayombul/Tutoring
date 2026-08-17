import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { STORAGE_PROVIDER, StorageObjectNotFoundError } from './storage.provider';
import type { StorageProvider, StoredObject } from './storage.provider';
import { PrismaService } from '../prisma/prisma.service';
import { plan_tier } from '../generated/prisma/client';
import { MIME_TO_EXT, SYSTEM_MAX_ATTACHMENT_BYTES } from './attachment-mime';
import type { Entitlements } from '../subscriptions/entitlements/entitlements.service';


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

/** Which thread the attachment belongs to, for the per-day count. One shape per chat
 *  surface, because the three live in different tables. */
export type AttachmentThread =
  | { kind: 'session'; id: bigint }
  | { kind: 'group'; id: bigint }
  | { kind: 'request'; id: bigint };

/** Everything the upload path needs to know about *who* is uploading. Passed in rather than
 *  resolved here: the calling service has already loaded the user to authorize them. */
export interface AttachmentContext {
  entitlements: Entitlements;
  senderId: bigint;
  thread: AttachmentThread;
}

/** Shared upload plumbing for the one-optional-attachment-per-message feature across all
 *  three chat surfaces (session messages, group-session messages, request messages). Each
 *  surface still owns its own participant-authorization and message row — this validates
 *  the file against the caller's tier and persists it. */
@Injectable()
export class MessageAttachmentsService {
  constructor(
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly prisma: PrismaService,
  ) {}

  async store(
    scope: string,
    file: Express.Multer.File | undefined,
    ctx: AttachmentContext,
  ): Promise<StoredAttachment> {
    if (!file) throw new BadRequestException('No file uploaded');

    // System-level rejections first. These are 400s because no upgrade would help — the file
    // is simply outside what PeerTute stores, and telling someone to buy a plan that still
    // will not accept their file is worse than a plain refusal.
    const ext = MIME_TO_EXT[file.mimetype];
    if (!ext) {
      throw new BadRequestException(`Unsupported file type: ${file.mimetype}`);
    }
    if (file.size > SYSTEM_MAX_ATTACHMENT_BYTES) {
      throw new BadRequestException('File is too large');
    }

    // Tier rejections. These are 403s carrying an upgrade path, because the caller can act
    // on them.
    const { entitlements: ent } = ctx;
    if (!ent.attachmentMimeAllowlist.includes(file.mimetype)) {
      await this.refuse(ctx, 'unsupported_type_for_tier', {
        mime: file.mimetype,
        message: 'Your plan does not support this file type.',
      });
    }
    if (file.size > ent.attachmentMaxBytes) {
      await this.refuse(ctx, 'file_too_large_for_tier', {
        maxBytes: ent.attachmentMaxBytes,
        message: 'This file is larger than your plan allows.',
      });
    }
    if (ent.attachmentsPerThreadPerDay !== null) {
      const used = await this.countToday(ctx.thread, ctx.senderId);
      if (used >= ent.attachmentsPerThreadPerDay) {
        await this.refuse(ctx, 'daily_limit_reached', {
          limit: ent.attachmentsPerThreadPerDay,
          message: 'You have reached your daily attachment limit for this conversation.',
        });
      }
    }

    const key = `message-attachments/${scope}/${randomUUID()}.${ext}`;
    await this.storage.put(key, file.buffer, file.mimetype);
    return { key, name: file.originalname, mime: file.mimetype, size: file.size };
  }

  /**
   * Always throws. Declared as returning `never` so the compiler still narrows after the call.
   *
   * The role lookup happens here, on the refusal path, rather than being threaded down from
   * three controllers: it costs one query only when someone is actually being refused, and it
   * keeps every caller's signature free of a field they would each have to plumb through.
   * Naming the wrong tier would be worse than naming none — telling a tutor to buy Student+
   * sends them to a plan that does not apply to them.
   */
  private async refuse(
    ctx: AttachmentContext,
    reason: string,
    extra: Record<string, unknown>,
  ): Promise<never> {
    const user = await this.prisma.app_user.findUnique({
      where: { id: ctx.senderId },
      select: { is_tutor: true },
    });
    throw new ForbiddenException({
      code: 'ENTITLEMENT_REQUIRED',
      reason,
      currentTier: ctx.entitlements.tier,
      requiredTier: user?.is_tutor ? plan_tier.tutor_standard : plan_tier.student_plus,
      ...extra,
    });
  }

  /**
   * How many attachments this sender has already put in this thread today.
   *
   * The day boundary is computed by the database (`date_trunc('day', now())`) rather than in
   * JavaScript. The two clocks can disagree about which calendar day it is, and a
   * subscription bug of exactly that shape has already been fixed once in this codebase
   * (Feature 12's grace-lapse timezone fix) — deriving the boundary anywhere else invites it
   * back.
   */
  private async countToday(thread: AttachmentThread, senderId: bigint): Promise<number> {
    const [{ start }] = await this.prisma.$queryRaw<{ start: Date }[]>`
      SELECT date_trunc('day', now()) AS start
    `;
    const common = {
      sender_id: senderId,
      attachment_key: { not: null },
      created_at: { gte: start },
    } as const;

    switch (thread.kind) {
      case 'session':
        return this.prisma.message.count({ where: { ...common, session_id: thread.id } });
      case 'group':
        return this.prisma.group_message.count({
          where: { ...common, group_session_id: thread.id },
        });
      case 'request':
        return this.prisma.request_message.count({
          where: { ...common, request_interest_id: thread.id },
        });
    }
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
