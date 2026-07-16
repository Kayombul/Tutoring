import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';

/**
 * Read-only access to the curated academic hierarchy and campus reference data
 * (university → school → program → course, plus meetup locations). This data is
 * seeded per campus; there are no write endpoints in the user API.
 */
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
      schoolId: p.school_id.toString(),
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
