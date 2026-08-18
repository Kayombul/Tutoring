import { assertLocalOnly } from './guard-local-only';
import { Client } from 'pg';

/**
 * Test-suite catalog fixtures.
 *
 * The e2e specs used to rely on the courses the product seed created. That seed stopped
 * creating any (2026-08-17: the catalog now starts empty and fills from what tutors actually
 * teach), which left eighteen specs reading `courses.body[0]` of an empty list.
 *
 * Tests own their fixtures rather than borrowing the product's: these rows are created here
 * and removed in global-teardown, so a normal `npm run seed` database stays empty and the
 * suite still has something to book against. The `TST` prefix makes them obvious if a crashed
 * run ever leaves them behind.
 */
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';

export const TEST_COURSE_CODES = ['TST101', 'TST102', 'TST103'] as const;

/**
 * When this run began. Teardown deletes test accounts created at or after this instant, which
 * is what keeps the sweep from touching anything that was already on the machine — a
 * hand-made account used for manual testing survives a suite run.
 *
 * Captured at module load rather than inside globalSetup so teardown sees the same value:
 * Jest imports both files into the same process.
 */
export const runStartedAt = new Date();

export default async function globalSetup(): Promise<void> {
  // Before anything connects: this suite deletes accounts, so it must never reach a real
  // database. See guard-local-only.ts.
  assertLocalOnly();

  const db = new Client({ connectionString: DB_URL });
  await db.connect();
  try {
    const { rows: unis } = await db.query(`SELECT id FROM university ORDER BY id LIMIT 1`);
    if (unis.length === 0) {
      throw new Error('No university seeded — run `npm run seed` in db/ before the e2e suite.');
    }
    const universityId = unis[0].id;

    // Reuse whatever program exists so the specs' school→program→course walk still works.
    const { rows: programs } = await db.query(
      `SELECT id FROM program WHERE university_id = $1 AND status = 'approved' ORDER BY id LIMIT 1`,
      [universityId],
    );
    if (programs.length === 0) {
      throw new Error('No program seeded — run `npm run seed` in db/ before the e2e suite.');
    }
    const programId = programs[0].id;

    for (const [i, code] of TEST_COURSE_CODES.entries()) {
      await db.query(
        `INSERT INTO course (program_id, code, title, status)
         VALUES ($1, $2, $3, 'approved')
         ON CONFLICT (program_id, code) DO UPDATE SET status = 'approved'`,
        [programId, code, `Test Course ${i + 1}`],
      );
    }
  } finally {
    await db.end();
  }
}
