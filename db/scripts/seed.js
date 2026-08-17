#!/usr/bin/env node
/**
 * PeerTute — minimal, idempotent dev seed.
 *
 * Seeds just enough reference data to exercise the MVP: one campus hierarchy
 * (university → school → program → courses), curated meetup locations, the
 * per-institution accepted credential types (MVP = result slip + live photo),
 * and the badge catalogue (awarding logic is Phase 2; the catalogue lands now).
 *
 * Safe to re-run: every insert is an upsert on its natural-key UNIQUE constraint.
 */
'use strict';

const path = require('path');
const { Client } = require('pg');
require('dotenv').config({ path: path.resolve(__dirname, '..', '..', '.env') });

function log(msg) {
  process.stdout.write(`[seed] ${msg}\n`);
}

/** Upsert-returning helper: returns the row id even when the row already exists. */
async function upsertId(client, sql, params) {
  const { rows } = await client.query(sql, params);
  return rows[0].id;
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('[seed] DATABASE_URL is not set. Aborting.');
    process.exit(1);
  }

  const client = new Client({ connectionString });
  await client.connect();

  try {
    await client.query('BEGIN');

    const universityId = await upsertId(
      client,
      `INSERT INTO university (name) VALUES ($1)
       ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      ['Copperbelt University'],
    );

    const schoolId = await upsertId(
      client,
      `INSERT INTO school (university_id, name) VALUES ($1, $2)
       ON CONFLICT (university_id, name) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [universityId, 'School of Natural Sciences'],
    );

    const programId = await upsertId(
      client,
      // university_id is NOT NULL as of 0016 (catalog moderation). The seed missed it,
      // which went unnoticed because 0016 backfilled the column for rows that already
      // existed — so every environment seeded before that migration kept working, and only
      // a seed against an empty catalog fails. Found 2026-08-16 while clearing dummy data.
      `INSERT INTO program (school_id, university_id, name) VALUES ($1, $2, $3)
       ON CONFLICT (school_id, name) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [schoolId, universityId, 'Computer Science'],
    );

    // No seeded courses, by the project owner's decision (2026-08-17): the catalog starts
    // empty and fills from what tutors actually teach. The five demo courses that used to be
    // seeded here were placeholders from development, and leaving them in the picker would
    // have offered students courses no tutor on the platform teaches.
    //
    // This is only viable because the course picker now suggests pending courses too — a
    // tutor-created course is findable immediately (see AcademicsService.suggestCourses).
    // If that ever reverts to approved-only, an empty catalog means nobody can find anyone.
    //
    // programId above is still created: user-submitted courses need a program to hang off
    // (course.program_id is NOT NULL), and the 'General' fallback is created on demand.

    // Real Copperbelt campus meeting points, supplied by the project owner 2026-08-17.
    // These replace the four generic placeholders the seed shipped with.
    const locations = [
      'Main Library',
      'Monk Lib',
      'SMNS Lawns',
      'American Corner',
      'Norhead Theater',
      'CIV Theater',
      'Main Lecture Theater',
      'MPF',
      'ST Classes',
      'Unipod',
      'Fountain',
      'Monk Square',
      'Mingling Center',
      'BENG Lawns',
    ];
    for (const name of locations) {
      await client.query(
        `INSERT INTO meetup_location (university_id, name) VALUES ($1, $2)
         ON CONFLICT (university_id, name) DO NOTHING`,
        [universityId, name],
      );
    }

    // MVP verification (FR-3.4): stamped result slip + live-photo-to-ID selfie.
    for (const docType of ['result_slip', 'live_photo']) {
      await client.query(
        `INSERT INTO accepted_credential_type (university_id, doc_type) VALUES ($1, $2)
         ON CONFLICT (university_id, doc_type) DO NOTHING`,
        [universityId, docType],
      );
    }

    // Badge catalogue (Engagement.md §6) — seeded now, awarded in Phase 2.
    const badges = [
      ['first_session', 'First Session', 'Completed your first session.'],
      ['first_10_sessions', 'Getting Started', 'Completed 10 sessions.'],
      ['five_5star_streak', 'Crowd Favourite', 'Received five 5★ reviews in a row.'],
      ['verified_for_a_year', 'Established Tutor', 'Verified and active for a year.'],
      ['fast_responder', 'Fast Responder', 'Consistently responds to requests in under 2h.'],
    ];
    for (const [code, name, description] of badges) {
      await client.query(
        `INSERT INTO badge (code, name, description) VALUES ($1, $2, $3)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description`,
        [code, name, description],
      );
    }

    await client.query('COMMIT');

    const counts = await client.query(`
      SELECT
        (SELECT count(*) FROM university)               AS universities,
        (SELECT count(*) FROM course)                   AS courses,
        (SELECT count(*) FROM meetup_location)          AS meetup_locations,
        (SELECT count(*) FROM accepted_credential_type) AS credential_types,
        (SELECT count(*) FROM badge)                    AS badges
    `);
    log(`done. ${JSON.stringify(counts.rows[0])}`);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(`[seed] FAILED: ${err.message}`);
    process.exit(1);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(`[seed] unexpected error: ${err.stack || err.message}`);
  process.exit(1);
});
