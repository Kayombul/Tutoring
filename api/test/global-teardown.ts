import { assertLocalOnly } from './guard-local-only';
import { Client } from 'pg';
import { TEST_COURSE_CODES, runStartedAt } from './global-setup';

/**
 * Leaves the database as the product seed would leave it.
 *
 * Two things get cleaned up, and the second one exists because per-spec cleanup cannot be
 * trusted:
 *
 *  - the catalog fixtures global-setup created;
 *  - every @peertute.test account created DURING this run, plus the courses those accounts
 *    submitted.
 *
 * Specs do delete their own users in afterAll, but that only works when the run finishes and
 * the pattern matches. Neither held: an interrupted run skips afterAll entirely, and two specs
 * cleaned up a different tag than the one they created accounts with, so every green run
 * silently left users behind. Thirteen had accumulated in the owner's database before anyone
 * noticed — including the gibberish courses they had submitted, sitting in the staff approval
 * queue.
 *
 * Scoped by creation time rather than by email pattern so it can never touch an account that
 * predates the run — a hand-made test account on the dev machine survives.
 */
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';

export default async function globalTeardown(): Promise<void> {
  // Before anything connects: this suite deletes accounts, so it must never reach a real
  // database. See guard-local-only.ts.
  assertLocalOnly();

  const db = new Client({ connectionString: DB_URL });
  await db.connect();
  try {
    // Course ids belonging to this run's accounts, captured BEFORE the accounts go: the FK is
    // ON DELETE SET NULL, so deleting users first would erase the only link back to them.
    const { rows: theirCourses } = await db.query<{ id: string }>(
      `SELECT c.id
         FROM course c
         JOIN app_user u ON u.id = c.submitted_by_user_id
        WHERE u.email LIKE '%@peertute.test'
          AND u.created_at >= $1`,
      [runStartedAt],
    );

    await db.query(
      `DELETE FROM app_user WHERE email LIKE '%@peertute.test' AND created_at >= $1`,
      [runStartedAt],
    );

    const ids = theirCourses.map((r) => r.id);
    if (ids.length > 0) {
      // Only if nothing survived that still points at them — a leftover booking means the row
      // is real history now, and losing it would be worse than an untidy catalog.
      await db.query(
        `DELETE FROM course c
          WHERE c.id = ANY($1::bigint[])
            AND NOT EXISTS (SELECT 1 FROM booking_session b WHERE b.course_id = c.id)
            AND NOT EXISTS (SELECT 1 FROM group_session g WHERE g.course_id = c.id)
            AND NOT EXISTS (SELECT 1 FROM tutoring_request r WHERE r.course_id = c.id)
            AND NOT EXISTS (SELECT 1 FROM tutor_specialization s WHERE s.course_id = c.id)`,
        [ids],
      );
    }

    // Orphaned placeholder-coded courses.
    //
    // A spec's own afterAll usually deletes its users before this teardown runs, and
    // course.submitted_by_user_id is ON DELETE SET NULL — so the trail back to the test
    // account is already gone by now and the id sweep above cannot see them. A `#` code with
    // no submitter is by definition a leftover: real submissions have a submitter, and if
    // that person deleted their account the course is orphaned anyway.
    await db.query(
      `DELETE FROM course c
        WHERE c.code LIKE '#%'
          AND c.submitted_by_user_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM booking_session b WHERE b.course_id = c.id)
          AND NOT EXISTS (SELECT 1 FROM group_session g WHERE g.course_id = c.id)
          AND NOT EXISTS (SELECT 1 FROM tutoring_request r WHERE r.course_id = c.id)
          AND NOT EXISTS (SELECT 1 FROM tutor_specialization s WHERE s.course_id = c.id)`,
    );

    await db.query(
      `DELETE FROM course c
        WHERE c.code = ANY($1::text[])
          AND NOT EXISTS (SELECT 1 FROM booking_session b WHERE b.course_id = c.id)
          AND NOT EXISTS (SELECT 1 FROM group_session g WHERE g.course_id = c.id)
          AND NOT EXISTS (SELECT 1 FROM tutoring_request r WHERE r.course_id = c.id)
          AND NOT EXISTS (SELECT 1 FROM tutor_specialization s WHERE s.course_id = c.id)`,
      [[...TEST_COURSE_CODES]],
    );
  } finally {
    await db.end();
  }
}
