import { Client } from 'pg';
import { TEST_COURSE_CODES } from './global-setup';

/**
 * Removes the catalog fixtures created by global-setup, so a dev database is left exactly as
 * the product seed would leave it — empty of courses until a real tutor creates one.
 *
 * Deletes only if nothing references them. A spec that leaves a booking behind would
 * otherwise fail the FK and abort teardown; leaving the fixture in place is the lesser evil,
 * and the TST prefix makes the leftover obvious.
 */
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';

export default async function globalTeardown(): Promise<void> {
  const db = new Client({ connectionString: DB_URL });
  await db.connect();
  try {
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
