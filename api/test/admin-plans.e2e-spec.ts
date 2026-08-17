import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

/**
 * Staff-side plan visibility and override (URGENT_BUGS item 14, Task 7).
 *
 * The override is the one staff action that can silently change what a paying user is
 * entitled to, so the audit trail is asserted here rather than taken on trust.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL = process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';
const ADMIN_EMAIL = process.env.STAFF_BOOTSTRAP_EMAIL ?? 'admin@peertute.local';
const ADMIN_PASSWORD = process.env.STAFF_BOOTSTRAP_PASSWORD ?? 'ChangeMe123!';
const password = 'SuperSecret123';
const tag = `admplan_${Date.now()}`;

describe('Admin — plan visibility and override (e2e)', () => {
  let db: Client;
  let adminTok: string;
  const u: Record<string, { token: string; id: string }> = {};

  const sGet = (p: string, tok: string) =>
    request(BASE).get(p).set('Authorization', `Bearer ${tok}`);
  const sPost = (p: string, tok: string, body?: object) =>
    request(BASE).post(p).set('Authorization', `Bearer ${tok}`).send(body ?? {});

  const signup = async (key: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${key}@peertute.test`, password, name: key, phone: '+260970009500' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    u[key] = { token: r.body.accessToken, id: r.body.user.id };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
    adminTok = (
      await request(BASE)
        .post('/api/admin/auth/login')
        .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD })
        .expect(200)
    ).body.accessToken;

    await signup('student');
    await signup('tutor');

    const unis = await sGet('/api/universities', u.tutor.token).expect(200);
    const schools = await sGet(`/api/universities/${unis.body[0].id}/schools`, u.tutor.token).expect(200);
    const programs = await sGet(`/api/schools/${schools.body[0].id}/programs`, u.tutor.token).expect(200);
    const courses = await sGet(`/api/programs/${programs.body[0].id}/courses`, u.tutor.token).expect(200);
    await sPost('/api/me/tutor-registration', u.tutor.token, {
      universityId: unis.body[0].id,
      defaultRate: 100,
      courseIds: [courses.body[0].id],
    }).expect(201);

    // Give each a plan so both appear in the list.
    await db.query(
      `INSERT INTO subscription (user_id, plan, status) VALUES ($1,'student_plus','active')
       ON CONFLICT (user_id) DO UPDATE SET plan='student_plus', status='active'`,
      [u.student.id],
    );
    await db.query(
      `INSERT INTO subscription (user_id, plan, status) VALUES ($1,'tutor_standard','active')
       ON CONFLICT (user_id) DO UPDATE SET plan='tutor_standard', status='active'`,
      [u.tutor.id],
    );
  });

  afterAll(async () => {
    // Audit rows reference staff with FK RESTRICT, so clear ours before the users.
    await db.query(
      `DELETE FROM admin_action WHERE target_user IN (SELECT id FROM app_user WHERE email LIKE $1)`,
      [`${tag}_%`],
    );
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('filters the subscription list by plan', async () => {
    const r = await sGet('/api/admin/subscriptions?plan=student_plus&pageSize=100', adminTok).expect(200);
    const ids = r.body.items.map((i: { userId: string }) => i.userId);
    expect(ids).toContain(u.student.id);
    expect(ids).not.toContain(u.tutor.id);
  });

  it('labels each row with its role, since subscribers are no longer all tutors', async () => {
    const r = await sGet('/api/admin/subscriptions?plan=student_plus&pageSize=100', adminTok).expect(200);
    const row = r.body.items.find((i: { userId: string }) => i.userId === u.student.id);
    expect(row.isTutor).toBe(false);
    expect(row.plan).toBe('student_plus');
  });

  it('splits the dashboard counts by tier', async () => {
    const r = await sGet('/api/admin/dashboard', adminTok).expect(200);
    expect(r.body.subscriptionsByTier).toBeDefined();
    // Every tier present even at zero — a missing key reads as "no data", which is a
    // different claim from "nobody bought it".
    expect(Object.keys(r.body.subscriptionsByTier).sort()).toEqual(
      ['free', 'student_plus', 'tutor_pro', 'tutor_standard'],
    );
    expect(r.body.subscriptionsByTier.student_plus).toBeGreaterThanOrEqual(1);
  });

  it('moves a tutor to Pro and records both sides in the audit trail', async () => {
    await sPost(`/api/admin/subscriptions/${u.tutor.id}/plan`, adminTok, { plan: 'tutor_pro' }).expect(200);

    const ent = await sGet('/api/me/entitlements', u.tutor.token).expect(200);
    expect(ent.body.tier).toBe('tutor_pro');
    expect(ent.body.hasProBadge).toBe(true);

    const audit = await db.query(
      `SELECT action, detail FROM admin_action WHERE target_user=$1 ORDER BY id DESC LIMIT 1`,
      [u.tutor.id],
    );
    expect(audit.rows[0].action).toBe('subscription_plan_changed');
    expect(JSON.stringify(audit.rows[0].detail)).toContain('tutor_standard -> tutor_pro');
  });

  it('refuses a role-mismatched tier', () =>
    sPost(`/api/admin/subscriptions/${u.student.id}/plan`, adminTok, { plan: 'tutor_pro' }).expect(400));

  it('rejects a staff token-less caller', () =>
    request(BASE).post(`/api/admin/subscriptions/${u.tutor.id}/plan`).send({ plan: 'tutor_pro' }).expect(401));
});
