import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';
import { Prisma } from '../generated/prisma/client';

/** Similarity threshold for "close enough to just reuse without asking" — used by the
 *  resolve endpoints once a user has already committed free text (past the point of
 *  picking a suggestion). Deliberately stricter than SUGGEST_THRESHOLD below, which only
 *  has to be loose enough to surface candidates while the user is still typing. */
const RESOLVE_THRESHOLD = 0.6;
const SUGGEST_THRESHOLD = 0.2;
const PROMOTION_ENDORSEMENT_COUNT = 2;

/**
 * Read-only access to the curated academic hierarchy and campus reference data
 * (university → school → program → course, plus meetup locations). This data is
 * seeded per campus; there are no write endpoints in the user API.
 */

/**
 * Split free-typed course text into a code and a title.
 *
 * "CS460 - Internet Technology" means code CS460, title Internet Technology. When no
 * code-like token is present the whole string stays as the title and the code becomes a
 * hidden placeholder: `code` is UNIQUE per program so it cannot be blank, but a leading `#`
 * marks it as "not a real code" and the clients render the title on its own.
 */
export function splitCourseText(text: string): { code: string; title: string } {
  const trimmed = text.trim();
  const m = /^([A-Za-z]{2,4})\s?(\d{3,4})\b[\s\-\u2013\u2014:.]*(.*)$/.exec(trimmed);
  if (m) {
    const code = `${m[1].toUpperCase()}${m[2]}`;
    // Code with nothing after it: keep the full text as the title rather than leaving a
    // blank name in the picker.
    return { code, title: m[3].trim().length > 0 ? m[3].trim() : trimmed };
  }
  return {
    code: `#${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase().slice(0, 20),
    title: trimmed,
  };
}

/**
 * Both halves of a course must be present before we will create one.
 *
 * A code alone ("CS460") gives the catalogue an entry nobody can recognise in a picker; a
 * name alone ("Internet Technology") gets an invented placeholder code and produces the
 * gibberish entries that reached the admin console. Either way the catalogue is polluted by
 * a submission that is cheap to make and expensive to clean up, and every student who
 * searches afterwards sees it.
 *
 * This gates *creation only*. Matching an existing course still accepts a bare code, because
 * typing "CS460" to find a course that already exists is entirely reasonable.
 */
export function assertCourseTextComplete(text: string): void {
  const trimmed = text.trim();
  const m = /^([A-Za-z]{2,4})\s?(\d{3,4})\b[\s\-\u2013\u2014:.]*(.*)$/.exec(trimmed);
  if (!m) {
    throw new BadRequestException(
      'Include the course code as well as the name, for example "CS460 Internet Technology".',
    );
  }
  if (m[3].trim().length < 3) {
    throw new BadRequestException(
      'Include the course name as well as the code, for example "CS460 Internet Technology".',
    );
  }
}

@Injectable()
export class AcademicsService {
  constructor(private readonly prisma: PrismaService) {}

  async listUniversities() {
    const rows = await this.prisma.university.findMany({ orderBy: { name: 'asc' } });
    return rows.map((u) => ({ id: u.id.toString(), name: u.name }));
  }

  async listSchools(universityId: string) {
    const uniId = toBigId(universityId, 'universityId');
    await this.assertExists('university', uniId, 'University');
    const rows = await this.prisma.school.findMany({
      where: { university_id: uniId },
      orderBy: { name: 'asc' },
    });
    return rows.map((s) => ({
      id: s.id.toString(),
      name: s.name,
      universityId: s.university_id.toString(),
    }));
  }

  async listPrograms(schoolId: string) {
    const sid = toBigId(schoolId, 'schoolId');
    await this.assertExists('school', sid, 'School');
    const rows = await this.prisma.program.findMany({
      where: { school_id: sid },
      orderBy: { name: 'asc' },
    });
    return rows.map((p) => ({
      id: p.id.toString(),
      name: p.name,
      // Filtered by this exact school_id above, so it can't be null here even though the
      // column is nullable now that School is retired as a user-facing concept.
      schoolId: p.school_id!.toString(),
    }));
  }

  async listCourses(programId: string) {
    const pid = toBigId(programId, 'programId');
    await this.assertExists('program', pid, 'Program');
    const rows = await this.prisma.course.findMany({
      where: { program_id: pid },
      orderBy: { code: 'asc' },
    });
    return rows.map((c) => ({
      id: c.id.toString(),
      code: c.code,
      title: c.title,
      programId: c.program_id.toString(),
    }));
  }

  async listMeetupLocations(universityId: string) {
    const uniId = toBigId(universityId, 'universityId');
    await this.assertExists('university', uniId, 'University');
    const rows = await this.prisma.meetup_location.findMany({
      where: { university_id: uniId, is_active: true },
      orderBy: { name: 'asc' },
    });
    return rows.map((m) => ({ id: m.id.toString(), name: m.name }));
  }

  /** The single seeded university — every screen that used to show a University picker
   *  now just resolves to this instead of asking (single-campus launch, see
   *  documentation/specs/2026-07-28-input-experience-redesign-design.md). */
  async primaryUniversityId(): Promise<bigint> {
    const uni = await this.prisma.university.findFirst({ orderBy: { id: 'asc' } });
    if (!uni) {
      throw new NotFoundException('No university configured');
    }
    return uni.id;
  }

  /** Catch-all program new pending courses attach to when the caller has no specific
   *  program context (e.g. a tutoring request's course field) — program is retired as a
   *  meaningful grouping for courses (see design doc), so this is just schema plumbing to
   *  satisfy course.program_id's NOT NULL FK, not a user-facing concept. */
  private async fallbackProgramId(universityId: bigint): Promise<bigint> {
    const existing = await this.prisma.program.findFirst({
      where: { university_id: universityId, name: 'General', status: 'approved' },
    });
    if (existing) return existing.id;
    const created = await this.prisma.program.create({
      data: { name: 'General', university_id: universityId, status: 'approved' },
    });
    return created.id;
  }

  async suggestPrograms(q: string) {
    const text = q?.trim() ?? '';
    if (text.length < 2) return { items: [] };
    const universityId = await this.primaryUniversityId();
    const rows = await this.prisma.$queryRaw<{ id: bigint; name: string }[]>(Prisma.sql`
      SELECT id, name FROM program
      WHERE university_id = ${universityId} AND status = 'approved'::catalog_status
        AND similarity(name, ${text}) > ${SUGGEST_THRESHOLD}
      ORDER BY similarity(name, ${text}) DESC LIMIT 8
    `);
    return { items: rows.map((r) => ({ id: r.id.toString(), name: r.name })) };
  }

  async suggestCourses(q: string) {
    const text = q?.trim() ?? '';
    if (text.length < 2) return { items: [] };
    // Pending courses are suggested too, not just approved ones.
    //
    // A tutor who registers for a course that is not in the seeded catalog creates it as
    // `pending`, and it stays pending until two different users endorse it. Suggesting only
    // approved courses meant a student typing that exact code got nothing back, could not
    // select the course, and therefore could not find the tutor at all — the tutor was
    // invisible despite being approved and listed. With a small seeded catalog that is the
    // common case, not the edge case (found during the two-device run, 2026-08-17).
    //
    // Rejected rows stay excluded: those were reviewed and thrown out deliberately. Approved
    // rows still outrank pending ones at equal similarity, so the curated catalog leads.
    const rows = await this.prisma.$queryRaw<{ id: bigint; code: string; title: string }[]>(Prisma.sql`
      SELECT id, code, title,
             GREATEST(similarity(code, ${text}), similarity(title, ${text})) AS sim,
             (status = 'approved'::catalog_status) AS is_approved
      FROM course
      WHERE rejected_at IS NULL
        AND GREATEST(similarity(code, ${text}), similarity(title, ${text})) > ${SUGGEST_THRESHOLD}
      ORDER BY is_approved DESC, sim DESC LIMIT 8
    `);
    return { items: rows.map((r) => ({ id: r.id.toString(), code: r.code, title: r.title })) };
  }

  /** Resolves free-typed program text to a real id: reuse an approved match if close
   *  enough, otherwise reuse (and endorse) a pending match, otherwise create a new
   *  pending row and endorse it. Endorsing promotes to approved once 2 distinct users
   *  have endorsed the same row. */
  async resolveProgram(userId: string, text: string) {
    const uid = toBigId(userId);
    const universityId = await this.primaryUniversityId();
    const trimmed = text.trim();
    if (!trimmed) {
      throw new BadRequestException('text is required');
    }

    const approved = await this.prisma.$queryRaw<{ id: bigint; name: string }[]>(Prisma.sql`
      SELECT id, name FROM program
      WHERE university_id = ${universityId} AND status = 'approved'::catalog_status
        AND similarity(name, ${trimmed}) > ${RESOLVE_THRESHOLD}
      ORDER BY similarity(name, ${trimmed}) DESC LIMIT 1
    `);
    if (approved[0]) {
      return { id: approved[0].id.toString(), name: approved[0].name, status: 'approved' as const };
    }

    const pending = await this.prisma.$queryRaw<{ id: bigint; name: string }[]>(Prisma.sql`
      SELECT id, name FROM program
      WHERE university_id = ${universityId} AND status = 'pending'::catalog_status AND rejected_at IS NULL
        AND similarity(name, ${trimmed}) > ${RESOLVE_THRESHOLD}
      ORDER BY similarity(name, ${trimmed}) DESC LIMIT 1
    `);
    if (pending[0]) {
      const status = await this.endorseProgram(pending[0].id, uid);
      return { id: pending[0].id.toString(), name: pending[0].name, status };
    }

    const created = await this.prisma.program.create({
      data: { name: trimmed, university_id: universityId, status: 'pending', submitted_by_user_id: uid },
    });
    await this.endorseProgram(created.id, uid);
    return { id: created.id.toString(), name: created.name, status: 'pending' as const };
  }

  /** Same resolution flow for courses. `programId` is only used to attach a brand-new
   *  pending row's required program_id FK — matching itself is not program-scoped (the
   *  same course can legitimately sit under more than one program). */
  async resolveCourse(userId: string, text: string, programId?: string) {
    const uid = toBigId(userId);
    const trimmed = text.trim();
    if (!trimmed) {
      throw new BadRequestException('text is required');
    }

    const approved = await this.prisma.$queryRaw<{ id: bigint; code: string; title: string }[]>(Prisma.sql`
      SELECT id, code, title, GREATEST(similarity(code, ${trimmed}), similarity(title, ${trimmed})) AS sim FROM course
      WHERE status = 'approved'::catalog_status
        AND GREATEST(similarity(code, ${trimmed}), similarity(title, ${trimmed})) > ${RESOLVE_THRESHOLD}
      ORDER BY sim DESC LIMIT 1
    `);
    if (approved[0]) {
      return { id: approved[0].id.toString(), code: approved[0].code, title: approved[0].title, status: 'approved' as const };
    }

    const pending = await this.prisma.$queryRaw<{ id: bigint; code: string; title: string }[]>(Prisma.sql`
      SELECT id, code, title, GREATEST(similarity(code, ${trimmed}), similarity(title, ${trimmed})) AS sim FROM course
      WHERE status = 'pending'::catalog_status AND rejected_at IS NULL
        AND GREATEST(similarity(code, ${trimmed}), similarity(title, ${trimmed})) > ${RESOLVE_THRESHOLD}
      ORDER BY sim DESC LIMIT 1
    `);
    if (pending[0]) {
      const status = await this.endorseCourse(pending[0].id, uid);
      return { id: pending[0].id.toString(), code: pending[0].code, title: pending[0].title, status };
    }

    const universityId = await this.primaryUniversityId();
    const resolvedProgramId = programId ? toBigId(programId, 'programId') : await this.fallbackProgramId(universityId);
    // Students almost always type the code together with the name — "CS460 - Internet
    // Technology", "MAT1100 Calculus". Split that into a real code and a real title rather
    // than dumping both into the title and inventing an opaque one, which is what produced
    // picker entries like "PMSXPB96VPSZY · CS460 - Internet Technology".
    //
    // An earlier attempt derived the code from a truncated title and collided whenever two
    // submissions shared a long prefix ("Introduction to X ..."). Parsing the leading code
    // token avoids that: the token is the part students already treat as the identifier.
    // Nothing existing matched, so this call is about to create a catalogue entry. Only now
    // does the full "code and name" rule apply — everything above was matching, where a bare
    // code is a perfectly normal thing to type.
    assertCourseTextComplete(trimmed);
    const parsed = splitCourseText(trimmed);
    const created = await this.prisma.course.create({
      data: {
        code: parsed.code,
        title: parsed.title,
        program_id: resolvedProgramId,
        status: 'pending',
        submitted_by_user_id: uid,
      },
    });
    await this.endorseCourse(created.id, uid);
    return { id: created.id.toString(), code: created.code, title: created.title, status: 'pending' as const };
  }

  private async endorseProgram(programId: bigint, userId: bigint): Promise<'approved' | 'pending'> {
    await this.prisma.program_endorsement.upsert({
      where: { program_id_user_id: { program_id: programId, user_id: userId } },
      create: { program_id: programId, user_id: userId },
      update: {},
    });
    const count = await this.prisma.program_endorsement.count({ where: { program_id: programId } });
    if (count >= PROMOTION_ENDORSEMENT_COUNT) {
      await this.prisma.program.update({ where: { id: programId }, data: { status: 'approved' } });
      return 'approved';
    }
    return 'pending';
  }

  private async endorseCourse(courseId: bigint, userId: bigint): Promise<'approved' | 'pending'> {
    await this.prisma.course_endorsement.upsert({
      where: { course_id_user_id: { course_id: courseId, user_id: userId } },
      create: { course_id: courseId, user_id: userId },
      update: {},
    });
    const count = await this.prisma.course_endorsement.count({ where: { course_id: courseId } });
    if (count >= PROMOTION_ENDORSEMENT_COUNT) {
      await this.prisma.course.update({ where: { id: courseId }, data: { status: 'approved' } });
      return 'approved';
    }
    return 'pending';
  }

  /** Narrow existence check used to give 404s on unknown parent ids. */
  private async assertExists(
    model: 'university' | 'school' | 'program',
    id: bigint,
    label: string,
  ): Promise<void> {
    const found =
      model === 'university'
        ? await this.prisma.university.findUnique({ where: { id }, select: { id: true } })
        : model === 'school'
          ? await this.prisma.school.findUnique({ where: { id }, select: { id: true } })
          : await this.prisma.program.findUnique({ where: { id }, select: { id: true } });
    if (!found) {
      throw new NotFoundException(`${label} not found`);
    }
  }
}
