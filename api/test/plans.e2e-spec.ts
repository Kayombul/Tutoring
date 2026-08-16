import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

/**
 * Plan selection for both roles (URGENT_BUGS item 14, Task 4). The headline case is the one
 * the old schema made impossible: a student holding a subscription at all.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL = process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';
const password = 'SuperSecret123';
const tag = `plan_${Date.now()}`;

describe('Subscription plans — both roles (e2e)', () => {
  let db: Client;
  const u: Record<string, { token: string; id: string }> = {};

  const get = (p: string, tok: string) =>
    request(BASE).get(p).set('Authorization', `Bearer ${tok}`);
  const post = (p: string, tok: string, body?: object) =>
    request(BASE).post(p).set('Authorization', `Bearer ${tok}`).send(body ?? {});
  const del = (p: string, tok: string) =>
    request(BASE).delete(p).set('Authorization', `Bearer ${tok}`);

  const signup = async (key: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${key}@peertute.test`, password, name: key, phone: '+260970006000' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    u[key] = { token: r.body.accessToken, id: r.body.user.id };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
    await signup('student');
    await signup('tutor');

    const unis = await get('/api/universities', u.tutor.token).expect(200);
    const schools = await get(`/api/universities/${unis.body[0].id}/schools`, u.tutor.token).expect(200);
    const programs = await get(`/api/schools/${schools.body[0].id}/programs`, u.tutor.token).expect(200);
    const courses = await get(`/api/programs/${programs.body[0].id}/courses`, u.tutor.token).expect(200);
    await post('/api/me/tutor-registration', u.tutor.token, {
      universityId: unis.body[0].id,
      defaultRate: 100,
      courseIds: [courses.body[0].id],
    }).expect(201);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('offers a student only Student+, priced', async () => {
    const r = await get('/api/subscriptions/plans', u.student.token).expect(200);
    expect(r.body.currentTier).toBe('free');
    expect(r.body.plans.map((p: { tier: string }) => p.tier)).toEqual(['student_plus']);
    expect(r.body.plans[0].price).toBe(10);
    expect(r.body.plans[0].available).toBe(true);
    // Entitlements ship with the plan so the app can build a comparison without hardcoding.
    expect(r.body.plans[0].entitlements.attachmentsPerThreadPerDay).toBeNull();
  });

  it('offers a tutor both tutor tiers and never Student+', async () => {
    const r = await get('/api/subscriptions/plans', u.tutor.token).expect(200);
    const tiers = r.body.plans.map((p: { tier: string }) => p.tier);
    expect(tiers).toEqual(['tutor_standard', 'tutor_pro']);
    expect(tiers).not.toContain('student_plus');
    expect(r.body.plans.find((p: { tier: string }) => p.tier === 'tutor_pro').price).toBe(99);
  });

  // The thing the old schema made impossible: subscription was keyed on tutor_id.
  it('lets a student hold a subscription', async () => {
    const r = await post('/api/me/plan', u.student.token, { tier: 'student_plus' }).expect(201);
    expect(r.body.tier).toBe('student_plus');
    const row = await db.query(`SELECT plan, status FROM subscription WHERE user_id=$1`, [
      u.student.id,
    ]);
    expect(row.rows[0].plan).toBe('student_plus');
  });

  // No trial for Student+ (owner decision): the plan is chosen but unpaid, and past_due is
  // not an entitling status, so nothing is granted until a payment confirms.
  it('starts a new student subscription unpaid, granting nothing yet', async () => {
    const row = await db.query(`SELECT status FROM subscription WHERE user_id=$1`, [u.student.id]);
    expect(row.rows[0].status).toBe('past_due');
    const ent = await get('/api/me/entitlements', u.student.token).expect(200);
    expect(ent.body.tier).toBe('free');
  });

  it('refuses a student a tutor tier', async () => {
    const r = await post('/api/me/plan', u.student.token, { tier: 'tutor_pro' }).expect(400);
    expect(JSON.stringify(r.body.message)).toContain('not available for this account');
  });

  it('refuses a tutor the student tier', () =>
    post('/api/me/plan', u.tutor.token, { tier: 'student_plus' }).expect(400));

  it('rejects free as a purchase — cancelling has its own endpoint', () =>
    post('/api/me/plan', u.student.token, { tier: 'free' }).expect(400));

  it('upgrades a tutor from standard to pro', async () => {
    await post('/api/me/plan', u.tutor.token, { tier: 'tutor_standard' }).expect(201);
    const up = await post('/api/me/plan', u.tutor.token, { tier: 'tutor_pro' }).expect(201);
    expect(up.body.tier).toBe('tutor_pro');
    expect(up.body.price).toBe(99);
  });

  // Cancelling must not revoke a month already paid for; it clears auto_renew and lets the
  // maintenance sweep expire the row at period end.
  it('cancels by stopping renewal, keeping the tier and its entitlements', async () => {
    await db.query(`UPDATE subscription SET status='active' WHERE user_id=$1`, [u.tutor.id]);
    const r = await del('/api/me/plan', u.tutor.token).expect(200);
    expect(r.body.autoRenew).toBe(false);
    expect(r.body.tier).toBe('tutor_pro');

    const ent = await get('/api/me/entitlements', u.tutor.token).expect(200);
    expect(ent.body.tier).toBe('tutor_pro');
    expect(ent.body.hasProBadge).toBe(true);
  });

  it('404s cancelling when there is no subscription', async () => {
    await signup('nosub');
    await del('/api/me/plan', u.nosub.token).expect(404);
  });

  it('requires auth', () => request(BASE).get('/api/subscriptions/plans').expect(401));
});
