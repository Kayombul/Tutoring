import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ConfigService } from '@nestjs/config';
import { toBigId } from '../common/ids';
import { isAutoApproveTutors } from '../common/feature-flags';
import { UpdateStudentProfileDto } from './dto/update-student-profile.dto';
import { TutorRegistrationDto } from './dto/tutor-registration.dto';
import { UpdateTutorProfileDto } from './dto/update-tutor-profile.dto';
import { SubmitVerificationDto } from './dto/submit-verification.dto';
import { doc_type, verification_status } from '../generated/prisma/client';
import { STORAGE_PROVIDER } from '../storage/storage.provider';
import type { StorageProvider } from '../storage/storage.provider';

interface ResolvedHierarchy {
  universityId: bigint | null;
  schoolId: bigint | null;
  programId: bigint | null;
}

@Injectable()
export class ProfilesService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly config: ConfigService,
  ) {}

  // --- Student ---

  async getStudentProfile(userId: string) {
    const p = await this.prisma.student_profile.findUnique({
      where: { user_id: toBigId(userId) },
      include: { university: true, school: true, program: true },
    });
    if (!p) {
      throw new NotFoundException('Student profile not found');
    }
    return {
      userId: p.user_id.toString(),
      university: p.university
        ? { id: p.university.id.toString(), name: p.university.name }
        : null,
      school: p.school
        ? { id: p.school.id.toString(), name: p.school.name }
        : null,
      program: p.program
        ? { id: p.program.id.toString(), name: p.program.name }
        : null,
      bio: p.bio,
    };
  }

  async updateStudentProfile(userId: string, dto: UpdateStudentProfileDto) {
    const uid = toBigId(userId);
    const existing = await this.prisma.student_profile.findUnique({
      where: { user_id: uid },
    });
    if (!existing) {
      throw new NotFoundException('Student profile not found');
    }

    // Merge provided ids over current, then validate/derive the resulting hierarchy.
    const merged = {
      universityId:
        dto.universityId ?? existing.university_id?.toString() ?? null,
      schoolId: dto.schoolId ?? existing.school_id?.toString() ?? null,
      programId: dto.programId ?? existing.program_id?.toString() ?? null,
    };
    const resolved = await this.resolveHierarchy(merged);

    await this.prisma.student_profile.update({
      where: { user_id: uid },
      data: {
        university_id: resolved.universityId,
        school_id: resolved.schoolId,
        program_id: resolved.programId,
        ...(dto.bio !== undefined ? { bio: dto.bio } : {}),
      },
    });
    return this.getStudentProfile(userId);
  }

  // --- Tutor ---

  async registerTutor(userId: string, dto: TutorRegistrationDto) {
    const uid = toBigId(userId);
    const existing = await this.prisma.tutor_profile.findUnique({
      where: { user_id: uid },
    });
    if (existing) {
      throw new ConflictException('Already registered as a tutor');
    }

    const universityId = toBigId(dto.universityId, 'universityId');
    await this.assertUniversityExists(universityId);
    const courseIds = await this.resolveCourseIds(dto.courseIds ?? []);
    const preferredMeetupLocationId = dto.preferredMeetupLocationId
      ? await this.resolvePreferredMeetupLocationId(dto.preferredMeetupLocationId, universityId)
      : null;

    await this.prisma.$transaction([
      this.prisma.app_user.update({
        where: { id: uid },
        data: { is_tutor: true },
      }),
      this.prisma.tutor_profile.create({
        data: {
          user_id: uid,
          university_id: universityId,
          default_rate: dto.defaultRate ?? null,
          default_hours: dto.defaultHours ?? null,
          online_rate: dto.onlineRate ?? null,
          preferred_meetup_location_id: preferredMeetupLocationId,
          bio: dto.bio ?? null,
          year_of_study: dto.yearOfStudy ?? null,
          // trial clock intentionally NOT started here — it starts at the first confirmed
          // booking (FR-7.1). subscription state defaults in the schema.
          //
          // TEMPORARY (2026-08-16): with AUTO_APPROVE_TUTORS=true every new tutor is approved
          // on the spot, so they can appear in search immediately during the pre-academic-year
          // launch. Nobody reviews their ID or result slip — the badge means "registered", not
          // "vetted". Revert in December by unsetting the env var; the staff review queue and
          // the verification screens are untouched and start working again immediately.
          ...(isAutoApproveTutors(this.config)
            ? { verification_state: verification_status.approved }
            : {}),
        },
      }),
      this.prisma.tutor_specialization.createMany({
        data: courseIds.map((course_id) => ({ tutor_id: uid, course_id })),
        skipDuplicates: true,
      }),
    ]);

    return this.getTutorProfile(userId);
  }

  async getTutorProfile(userId: string) {
    const p = await this.prisma.tutor_profile.findUnique({
      where: { user_id: toBigId(userId) },
      include: {
        university: true,
        meetup_location: true,
        review: {
          include: {
            booking_session: { include: { course: true } },
            group_session: { include: { course: true } },
          },
        },
        tutor_specialization: {
          include: { course: true },
          orderBy: { course_id: 'asc' },
        },
      },
    });
    if (!p) {
      throw new NotFoundException('Tutor profile not found');
    }
    return {
      userId: p.user_id.toString(),
      university: p.university
        ? { id: p.university.id.toString(), name: p.university.name }
        : null,
      verificationState: p.verification_state,
      defaultRate: p.default_rate == null ? null : Number(p.default_rate),
      defaultHours: p.default_hours,
      onlineRate: p.online_rate == null ? null : Number(p.online_rate),
      preferredMeetupLocation: p.meetup_location
        ? { id: p.meetup_location.id.toString(), name: p.meetup_location.name }
        : null,
      featuredReview: p.review
        ? {
            id: p.review.id.toString(),
            rating: p.review.rating,
            comment: p.review.comment,
            courseLabel: (() => {
              const course = p.review.booking_session?.course ?? p.review.group_session?.course;
              return course ? `${course.code} · ${course.title}` : null;
            })(),
          }
        : null,
      bio: p.bio,
      yearOfStudy: p.year_of_study,
      subscriptionState: p.subscription_state,
      strikeCount: p.strike_count,
      noShowCount: p.no_show_count,
      engagementBoost: Number(p.engagement_boost),
      specializations: p.tutor_specialization.map((ts) => ({
        id: ts.course.id.toString(),
        code: ts.course.code,
        title: ts.course.title,
      })),
    };
  }

  async updateTutorProfile(userId: string, dto: UpdateTutorProfileDto) {
    const uid = toBigId(userId);
    const existing = await this.prisma.tutor_profile.findUnique({
      where: { user_id: uid },
    });
    if (!existing) {
      throw new NotFoundException(
        'Tutor profile not found — register as a tutor first',
      );
    }

    let universityId: bigint | undefined;
    if (dto.universityId !== undefined) {
      universityId = toBigId(dto.universityId, 'universityId');
      await this.assertUniversityExists(universityId);
    }

    // Note: changing universityId alone does not re-validate an already-set
    // preferred_meetup_location_id against the new campus — no Flutter screen
    // exposes changing university post-registration today, so this is an
    // accepted boundary rather than a fix, but flagging it here for whoever
    // eventually builds that flow.
    let preferredMeetupLocationId: bigint | undefined;
    if (dto.preferredMeetupLocationId !== undefined) {
      const effectiveUniversityId = universityId ?? existing.university_id;
      if (!effectiveUniversityId) {
        throw new BadRequestException(
          'Set a university before a preferred meetup location',
        );
      }
      preferredMeetupLocationId = await this.resolvePreferredMeetupLocationId(
        dto.preferredMeetupLocationId,
        effectiveUniversityId,
      );
    }

    let featuredReviewId: bigint | null | undefined;
    if (dto.featuredReviewId !== undefined) {
      if (dto.featuredReviewId === null) {
        featuredReviewId = null;
      } else {
        const rid = toBigId(dto.featuredReviewId, 'featuredReviewId');
        const review = await this.prisma.review.findUnique({ where: { id: rid } });
        if (!review || review.target_id !== uid) {
          throw new BadRequestException('You can only feature a review you received');
        }
        featuredReviewId = rid;
      }
    }

    await this.prisma.tutor_profile.update({
      where: { user_id: uid },
      data: {
        ...(universityId !== undefined ? { university_id: universityId } : {}),
        ...(dto.defaultRate !== undefined
          ? { default_rate: dto.defaultRate }
          : {}),
        ...(dto.defaultHours !== undefined
          ? { default_hours: dto.defaultHours }
          : {}),
        ...(dto.onlineRate !== undefined
          ? { online_rate: dto.onlineRate }
          : {}),
        ...(preferredMeetupLocationId !== undefined
          ? { preferred_meetup_location_id: preferredMeetupLocationId }
          : {}),
        ...(featuredReviewId !== undefined ? { featured_review_id: featuredReviewId } : {}),
        ...(dto.bio !== undefined ? { bio: dto.bio } : {}),
        ...(dto.yearOfStudy !== undefined ? { year_of_study: dto.yearOfStudy } : {}),
      },
    });
    return this.getTutorProfile(userId);
  }

  async setSpecializations(userId: string, courseIdStrings: string[]) {
    const uid = toBigId(userId);
    await this.assertTutorExists(uid);
    const courseIds = await this.resolveCourseIds(courseIdStrings);

    // Replace the whole set atomically.
    await this.prisma.$transaction([
      this.prisma.tutor_specialization.deleteMany({ where: { tutor_id: uid } }),
      this.prisma.tutor_specialization.createMany({
        data: courseIds.map((course_id) => ({ tutor_id: uid, course_id })),
        skipDuplicates: true,
      }),
    ]);
    return this.getTutorProfile(userId);
  }

  /**
   * Submit verification documents (FR-3.4): a stamped result slip + a live-photo-to-ID
   * selfie. Moves the tutor to 'pending' for staff review in the admin app. Re-submitting
   * replaces any prior pending documents; the superseded documents' bytes are purged from
   * storage on a best-effort basis after the DB swap commits.
   */
  async submitVerification(userId: string, dto: SubmitVerificationDto) {
    const uid = toBigId(userId);
    await this.assertTutorExists(uid);

    const prefix = `verification/${uid}/`;
    for (const ref of [dto.resultSlipRef, dto.livePhotoRef]) {
      if (!ref.startsWith(prefix)) {
        throw new BadRequestException(
          'Document reference does not belong to you',
        );
      }
    }

    // Capture the keys of any prior pending docs so we can purge their bytes after the swap.
    const superseded = await this.prisma.verification_document.findMany({
      where: { tutor_id: uid, status: 'pending' },
      select: { file_ref: true },
    });

    await this.prisma.$transaction([
      this.prisma.verification_document.deleteMany({
        where: { tutor_id: uid, status: 'pending' },
      }),
      this.prisma.verification_document.create({
        data: {
          tutor_id: uid,
          type: doc_type.result_slip,
          file_ref: dto.resultSlipRef,
        },
      }),
      this.prisma.verification_document.create({
        data: {
          tutor_id: uid,
          type: doc_type.live_photo,
          file_ref: dto.livePhotoRef,
        },
      }),
      this.prisma.tutor_profile.update({
        where: { user_id: uid },
        data: { verification_state: verification_status.pending },
      }),
    ]);

    // Best-effort: never fail the submit because an orphaned blob could not be deleted.
    for (const doc of superseded) {
      if (
        doc.file_ref === dto.resultSlipRef ||
        doc.file_ref === dto.livePhotoRef
      )
        continue;
      try {
        await this.storage.delete(doc.file_ref);
      } catch {
        /* orphan cleanup is non-critical */
      }
    }
    return this.getTutorProfile(userId);
  }

  // --- helpers ---

  /**
   * Validate a (university, school, program) selection for existence and consistency,
   * deriving the higher levels from the program/school when they are set. Returns the
   * resolved BigInt ids (nulls preserved for unset levels).
   */
  private async resolveHierarchy(input: {
    universityId: string | null;
    schoolId: string | null;
    programId: string | null;
  }): Promise<ResolvedHierarchy> {
    let universityId = input.universityId
      ? toBigId(input.universityId, 'universityId')
      : null;
    let schoolId = input.schoolId ? toBigId(input.schoolId, 'schoolId') : null;
    const programId = input.programId
      ? toBigId(input.programId, 'programId')
      : null;

    if (programId !== null) {
      const program = await this.prisma.program.findUnique({
        where: { id: programId },
      });
      if (!program) {
        throw new BadRequestException('program not found');
      }
      if (schoolId !== null && program.school_id !== schoolId) {
        throw new BadRequestException(
          'program does not belong to the given school',
        );
      }
      // school is retired as a user-facing concept (see the input-experience-redesign
      // design doc) — program now carries its own university_id directly, so school no
      // longer needs to be resolved here at all; it stays null for programs created
      // after that change (school_id is nullable on program going forward).
      schoolId = program.school_id;
      if (
        universityId !== null &&
        program.university_id !== universityId
      ) {
        throw new BadRequestException(
          'program does not belong to the given university',
        );
      }
      universityId = program.university_id;
    } else if (schoolId !== null) {
      const school = await this.prisma.school.findUnique({
        where: { id: schoolId },
      });
      if (!school) {
        throw new BadRequestException('school not found');
      }
      if (universityId !== null && school.university_id !== universityId) {
        throw new BadRequestException(
          'school does not belong to the given university',
        );
      }
      universityId = school.university_id;
    } else if (universityId !== null) {
      await this.assertUniversityExists(universityId);
    }

    return { universityId, schoolId, programId };
  }

  /** Validate every course id exists; return them as BigInts (deduplicated). */
  private async resolveCourseIds(courseIdStrings: string[]): Promise<bigint[]> {
    const ids = [...new Set(courseIdStrings)].map((c) =>
      toBigId(c, 'courseId'),
    );
    if (ids.length === 0) {
      return [];
    }
    const found = await this.prisma.course.findMany({
      where: { id: { in: ids } },
      select: { id: true },
    });
    if (found.length !== ids.length) {
      throw new BadRequestException('one or more courseIds do not exist');
    }
    return ids;
  }

  private async resolvePreferredMeetupLocationId(
    idString: string,
    universityId: bigint,
  ): Promise<bigint> {
    const id = toBigId(idString, 'preferredMeetupLocationId');
    const loc = await this.prisma.meetup_location.findUnique({ where: { id } });
    if (!loc || !loc.is_active) {
      throw new BadRequestException('Meetup location not found');
    }
    if (loc.university_id !== universityId) {
      throw new BadRequestException("Meetup location is not on the tutor's campus");
    }
    return id;
  }

  private async assertUniversityExists(id: bigint): Promise<void> {
    const found = await this.prisma.university.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!found) {
      throw new BadRequestException('university not found');
    }
  }

  private async assertTutorExists(userId: bigint): Promise<void> {
    const found = await this.prisma.tutor_profile.findUnique({
      where: { user_id: userId },
      select: { user_id: true },
    });
    if (!found) {
      throw new NotFoundException(
        'Tutor profile not found — register as a tutor first',
      );
    }
  }
}
