import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

const DB_URL = process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const password = 'SuperSecret123';
const tag = `ent_${Date.now()}`;

const MIB = 1024 * 1024;

describe('Entitlements — tier resolution (e2e)', () => {
  let db: Client;
  // One account per case. Every describe-level signup uses a distinct name so two accounts
  // can never collide on the generated email.
  const users: Record<string, { token: string; id: string }> = {};

  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${name}@peertute.test`, password, name, phone: '+260970005000' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  const entitlementsOf = (token: string) =>
    request(BASE).get('/api/me/entitlements').set('Authorization', `Bearer ${token}`);

  /** Force a subscription row into an exact plan/status. Writing SQL directly keeps this test
   *  about entitlement RESOLUTION rather than about however a row happens to get created. */
  const setSubscription = async (userId: string, plan: string, status: string) => {
    await db.query(
      `INSERT INTO subscription (user_id, plan, status) VALUES ($1, $2::plan_tier, $3::subscription_status)
       ON CONFLICT (user_id) DO UPDATE SET plan = EXCLUDED.plan, status = EXCLUDED.status`,
      [userId, plan, status],
    );
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
    for (const name of ['NoRow', 'StudentPlus', 'Standard', 'Pro', 'Grace', 'Expired', 'Cancelled']) {
      users[name] = await signup(name);
    }
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('resolves an account with no subscription row to free, not an error', async () => {
    const r = await entitlementsOf(users.NoRow.token).expect(200);
    expect(r.body.tier).toBe('free');
    expect(r.body.attachmentMaxBytes).toBe(2 * MIB);
    expect(r.body.attachmentsPerThreadPerDay).toBe(5);
    expect(r.body.hasProBadge).toBe(false);
  });

  it('free tier allows images and PDF but not Office documents', async () => {
    const r = await entitlementsOf(users.NoRow.token).expect(200);
    expect(r.body.attachmentMimeAllowlist).toEqual(
      expect.arrayContaining(['image/png', 'image/jpeg', 'application/pdf']),
    );
    expect(r.body.attachmentMimeAllowlist).not.toContain(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
  });

  it('student_plus lifts the size cap, unmeters the daily count, and adds Office types', async () => {
    await setSubscription(users.StudentPlus.id, 'student_plus', 'active');
    const r = await entitlementsOf(users.StudentPlus.token).expect(200);
    expect(r.body.tier).toBe('student_plus');
    expect(r.body.attachmentMaxBytes).toBe(15 * MIB);
    expect(r.body.attachmentsPerThreadPerDay).toBeNull();
    expect(r.body.attachmentMimeAllowlist).toEqual(
      expect.arrayContaining([
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      ]),
    );
    // Student+ buys communication, not professional tools.
    expect(r.body.canPreviewRequestAttachments).toBe(false);
    expect(r.body.hasProBadge).toBe(false);
  });

  it('tutor_standard gets full attachments but none of the Pro tools', async () => {
    await setSubscription(users.Standard.id, 'tutor_standard', 'active');
    const r = await entitlementsOf(users.Standard.token).expect(200);
    expect(r.body.tier).toBe('tutor_standard');
    expect(r.body.attachmentMaxBytes).toBe(15 * MIB);
    expect(r.body.attachmentsPerThreadPerDay).toBeNull();
    expect(r.body.canPreviewRequestAttachments).toBe(false);
    expect(r.body.canUseAdvancedRequestFilters).toBe(false);
    expect(r.body.hasProBadge).toBe(false);
  });

  it('tutor_pro adds previews, advanced filters and the badge', async () => {
    await setSubscription(users.Pro.id, 'tutor_pro', 'active');
    const r = await entitlementsOf(users.Pro.token).expect(200);
    expect(r.body.tier).toBe('tutor_pro');
    expect(r.body.canPreviewRequestAttachments).toBe(true);
    expect(r.body.canUseAdvancedRequestFilters).toBe(true);
    expect(r.body.hasProBadge).toBe(true);
  });

  // The important one. Mobile money cannot silently auto-charge — a renewal needs the payer to
  // approve a USSD PIN prompt, which they routinely miss — so grace is the normal path, not an
  // exception. Dropping someone to free mid-grace would defeat the window's whole purpose.
  it('keeps paid entitlements during the grace window', async () => {
    await setSubscription(users.Grace.id, 'tutor_pro', 'grace');
    const r = await entitlementsOf(users.Grace.token).expect(200);
    expect(r.body.tier).toBe('tutor_pro');
    expect(r.body.hasProBadge).toBe(true);
  });

  it('drops to free once expired', async () => {
    await setSubscription(users.Expired.id, 'tutor_pro', 'expired');
    const r = await entitlementsOf(users.Expired.token).expect(200);
    expect(r.body.tier).toBe('free');
    expect(r.body.hasProBadge).toBe(false);
    expect(r.body.attachmentMaxBytes).toBe(2 * MIB);
  });

  it('drops to free once cancelled', async () => {
    await setSubscription(users.Cancelled.id, 'student_plus', 'cancelled');
    const r = await entitlementsOf(users.Cancelled.token).expect(200);
    expect(r.body.tier).toBe('free');
  });

  it('requires auth', () => request(BASE).get('/api/me/entitlements').expect(401));
});
