import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

/**
 * Reports + weighted strikes against a RUNNING server. Exercises the FR-6.3 rules:
 * shared-history reports auto-issue counting strikes; no-history reports don't; three
 * weighted strikes auto-ban. See app.e2e-spec.ts for the HTTP-integration rationale.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';

const password = 'SuperSecret123';
const tag = `rpt_${Date.now()}`;

describe('Reports + weighted strikes (e2e)', () => {
  let db: Client;
  const users: Record<string, { token: string; id: string; email: string }> = {};
  let courseId: string;

  const post = (p: string, tok: string, body?: object) =>
    request(BASE).post(p).set('Authorization', `Bearer ${tok}`).send(body ?? {});
  const get = (p: string, tok: string) =>
    request(BASE).get(p).set('Authorization', `Bearer ${tok}`);

  const signup = async (key: string) => {
    const email = `${tag}_${key}@peertute.test`;
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email, password, name: key, phone: '+260970006000' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    users[key] = { token: r.body.accessToken, id: r.body.user.id, email };
  };

  const closeSession = async (studentTok: string, tutorTok: string, tutorId: string) => {
    const id = (await post('/api/bookings', studentTok, { tutorId, courseId }).expect(201)).body.id;
    await post(`/api/bookings/${id}/accept`, tutorTok).expect(200);
    await post(`/api/bookings/${id}/timer/start`, studentTok).expect(200);
    await post(`/api/bookings/${id}/timer/start`, tutorTok).expect(200);
    await post(`/api/bookings/${id}/timer/stop`, studentTok).expect(200);
    await post(`/api/bookings/${id}/timer/stop`, tutorTok).expect(200);
    await post(`/api/bookings/${id}/payment-ack`, studentTok).expect(200);
    await post(`/api/bookings/${id}/payment-ack`, tutorTok).expect(200);
    return id as string;
  };

  const strikeSum = async (userId: string) =>
    (await db.query(`SELECT COALESCE(SUM(weight),0)::float AS s FROM strike_record WHERE user_id=$1`, [userId]))
      .rows[0].s as number;

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
    await signup('student');
    await signup('stranger');
    await signup('victim');
    await signup('tutor');
    const unis = await get('/api/universities', users.student.token).expect(200);
    const schools = await get(`/api/universities/${unis.body[0].id}/schools`, users.student.token).expect(200);
    const programs = await get(`/api/schools/${schools.body[0].id}/programs`, users.student.token).expect(200);
    const courses = await get(`/api/programs/${programs.body[0].id}/courses`, users.student.token).expect(200);
    courseId = courses.body[0].id;
    await post('/api/me/tutor-registration', users.tutor.token, {
      universityId: unis.body[0].id,
      defaultRate: 100,
      courseIds: [courseId],
    }).expect(201);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [users.tutor.id]);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('rejects self-report and unknown target', async () => {
    await post('/api/reports', users.student.token, {
      targetId: users.student.id,
      reportType: 'misconduct',
      reason: 'self',
    }).expect(400);
    await post('/api/reports', users.student.token, {
      targetId: '99999999',
      reportType: 'misconduct',
      reason: 'ghost',
    }).expect(404);
  });

  it('creates a no-strike report between strangers and leaks no enforcement info', async () => {
    const r = await post('/api/reports', users.stranger.token, {
      targetId: users.victim.id,
      reportType: 'misconduct',
      reason: 'never met',
    }).expect(201);
    expect(Object.keys(r.body)).not.toContain('isBanned');
    expect(await strikeSum(users.victim.id)).toBe(0);
  });

  it('auto-issues a weighted strike when there is shared history, and dedups', async () => {
    const sessionId = await closeSession(users.student.token, users.tutor.token, users.tutor.id);
    await post('/api/reports', users.student.token, {
      targetId: users.tutor.id,
      reportType: 'misconduct',
      reason: 'rude',
      sessionId,
    }).expect(201);
    expect(await strikeSum(users.tutor.id)).toBe(1);
    // duplicate for the same session
    await post('/api/reports', users.student.token, {
      targetId: users.tutor.id,
      reportType: 'misconduct',
      reason: 'again',
      sessionId,
    }).expect(409);
    // non-participant cannot attach that session
    await post('/api/reports', users.stranger.token, {
      targetId: users.tutor.id,
      reportType: 'misconduct',
      reason: 'nosy',
      sessionId,
    }).expect(400);
  });

  it('auto-bans on the third weighted strike, blocking login and search', async () => {
    // one more via shared history without a sessionId (→ 2 total), then a third (→ 3 → ban)
    await post('/api/reports', users.student.token, {
      targetId: users.tutor.id,
      reportType: 'misconduct',
      reason: 'general',
    }).expect(201);
    const third = await closeSession(users.student.token, users.tutor.token, users.tutor.id);
    await post('/api/reports', users.student.token, {
      targetId: users.tutor.id,
      reportType: 'misconduct',
      reason: 'last straw',
      sessionId: third,
    }).expect(201);

    const banned = await db.query(`SELECT is_banned FROM app_user WHERE id=$1`, [users.tutor.id]);
    expect(banned.rows[0].is_banned).toBe(true);

    await request(BASE)
      .post('/api/auth/login')
      .send({ email: users.tutor.email, password })
      .expect(401);

    const search = await get(`/api/tutors?courseId=${courseId}`, users.student.token).expect(200);
    expect(search.body.items.find((t: { id: string }) => t.id === users.tutor.id)).toBeUndefined();
  });
});
