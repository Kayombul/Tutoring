/**
 * Refuses to run the e2e suite against anything that is not a local database.
 *
 * This suite is destructive by design: it creates and deletes accounts, writes sessions and
 * reports, and its teardown sweeps test users and courses. Pointed at a production database it
 * would delete real people's accounts — and nothing in Jest, Postgres or the API would stop it.
 * The only thing standing between that and a bad afternoon is `DATABASE_URL`, which is one
 * copied shell line away from being wrong.
 *
 * The check is deliberately narrow: the host must be loopback. Not "does it look like a dev
 * database", not "does the name contain prod" — a hostname is a fact, and anything else is a
 * guess about intent.
 *
 * CI against a throwaway database is still possible via PEERTUTE_ALLOW_NONLOCAL_TESTS=true.
 * That variable exists to be typed on purpose, never inherited by accident.
 */

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const OVERRIDE = 'PEERTUTE_ALLOW_NONLOCAL_TESTS';

function hostOf(raw: string, label: string): string {
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    throw new Error(`${label} is not a valid URL: ${raw}`);
  }
}

export function assertLocalOnly(): void {
  if (process.env[OVERRIDE] === 'true') return;

  const dbUrl =
    process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';
  const apiUrl = process.env.API_BASE_URL ?? 'http://localhost:3000';

  const offenders: string[] = [];
  const dbHost = hostOf(dbUrl, 'DATABASE_URL');
  if (!LOOPBACK.has(dbHost)) offenders.push(`DATABASE_URL host is "${dbHost}"`);

  const apiHost = hostOf(apiUrl, 'API_BASE_URL');
  if (!LOOPBACK.has(apiHost)) offenders.push(`API_BASE_URL host is "${apiHost}"`);

  // Even on loopback: a NODE_ENV of production means someone is running the suite against a
  // production configuration, and the API it talks to may not be the one they think.
  if (process.env.NODE_ENV === 'production') offenders.push('NODE_ENV is "production"');

  if (offenders.length === 0) return;

  throw new Error(
    [
      '',
      'REFUSING TO RUN THE E2E SUITE — it is not pointed at a local database.',
      '',
      ...offenders.map((o) => `  • ${o}`),
      '',
      'This suite creates and deletes accounts and sweeps test data on teardown. Against a',
      'real database it would delete real users.',
      '',
      `If this is genuinely a throwaway database, set ${OVERRIDE}=true.`,
      '',
    ].join('\n'),
  );
}
