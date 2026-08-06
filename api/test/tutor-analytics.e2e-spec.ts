import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

/**
 * GET /api/me/tutor-analytics against a RUNNING server. Response-time and completed-session
 * figures are seeded directly via SQL (deterministic timestamps) rather than driving the
 * full booking state machine through HTTP — see tutors.e2e-spec.ts for the same convention.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';

const password = 'SuperSecret123';
const tag = `analytics_${Date.now()}`;

describe('Tutor analytics (e2e)', () => {
  let db: Client;
  let studentToken: string;
  let studentId: string;
  let tutorToken: string;
  let tutorId: string;
  let courseId: string;

  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${name}@peertute.test`, password, name, phone: '+260970002000' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const s = await signup('Student');
    studentToken = s.token;
    studentId = s.id;
    const bearer = { Authorization: `Bearer ${studentToken}` };

    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    const universityId = unis.body[0].id;
    const schools = await request(BASE)
      .get(`/api/universities/${universityId}/schools`)
      .set(bearer)
      .expect(200);
    const programs = await request(BASE)
      .get(`/api/schools/${schools.body[0].id}/programs`)
      .set(bearer)
      .expect(200);
    const courses = await request(BASE)
      .get(`/api/programs/${programs.body[0].id}/courses`)
      .set(bearer)
      .expect(200);
    courseId = courses.body[0].id;

    const t = await signup('Tutor');
    const tutorEmail = `${tag}_Tutor@peertute.test`;
    const reg = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ universityId, defaultRate: 100, defaultHours: 2, courseIds: [courseId] })
      .expect(201);
    await acceptGuidelines(BASE, t.token);
    tutorId = reg.body.userId;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      tutorId,
    ]);
    // The signup token's `isTutor` claim is fixed at issuance and tutor-registration doesn't
    // reissue it, so re-login to get a fresh token that reflects is_tutor=true.
    const relogin = await request(BASE)
      .post('/api/auth/login')
      .send({ email: tutorEmail, password })
      .expect(200);
    tutorToken = relogin.body.accessToken as string;

    // One confirmed booking, responded in 10 minutes. Backdated 10 days so it falls outside
    // a 7-day range window but inside 30d/90d/all — see the range=7d test below.
    await db.query(
      `INSERT INTO booking_session (student_id, tutor_id, course_id, status, created_at, confirmed_at, updated_at)
       VALUES ($1, $2, $3, 'confirmed', now() - interval '10 days', now() - interval '10 days' + interval '10 minutes', now())`,
      [studentId, tutorId, courseId],
    );
    // One declined booking, responded in 20 minutes. Also backdated 10 days.
    await db.query(
      `INSERT INTO booking_session (student_id, tutor_id, course_id, status, created_at, updated_at)
       VALUES ($1, $2, $3, 'declined', now() - interval '10 days', now() - interval '10 days' + interval '20 minutes')`,
      [studentId, tutorId, courseId],
    );
    // One still-pending request — excluded from the response-time average.
    await db.query(
      `INSERT INTO booking_session (student_id, tutor_id, course_id, status, created_at)
       VALUES ($1, $2, $3, 'requested', now())`,
      [studentId, tutorId, courseId],
    );
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('requires auth', () => request(BASE).get('/api/me/tutor-analytics').expect(401));

  it('rejects a student caller', () =>
    request(BASE)
      .get('/api/me/tutor-analytics')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(403));

  it('averages response time across confirmed and declined bookings only', () =>
    request(BASE)
      .get('/api/me/tutor-analytics?range=all')
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(200)
      .then((r) => {
        expect(r.body.respondedCount).toBe(2);
        expect(r.body.avgResponseTimeMinutes).toBe(15); // (10 + 20) / 2
      }));

  it('returns null response time and zero responded count when range excludes all data', () =>
    request(BASE)
      .get('/api/me/tutor-analytics?range=7d')
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(200)
      .then((r) => {
        expect(r.body.respondedCount).toBe(0);
        expect(r.body.avgResponseTimeMinutes).toBeNull();
      }));

  it('rejects an invalid range value', () =>
    request(BASE)
      .get('/api/me/tutor-analytics?range=bogus')
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(400));

  it('records a profile view when viewed by another user, excludes self-views', async () => {
    const before = await request(BASE)
      .get('/api/me/tutor-analytics?range=all')
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(200);
    const startCount = before.body.profileViews;

    // Self-view: must not increment.
    await request(BASE)
      .get(`/api/tutors/${tutorId}`)
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(200);
    const afterSelf = await request(BASE)
      .get('/api/me/tutor-analytics?range=all')
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(200);
    expect(afterSelf.body.profileViews).toBe(startCount);

    // Other-user view: must increment by exactly one.
    await request(BASE)
      .get(`/api/tutors/${tutorId}`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    const afterOther = await request(BASE)
      .get('/api/me/tutor-analytics?range=all')
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(200);
    expect(afterOther.body.profileViews).toBe(startCount + 1);
  });
});
