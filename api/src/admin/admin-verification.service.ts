import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from './audit.service';
import { toBigId } from '../common/ids';
import { admin_action_type, doc_status, verification_status } from '../generated/prisma/client';
import { STORAGE_PROVIDER, StorageObjectNotFoundError } from '../storage/storage.provider';
import type { StorageProvider, StoredObject } from '../storage/storage.provider';
import { NotificationsService } from '../notifications/notifications.service';

@Injectable()
export class AdminVerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly notifications: NotificationsService,
  ) {}

  /** Tutors awaiting verification review (FR-9.4), with their submitted documents. */
  async listPending(opts: { page: number; pageSize: number }) {
    const where = { verification_state: verification_status.pending };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.tutor_profile.count({ where }),
      this.prisma.tutor_profile.findMany({
        where,
        orderBy: { user_id: 'asc' },
        skip: (opts.page - 1) * opts.pageSize,
        take: opts.pageSize,
        include: {
          app_user: { select: { id: true, name: true, email: true } },
          verification_document: { select: { id: true, type: true, file_ref: true, status: true, created_at: true } },
        },
      }),
    ]);
    return {
      items: rows.map((tp) => ({
        tutorId: tp.user_id.toString(),
        name: tp.app_user.name,
        email: tp.app_user.email,
        verificationState: tp.verification_state,
        documents: tp.verification_document.map((d) => ({
          id: d.id.toString(),
          type: d.type,
          fileRef: d.file_ref,
          status: d.status,
          createdAt: d.created_at.toISOString(),
        })),
      })),
      page: opts.page,
      pageSize: opts.pageSize,
      total,
    };
  }

  async approve(staffId: string, tutorId: string) {
    const tid = await this.assertTutor(tutorId);
    await this.prisma.$transaction([
      this.prisma.tutor_profile.update({
        where: { user_id: tid },
        data: { verification_state: verification_status.approved },
      }),
      this.prisma.verification_document.updateMany({
        where: { tutor_id: tid, status: doc_status.pending },
        data: { status: doc_status.approved, reviewed_by_staff_id: BigInt(staffId) },
      }),
      this.audit.log(admin_action_type.verification_approved, { staffId, targetUser: tid }),
    ]);
    await this.notifications.notify(
      tid.toString(),
      'verification_approved',
      'Verification approved',
      'Your tutor verification was approved — you are now listed in search.',
      undefined,
    );
    return { tutorId, verificationState: verification_status.approved };
  }

  async reject(staffId: string, tutorId: string, reason?: string) {
    const tid = await this.assertTutor(tutorId);
    await this.prisma.$transaction([
      this.prisma.tutor_profile.update({
        where: { user_id: tid },
        data: { verification_state: verification_status.rejected },
      }),
      this.prisma.verification_document.updateMany({
        where: { tutor_id: tid, status: doc_status.pending },
        data: { status: doc_status.rejected, reviewed_by_staff_id: BigInt(staffId) },
      }),
      this.audit.log(admin_action_type.verification_rejected, {
        staffId,
        targetUser: tid,
        detail: { reason: reason ?? null },
      }),
    ]);
    await this.notifications.notify(
      tid.toString(),
      'verification_rejected',
      'Verification rejected',
      reason ? `Your tutor verification was rejected: ${reason}` : 'Your tutor verification was rejected.',
      undefined,
    );
    return { tutorId, verificationState: verification_status.rejected };
  }

  /** Load a verification document's bytes for staff review (FR-9.4). */
  async getDocumentContent(documentId: string): Promise<StoredObject> {
    const id = toBigId(documentId, 'documentId');
    const doc = await this.prisma.verification_document.findUnique({
      where: { id },
      select: { file_ref: true },
    });
    if (!doc) throw new NotFoundException('Document not found');
    try {
      return await this.storage.getObject(doc.file_ref);
    } catch (e) {
      if (e instanceof StorageObjectNotFoundError) throw new NotFoundException('Document file not found');
      throw e;
    }
  }

  private async assertTutor(tutorId: string): Promise<bigint> {
    const tid = toBigId(tutorId, 'tutorId');
    const tp = await this.prisma.tutor_profile.findUnique({ where: { user_id: tid }, select: { user_id: true } });
    if (!tp) {
      throw new NotFoundException('Tutor not found');
    }
    return tid;
  }
}
