import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

/**
 * Session-scoped messaging against a RUNNING server: send/list, participant gating,
 * and incremental fetch (after/before/limit). See app.e2e-spec.ts for the rationale.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';

const password = 'SuperSecret123';
const tag = `msg_${Date.now()}`;

describe('Messaging (e2e)', () => {
  let db: Client;
  const u: Record<string, { token: string; id: string }> = {};
  let bookingId: string;
  let firstId: string;
  let secondId: string;

  const post = (p: string, tok: string, body?: object) =>
    request(BASE).post(p).set('Authorization', `Bearer ${tok}`).send(body ?? {});
  const get = (p: string, tok: string) =>
    request(BASE).get(p).set('Authorization', `Bearer ${tok}`);

  const signup = async (key: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${key}@peertute.test`, password, name: key, phone: '+260970004000' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    u[key] = { token: r.body.accessToken, id: r.body.user.id };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
    await signup('student');
    await signup('tutor');
    await signup('outsider');
    const unis = await get('/api/universities', u.student.token).expect(200);
    const schools = await get(`/api/universities/${unis.body[0].id}/schools`, u.student.token).expect(200);
    const programs = await get(`/api/schools/${schools.body[0].id}/programs`, u.student.token).expect(200);
    const courses = await get(`/api/programs/${programs.body[0].id}/courses`, u.student.token).expect(200);
    await post('/api/me/tutor-registration', u.tutor.token, {
      universityId: unis.body[0].id,
      defaultRate: 100,
      courseIds: [courses.body[0].id],
    }).expect(201);
    bookingId = (
      await post('/api/bookings', u.student.token, { tutorId: u.tutor.id, courseId: courses.body[0].id }).expect(201)
    ).body.id;
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('lets both participants exchange messages in order', async () => {
    firstId = (await post(`/api/bookings/${bookingId}/messages`, u.student.token, { body: 'Can we do 80?' }).expect(201)).body.id;
    secondId = (await post(`/api/bookings/${bookingId}/messages`, u.tutor.token, { body: '90 works.' }).expect(201)).body.id;
    await post(`/api/bookings/${bookingId}/messages`, u.student.token, { body: 'Deal.' }).expect(201);

    const list = await get(`/api/bookings/${bookingId}/messages`, u.tutor.token).expect(200);
    expect(list.body.items).toHaveLength(3);
    expect(list.body.items[0].id).toBe(firstId);
    expect(list.body.items[2].body).toBe('Deal.');
  });

  it('supports incremental fetch', async () => {
    const after = await get(`/api/bookings/${bookingId}/messages?after=${firstId}`, u.student.token).expect(200);
    expect(after.body.items).toHaveLength(2);
    expect(after.body.items[0].id).toBe(secondId);

    const before = await get(`/api/bookings/${bookingId}/messages?before=${secondId}`, u.student.token).expect(200);
    expect(before.body.items).toHaveLength(1);
    expect(before.body.items[0].id).toBe(firstId);

    const limited = await get(`/api/bookings/${bookingId}/messages?limit=2`, u.student.token).expect(200);
    expect(limited.body.items).toHaveLength(2);
    expect(limited.body.items[1].body).toBe('Deal.');
  });

  it('gates non-participants and validates input', async () => {
    await post(`/api/bookings/${bookingId}/messages`, u.outsider.token, { body: 'let me in' }).expect(403);
    await get(`/api/bookings/${bookingId}/messages`, u.outsider.token).expect(403);
    await request(BASE).get(`/api/bookings/${bookingId}/messages`).expect(401);
    await post(`/api/bookings/${bookingId}/messages`, u.student.token, { body: '' }).expect(400);
    await post(`/api/bookings/99999999/messages`, u.student.token, { body: 'hi' }).expect(404);
  });
});
