import { Client } from 'pg';

/**
 * Migration 0026's grandfathering step (URGENT_BUGS item 14).
 *
 * This protects people who are already paying, which makes it the highest-value test in the
 * tiers branch — a mistake here silently moves a paying tutor onto a plan nobody chose for
 * them, and nothing else in the suite would notice.
 *
 * It cannot re-run the real migration (already applied, and re-running it against live rows
 * is exactly the thing being guarded against), so it replays the conversion expression
 * verbatim against a scratch table shaped like the pre-0026 `subscription`. If someone edits
 * that expression in the migration without editing it here, the copy below stops matching
 * and this test stops meaning anything — so keep the two in sync.
 */
const DB_URL = process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';

/**
 * The three statements from db/migrations/0026_subscription_tiers.sql, in order.
 *
 * The DROP DEFAULT is not incidental: without it Postgres refuses the whole conversion with
 * "default for column plan cannot be cast automatically to type plan_tier". Writing this
 * replay is what surfaced that — an earlier draft omitted it and failed in a way the real
 * migration would have too, had it been written the same way.
 */
const CONVERSION: string[] = [
  `ALTER TABLE gf_scratch ALTER COLUMN plan DROP DEFAULT`,
  `ALTER TABLE gf_scratch
     ALTER COLUMN plan TYPE plan_tier
     USING (CASE plan WHEN 'standard' THEN 'tutor_standard'::plan_tier END)`,
  `ALTER TABLE gf_scratch ALTER COLUMN plan SET DEFAULT 'tutor_standard'::plan_tier`,
];

/** Applies the migration's statements in order, as the migration runner would. */
const runConversion = async (db: Client): Promise<void> => {
  for (const sql of CONVERSION) await db.query(sql);
};

describe('Migration 0026 — grandfathering existing subscribers', () => {
  let db: Client;

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
  });

  afterAll(async () => {
    await db.end();
  });

  beforeEach(async () => {
    // Pre-0026 shape: plan was a TEXT column defaulting to 'standard'.
    await db.query(`DROP TABLE IF EXISTS gf_scratch`);
    await db.query(`
      CREATE TEMP TABLE gf_scratch (
        user_id BIGINT PRIMARY KEY,
        plan    TEXT NOT NULL DEFAULT 'standard',
        amount  NUMERIC(10,2)
      )
    `);
  });

  it('moves every existing subscriber to tutor_standard with their amount untouched', async () => {
    await db.query(`
      INSERT INTO gf_scratch (user_id, plan, amount) VALUES
        (1, 'standard', 69.00),
        (2, 'standard', 69.00),
        (3, 'standard', NULL)
    `);

    await runConversion(db);

    const { rows } = await db.query(
      `SELECT user_id, plan::text AS plan, amount FROM gf_scratch ORDER BY user_id`,
    );
    expect(rows.map((r) => r.plan)).toEqual(['tutor_standard', 'tutor_standard', 'tutor_standard']);
    // Nobody's price changes as a side effect of being re-tiered.
    expect(rows[0].amount).toBe('69.00');
    expect(rows[1].amount).toBe('69.00');
    expect(rows[2].amount).toBeNull();
  });

  it('aborts loudly on an unexpected plan value rather than silently coercing it', async () => {
    await db.query(`INSERT INTO gf_scratch (user_id, plan) VALUES (1, 'standard'), (2, 'premium')`);

    // The CASE has no ELSE on purpose: an unrecognised value yields NULL, which violates the
    // column's NOT NULL and aborts. Failing here is the correct outcome — an unexpected plan
    // means an assumption is wrong, and quietly parking that person on tutor_standard would
    // hide it until they complained.
    await expect(runConversion(db)).rejects.toThrow(/null value|not-null/i);

    // And the failed migration leaves the data exactly as it was.
    const { rows } = await db.query(`SELECT plan FROM gf_scratch ORDER BY user_id`);
    expect(rows.map((r) => r.plan)).toEqual(['standard', 'premium']);
  });

  it('left the real subscription table with no tutor stranded off a tutor tier', async () => {
    // The live invariant the migration was supposed to establish: every tutor who held a
    // subscription before 0026 is on a tutor tier now, not on free or a student tier.
    const { rows } = await db.query(`
      SELECT s.plan::text AS plan, COUNT(*)::int AS n
      FROM subscription s
      JOIN tutor_profile tp ON tp.user_id = s.user_id
      GROUP BY s.plan
    `);
    const offTutorTiers = rows.filter(
      (r) => r.plan !== 'tutor_standard' && r.plan !== 'tutor_pro',
    );
    expect(offTutorTiers).toEqual([]);
  });
});
