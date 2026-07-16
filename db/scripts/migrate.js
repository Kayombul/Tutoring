#!/usr/bin/env node
/**
 * PeerTute — thin SQL migration runner.
 *
 * The raw SQL files in db/migrations/ are the single source of truth (the schema
 * is the contract). This runner applies any not-yet-applied migration in filename
 * order, tracking what's been run in a schema_migrations ledger. No ORM owns the
 * schema — Prisma is used queries-only, introspected from whatever this produces.
 *
 * Each migration file manages its own BEGIN/COMMIT. To keep the file + its ledger
 * row atomic, we strip the file's own top-level BEGIN;/COMMIT; and wrap the whole
 * thing (SQL + ledger insert) in one transaction we control.
 *
 * Usage:
 *   node scripts/migrate.js            apply pending migrations
 *   node scripts/migrate.js --status   show applied/pending, apply nothing
 *
 * Reads DATABASE_URL from the environment (or ../.env at the repo root).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');

// Load the repo-root .env (single dev source of truth for DATABASE_URL).
require('dotenv').config({ path: path.resolve(__dirname, '..', '..', '.env') });

const MIGRATIONS_DIR = path.resolve(__dirname, '..', 'migrations');
const STATUS_ONLY = process.argv.includes('--status');

function log(msg) {
  process.stdout.write(`[migrate] ${msg}\n`);
}

function migrationFiles() {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort(); // 0001_, 0002_, ... lexical order == apply order
}

function checksum(sql) {
  return crypto.createHash('sha256').update(sql).digest('hex');
}

/**
 * Remove the file's own outermost transaction control so we can wrap it in ours.
 * We only strip lines that are exactly `BEGIN;` / `COMMIT;` (trimmed), which is
 * how every PeerTute migration brackets itself. Statement-internal text is untouched.
 */
function stripOuterTransaction(sql) {
  return sql
    .split('\n')
    .filter((line) => !/^\s*(BEGIN|COMMIT)\s*;\s*$/i.test(line))
    .join('\n');
}

async function ensureLedger(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename    TEXT PRIMARY KEY,
      checksum    TEXT        NOT NULL,
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
}

async function appliedSet(client) {
  const { rows } = await client.query('SELECT filename, checksum FROM schema_migrations');
  return new Map(rows.map((r) => [r.filename, r.checksum]));
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('[migrate] DATABASE_URL is not set (checked env and repo-root .env). Aborting.');
    process.exit(1);
  }

  const client = new Client({ connectionString });
  await client.connect();

  try {
    await ensureLedger(client);
    const applied = await appliedSet(client);
    const files = migrationFiles();

    if (files.length === 0) {
      log(`no .sql files found in ${MIGRATIONS_DIR}`);
      return;
    }

    log(`found ${files.length} migration file(s); ${applied.size} already applied.`);

    let pendingCount = 0;
    for (const file of files) {
      const full = path.join(MIGRATIONS_DIR, file);
      const sql = fs.readFileSync(full, 'utf8');
      const sum = checksum(sql);

      if (applied.has(file)) {
        if (applied.get(file) !== sum) {
          console.error(
            `[migrate] CHECKSUM MISMATCH for ${file}: an applied migration was edited after the fact. ` +
              `Migrations are immutable — create a new migration instead. Aborting.`,
          );
          process.exit(1);
        }
        log(`  ✓ ${file} (already applied)`);
        continue;
      }

      pendingCount += 1;

      if (STATUS_ONLY) {
        log(`  • ${file} (pending)`);
        continue;
      }

      log(`  → applying ${file} ...`);
      await client.query('BEGIN');
      try {
        await client.query(stripOuterTransaction(sql));
        await client.query('INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)', [
          file,
          sum,
        ]);
        await client.query('COMMIT');
        log(`  ✓ ${file} applied`);
      } catch (err) {
        await client.query('ROLLBACK');
        console.error(`[migrate] FAILED on ${file}: ${err.message}`);
        console.error('[migrate] rolled back; no partial state committed for this migration.');
        process.exit(1);
      }
    }

    if (STATUS_ONLY) {
      log(`${pendingCount} pending, ${applied.size} applied. (status only — nothing changed)`);
    } else if (pendingCount === 0) {
      log('database is up to date — nothing to apply.');
    } else {
      log(`done — applied ${pendingCount} migration(s).`);
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(`[migrate] unexpected error: ${err.stack || err.message}`);
  process.exit(1);
});
