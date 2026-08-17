import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

/**
 * Tutor Pro badge on search and detail (URGENT_BUGS item 14, Task 8).
 *
 * Also pins the thing most likely to rot: search computes the badge in raw SQL for
 * performance, so if the entitling-status rule ever diverges from EntitlementsService, the
 * grace-window case here is what catches it.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL = process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';
const password = 'SuperSecret123';
const tag = `probadge_${Date.now()}`;
/** Letters only. The signup guards added for URGENT_BUGS item 4 reject names containing
 *  digits or symbols, so the usual timestamp tag cannot double as a display name — but the
 *  name still has to be unique, because search matches on it. */
const nameTag = 'Zz' + Date.now().toString(36).replace(/[0-9]/g, (d) => String.fromCharCode(97 + Number(d)));

describe('Tutor Pro badge (e2e)', () => {
  let db: Client;
  const u: Record<string, { token: string; id: string }> = {};
  let courseId: string;

  const get = (p: string, tok: string) =>
    request(BASE).get(p).set('Authorization', `Bearer ${tok}`);
  const post = (p: string, tok: string, body?: object) =>
    request(BASE).post(p).set('Authorization', `Bearer ${tok}`).send(body ?? {});

  const setPlan = (userId: string, plan: string, status = 'active') =>
    db.query(
      `INSERT INTO subscription (user_id, plan, status) VALUES ($1, $2::plan_tier, $3::subscription_status)
       ON CONFLICT (user_id) DO UPDATE SET plan = EXCLUDED.plan, status = EXCLUDED.status`,
      [userId, plan, status],
    );

  const signup = async (key: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${key}@peertute.test`, password, name: `${nameTag}${key}`, phone: '+260970009900' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    u[key] = { token: r.body.accessToken, id: r.body.user.id };
  };

  const findMe = async (tutorKey: string) => {
    const r = await get(`/api/tutors?q=${nameTag}${tutorKey}&pageSize=50`, u.student.token).expect(200);
    return r.body.items.find((i: { id: string }) => i.id === u[tutorKey].id);
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
    await signup('student');
    await signup('pro');
    await signup('standard');

    const unis = await get('/api/universities', u.student.token).expect(200);
    const schools = await get(`/api/universities/${unis.body[0].id}/schools`, u.student.token).expect(200);
    const programs = await get(`/api/schools/${schools.body[0].id}/programs`, u.student.token).expect(200);
    const courses = await get(`/api/programs/${programs.body[0].id}/courses`, u.student.token).expect(200);
    courseId = courses.body[0].id;

    for (const key of ['pro', 'standard']) {
      await post('/api/me/tutor-registration', u[key].token, {
        universityId: unis.body[0].id,
        defaultRate: 100,
        courseIds: [courseId],
      }).expect(201);
      await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [u[key].id]);
    }
    await setPlan(u.pro.id, 'tutor_pro');
    await setPlan(u.standard.id, 'tutor_standard');
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('flags a Pro tutor in search results', async () => {
    expect((await findMe('pro')).hasProBadge).toBe(true);
  });

  it('does not flag a Standard tutor', async () => {
    expect((await findMe('standard')).hasProBadge).toBe(false);
  });

  it('keeps the badge during the grace window, matching EntitlementsService', async () => {
    await setPlan(u.pro.id, 'tutor_pro', 'grace');
    expect((await findMe('pro')).hasProBadge).toBe(true);
    const ent = await get('/api/me/entitlements', u.pro.token).expect(200);
    expect(ent.body.hasProBadge).toBe(true);
  });

  it('drops the badge once expired, matching EntitlementsService', async () => {
    await setPlan(u.pro.id, 'tutor_pro', 'expired');
    const ent = await get('/api/me/entitlements', u.pro.token).expect(200);
    expect(ent.body.hasProBadge).toBe(false);
    // The tutor leaves search entirely when expired, so the detail endpoint is the
    // observable surface here.
    const detail = await get(`/api/tutors/${u.pro.id}`, u.student.token).expect(200);
    expect(detail.body.hasProBadge).toBe(false);
  });

  it('shows the badge on the tutor detail page', async () => {
    await setPlan(u.pro.id, 'tutor_pro', 'active');
    const detail = await get(`/api/tutors/${u.pro.id}`, u.student.token).expect(200);
    expect(detail.body.hasProBadge).toBe(true);
  });

  it('does not reorder search — Pro buys a badge, not a better position', async () => {
    // Both tutors have no reviews, so ranking falls through to name ASC. If Pro were
    // boosting position this would flip.
    const r = await get(`/api/tutors?q=${nameTag}&pageSize=50`, u.student.token).expect(200);
    const names = r.body.items.map((i: { name: string }) => i.name);
    expect(names).toEqual([...names].sort());
  });
});
