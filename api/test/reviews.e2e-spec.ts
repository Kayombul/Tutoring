import request from 'supertest';
import { Client } from 'pg';

/**
 * Two-directional reviews + XP ledger writes against a RUNNING server. Drives a session
 * to `closed` through the real endpoints, then reviews both ways and checks the
 * xp_event rows. See app.e2e-spec.ts for the HTTP-integration rationale.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';

const password = 'SuperSecret123';
const tag = `rev_${Date.now()}`;

describe('Reviews (e2e)', () => {
  let db: Client;
  let studentTok: string;
  let tutorTok: string;
  let otherTok: string;
  let studentId: string;
  let tutorId: string;
  let courseId: string;

  const post = (p: string, tok: string, body?: object) =>
    request(BASE).post(p).set('Authorization', `Bearer ${tok}`).send(body ?? {});
  const get = (p: string, tok: string) =>
    request(BASE).get(p).set('Authorization', `Bearer ${tok}`);

  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${name}@peertute.test`, password, name, phone: '+260970009000' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  const closeSession = async (): Promise<string> => {
    const id = (await post('/api/bookings', studentTok, { tutorId, courseId }).expect(201)).body.id;
    await post(`/api/bookings/${id}/accept`, tutorTok).expect(200);
    await post(`/api/bookings/${id}/timer/start`, studentTok).expect(200);
    await post(`/api/bookings/${id}/timer/start`, tutorTok).expect(200);
    await post(`/api/bookings/${id}/timer/stop`, studentTok).expect(200);
    await post(`/api/bookings/${id}/timer/stop`, tutorTok).expect(200);
    await post(`/api/bookings/${id}/payment-ack`, studentTok).expect(200);
    await post(`/api/bookings/${id}/payment-ack`, tutorTok).expect(200);
    return id;
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
    const student = await signup('Student');
    const tutor = await signup('Tutor');
    const other = await signup('Other');
    studentTok = student.token;
    studentId = student.id;
    tutorTok = tutor.token;
    tutorId = tutor.id;
    otherTok = other.token;

    const unis = await get('/api/universities', studentTok).expect(200);
    const schools = await get(`/api/universities/${unis.body[0].id}/schools`, studentTok).expect(200);
    const programs = await get(`/api/schools/${schools.body[0].id}/programs`, studentTok).expect(200);
    const courses = await get(`/api/programs/${programs.body[0].id}/courses`, studentTok).expect(200);
    courseId = courses.body[0].id;
    await post('/api/me/tutor-registration', tutorTok, {
      universityId: unis.body[0].id,
      defaultRate: 100,
      courseIds: [courseId],
    }).expect(201);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [tutorId]);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('rejects a review on a session that is not closed, and an invalid rating', async () => {
    const open = (await post('/api/bookings', studentTok, { tutorId, courseId }).expect(201)).body.id;
    await post(`/api/bookings/${open}/reviews`, studentTok, { rating: 5 }).expect(409);
    const closed = await closeSession();
    await post(`/api/bookings/${closed}/reviews`, studentTok, { rating: 6 }).expect(400);
  });

  it('records two-directional reviews, gates duplicates, and writes XP', async () => {
    const id = await closeSession();

    const s2t = await post(`/api/bookings/${id}/reviews`, studentTok, { rating: 5, comment: 'Great' }).expect(201);
    expect(s2t.body.author.id).toBe(studentId);
    expect(s2t.body.target.id).toBe(tutorId);

    await post(`/api/bookings/${id}/reviews`, studentTok, { rating: 4 }).expect(409); // duplicate

    const t2s = await post(`/api/bookings/${id}/reviews`, tutorTok, { rating: 4 }).expect(201);
    expect(t2s.body.target.id).toBe(studentId);

    const list = await get(`/api/bookings/${id}/reviews`, studentTok).expect(200);
    expect(list.body).toHaveLength(2);
    await get(`/api/bookings/${id}/reviews`, otherTok).expect(403); // non-participant

    // XP ledger: 2 review_left (cosmetic) + 2 review_received_high (eligible; 5 and 4 are ≥4)
    const left = await db.query(
      `SELECT count(*)::int AS n FROM xp_event WHERE session_id=$1 AND type='review_left' AND bucket='cosmetic'`,
      [id],
    );
    const high = await db.query(
      `SELECT count(*)::int AS n FROM xp_event WHERE session_id=$1 AND type='review_received_high' AND bucket='eligible'`,
      [id],
    );
    expect(left.rows[0].n).toBe(2);
    expect(high.rows[0].n).toBe(2);
  });

  it('surfaces reviews in aggregate rating and received lists', async () => {
    const tutorDetail = await get(`/api/tutors/${tutorId}`, studentTok).expect(200);
    expect(tutorDetail.body.averageRating).toBeGreaterThanOrEqual(4);
    expect(tutorDetail.body.reviewCount).toBeGreaterThanOrEqual(1);

    const received = await get('/api/me/reviews', tutorTok).expect(200);
    expect(received.body.total).toBeGreaterThanOrEqual(1);
    expect(received.body.items[0].course.id).toBe(courseId);
  });

  it('gives no eligible XP for a low rating', async () => {
    const id = await closeSession();
    await post(`/api/bookings/${id}/reviews`, studentTok, { rating: 3 }).expect(201);
    const high = await db.query(
      `SELECT count(*)::int AS n FROM xp_event WHERE session_id=$1 AND type='review_received_high'`,
      [id],
    );
    expect(high.rows[0].n).toBe(0);
  });
});
