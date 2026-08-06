import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

/**
 * Mobile-money subscription lifecycle against a RUNNING server. The server must be
 * started with SUBSCRIPTION_PRICE_ZMW set (otherwise collections refuse by design) and
 * MOMO_WEBHOOK_SECRET matching below. Dates are advanced via direct SQL, and the
 * subscription sweep is driven through the non-prod trigger endpoint.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';
const SECRET = process.env.MOMO_WEBHOOK_SECRET ?? 'dev-momo-secret-change-me';

const password = 'SuperSecret123';
const tag = `sube_${Date.now()}`;

describe('Subscriptions / mobile money (e2e)', () => {
  let db: Client;
  const u: Record<string, { token: string; id: string }> = {};
  let courseId: string;

  const get = (p: string, tok: string) => request(BASE).get(p).set('Authorization', `Bearer ${tok}`);
  const put = (p: string, tok: string, body: object) =>
    request(BASE).put(p).set('Authorization', `Bearer ${tok}`).send(body);
  const pay = (tok: string) => request(BASE).post('/api/me/subscription/pay').set('Authorization', `Bearer ${tok}`);
  const sweep = (tok: string) =>
    request(BASE).post('/api/maintenance/subscription-sweep').set('Authorization', `Bearer ${tok}`);
  const webhook = (externalRef: string, status: string, secret = SECRET) =>
    request(BASE).post('/api/webhooks/momo').set('x-webhook-secret', secret).send({ externalRef, status });

  const signup = async (key: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${key}@peertute.test`, password, name: key, phone: '+260970002000' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    u[key] = { token: r.body.accessToken, id: r.body.user.id };
  };
  const subStatus = async (id: string) =>
    (await db.query(`SELECT status FROM subscription WHERE tutor_id=$1`, [id])).rows[0]?.status;
  const cacheState = async (id: string) =>
    (await db.query(`SELECT subscription_state FROM tutor_profile WHERE user_id=$1`, [id])).rows[0]?.subscription_state;
  const latestPendingRef = async (id: string) =>
    (
      await db.query(
        `SELECT external_ref FROM payment_transaction WHERE tutor_id=$1 AND status='pending' ORDER BY id DESC LIMIT 1`,
        [id],
      )
    ).rows[0]?.external_ref as string;
  const inSearch = async () =>
    (await get(`/api/tutors?courseId=${courseId}`, u.student.token).expect(200)).body.items.some(
      (t: { id: string }) => t.id === u.tutor.id,
    );

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
    await signup('student');
    await signup('tutor');
    const unis = await get('/api/universities', u.student.token).expect(200);
    const schools = await get(`/api/universities/${unis.body[0].id}/schools`, u.student.token).expect(200);
    const programs = await get(`/api/schools/${schools.body[0].id}/programs`, u.student.token).expect(200);
    const courses = await get(`/api/programs/${programs.body[0].id}/courses`, u.student.token).expect(200);
    courseId = courses.body[0].id;
    await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${u.tutor.token}`)
      .send({ universityId: unis.body[0].id, defaultRate: 100, courseIds: [courseId] })
      .expect(201);
    await acceptGuidelines(BASE, u.tutor.token);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [u.tutor.id]);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('starts on trial (visible in search) with a configured price', async () => {
    const sub = (await get('/api/me/subscription', u.tutor.token).expect(200)).body;
    expect(sub.status).toBe('trial');
    expect(typeof sub.monthlyPrice).toBe('number'); // server must run with SUBSCRIPTION_PRICE_ZMW set
    expect(await inSearch()).toBe(true);
  });

  it('sets a masked payment method and never marks paid on the request alone', async () => {
    const set = await put('/api/me/subscription/payment-method', u.tutor.token, {
      provider: 'mtn',
      payerNumber: '+260971234567',
    }).expect(200);
    expect(set.body.maskedNumber).toBe('****4567');

    const p = await pay(u.tutor.token).expect(202);
    expect(p.body.status).toBe('pending');
    expect(await subStatus(u.tutor.id)).toBe('trial'); // still not active
    await webhook(p.body.externalRef, 'successful', 'wrong-secret').expect(403);

    const confirm = await webhook(p.body.externalRef, 'successful').expect(200);
    expect(confirm.body.result).toBe('confirmed');
    expect(await subStatus(u.tutor.id)).toBe('active');
    expect(await cacheState(u.tutor.id)).toBe('active');

    // idempotent
    expect((await webhook(p.body.externalRef, 'successful').expect(200)).body.result).toBe('already_processed');

    const history = await get('/api/me/subscription/payments', u.tutor.token).expect(200);
    expect(history.body.items.some((t: { status: string }) => t.status === 'successful')).toBe(true);
  });

  it('renews through a grace window and keeps the tutor listed', async () => {
    // Compute "yesterday" from now() converted to UTC explicitly, not the session's ambient
    // timezone (which on a dev box tracks the host OS and can disagree with the app's
    // UTC-pinned Prisma connection near local midnight, making this fixture flaky).
    await db.query(
      `UPDATE subscription SET renewal_date=((now() AT TIME ZONE 'UTC') - interval '1 day')::date WHERE tutor_id=$1`,
      [u.tutor.id],
    );
    const result = (await sweep(u.student.token).expect(200)).body;
    expect(result.renewalsProcessed).toBeGreaterThanOrEqual(1);
    expect(await subStatus(u.tutor.id)).toBe('grace');
    expect(await inSearch()).toBe(true); // in-grace stays discoverable

    const ref = await latestPendingRef(u.tutor.id);
    await webhook(ref, 'successful').expect(200);
    expect(await subStatus(u.tutor.id)).toBe('active');
  });

  it('expires when the grace window lapses and drops out of search, then reactivates', async () => {
    await db.query(
      `UPDATE subscription SET status='grace', grace_until=((now() AT TIME ZONE 'UTC') - interval '1 day')::date WHERE tutor_id=$1`,
      [u.tutor.id],
    );
    await db.query(`UPDATE tutor_profile SET subscription_state='grace' WHERE user_id=$1`, [u.tutor.id]);
    const result = (await sweep(u.student.token).expect(200)).body;
    expect(result.graceLapsed).toBeGreaterThanOrEqual(1);
    expect(await subStatus(u.tutor.id)).toBe('expired');
    expect(await inSearch()).toBe(false);

    const p = await pay(u.tutor.token).expect(202);
    await webhook(p.body.externalRef, 'successful').expect(200);
    expect(await subStatus(u.tutor.id)).toBe('active');
    expect(await inSearch()).toBe(true);
  });

  it('refuses subscription access to non-tutors', () =>
    get('/api/me/subscription', u.student.token).expect(404));
});
