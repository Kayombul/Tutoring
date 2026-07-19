import request from 'supertest';
import { Client } from 'pg';

/**
 * Tutor search + detail against a RUNNING server. Sets up eligible tutors by approving
 * them via direct SQL (verification is the admin flow, built later) and seeds a review
 * and an in-progress session with pg. See app.e2e-spec.ts for the HTTP-integration rationale.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';

const password = 'SuperSecret123';
const tag = `srch_${Date.now()}`;

describe('Tutor search (e2e)', () => {
  let db: Client;
  let token: string;
  let studentId: string;
  let courseId1: string;
  let courseId2: string;
  let universityId: string;
  const tutors: Record<string, string> = {};

  const signup = async (name: string, emailTag: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${emailTag}_${name}@peertute.test`, password, name, phone: '+260970002000' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  const registerTutor = async (tok: string, rate: number, courseIds: string[]) => {
    const r = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${tok}`)
      .send({ universityId, defaultRate: rate, defaultHours: 2, courseIds })
      .expect(201);
    return r.body.userId as string;
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const s = await signup('Searcher', tag);
    token = s.token;
    studentId = s.id;
    const bearer = { Authorization: `Bearer ${token}` };

    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    universityId = unis.body[0].id;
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
    courseId1 = courses.body[0].id;
    courseId2 = courses.body[1].id;

    const t1 = await signup('TutorOne', tag);
    tutors.T1 = await registerTutor(t1.token, 100, [courseId1]);
    const t2 = await signup('TutorTwo', tag);
    tutors.T2 = await registerTutor(t2.token, 200, [courseId1]);
    const t3 = await signup('TutorThree', tag);
    tutors.T3 = await registerTutor(t3.token, 300, [courseId1]);
    const t5 = await signup('TutorFive', tag);
    tutors.T5 = await registerTutor(t5.token, 120, [courseId1]); // stays unverified

    const t6 = await signup('TutorSix', tag);
    const reg6 = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t6.token}`)
      .send({ universityId, hourlyRate: 200, onlineRate: 20, courseIds: [courseId1] })
      .expect(201);
    tutors.T6 = reg6.body.userId as string;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      tutors.T6,
    ]);

    // Approve T1-T3 (verification = admin flow, simulated). Seed a 5★ review for T2 and
    // an in-progress session for T3.
    await db.query(
      `UPDATE tutor_profile SET verification_state='approved' WHERE user_id IN ($1,$2,$3)`,
      [tutors.T1, tutors.T2, tutors.T3],
    );
    await db.query(
      `WITH s AS (
         INSERT INTO booking_session (student_id,tutor_id,course_id,status)
         VALUES ($1,$2,$3,'completed') RETURNING id)
       INSERT INTO review (session_id,author_id,target_id,rating,comment)
       SELECT id,$1,$2,5,'Excellent' FROM s`,
      [studentId, tutors.T2, courseId1],
    );
    await db.query(
      `INSERT INTO booking_session (student_id,tutor_id,course_id,status)
       VALUES ($1,$2,$3,'in_progress')`,
      [studentId, tutors.T3, courseId1],
    );
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  const get = (path: string) => request(BASE).get(path).set('Authorization', `Bearer ${token}`);

  it('requires auth', () => request(BASE).get('/api/tutors').expect(401));

  it('finds eligible tutors for a course, rating-ranked, excluding unverified', async () => {
    const r = await get(`/api/tutors?courseId=${courseId1}`).expect(200);
    const ids = r.body.items.map((i: { id: string }) => i.id);
    expect(r.body.total).toBe(4); // T1, T2, T3, T6 (not the unverified T5)
    expect(ids).not.toContain(tutors.T5);
    expect(r.body.items[0].id).toBe(tutors.T2); // 5★ ranks first
    expect(r.body.items[0].averageRating).toBe(5);
  });

  it('flags an in-session tutor as occupied and excludes with availableOnly', async () => {
    const all = await get(`/api/tutors?courseId=${courseId1}`).expect(200);
    expect(all.body.items.find((i: { id: string }) => i.id === tutors.T3).occupied).toBe(true);

    const avail = await get(`/api/tutors?courseId=${courseId1}&availableOnly=true`).expect(200);
    expect(avail.body.total).toBe(3); // T1, T2, T6 (T3 occupied)
    expect(avail.body.items.map((i: { id: string }) => i.id)).not.toContain(tutors.T3);
  });

  it('filters by rate', async () => {
    // minRate=150: T2 (default 200), T3 (default 300), and T6 (hourly_rate 200 >= 150).
    await get(`/api/tutors?courseId=${courseId1}&minRate=150`).expect(200).then((r) => expect(r.body.total).toBe(3));
    // maxRate=150: T1 (default 100 <= 150) and T6 (online_rate 20 <= 150).
    await get(`/api/tutors?courseId=${courseId1}&maxRate=150`).expect(200).then((r) => {
      expect(r.body.total).toBe(2);
      expect(r.body.items[0].id).toBe(tutors.T1); // both unrated, T1 < T6 alphabetically
    });
  });

  it('matches a tutor via hourlyRate/onlineRate even when default_rate is unset, without mixing bounds across columns', async () => {
    // T6 has hourlyRate=200, onlineRate=20, no default_rate. A range that only hourlyRate
    // satisfies on its own (both bounds together) must match...
    const matches = await get(`/api/tutors?courseId=${courseId1}&minRate=180&maxRate=250`).expect(200);
    expect(matches.body.items.map((i: { id: string }) => i.id)).toContain(tutors.T6);

    // ...but a range where minRate is only satisfied by hourlyRate (200) and maxRate is only
    // satisfied by onlineRate (20) — with NEITHER column satisfying both bounds together —
    // must NOT match. This is the exact bug a naive per-column-independent OR would produce.
    const noMatch = await get(`/api/tutors?courseId=${courseId1}&minRate=100&maxRate=150`).expect(200);
    expect(noMatch.body.items.map((i: { id: string }) => i.id)).not.toContain(tutors.T6);
  });

  it('paginates', () =>
    get(`/api/tutors?courseId=${courseId1}&pageSize=1&page=1`)
      .expect(200)
      .then((r) => {
        expect(r.body.items).toHaveLength(1);
        expect(r.body.total).toBe(4);
      }));

  it('returns a tutor detail with specializations and reviews', () =>
    get(`/api/tutors/${tutors.T2}`)
      .expect(200)
      .then((r) => {
        expect(r.body.averageRating).toBe(5);
        expect(r.body.reviewCount).toBe(1);
        expect(r.body.reviews).toHaveLength(1);
        expect(r.body.reviews[0].author).toBe('Searcher');
        expect(r.body.specializations.length).toBeGreaterThanOrEqual(1);
      }));

  it('returns detail for an unverified tutor (permissive) and 404 for unknown', async () => {
    await get(`/api/tutors/${tutors.T5}`).expect(200).then((r) => {
      expect(r.body.verificationState).toBe('unverified');
    });
    await get('/api/tutors/99999999').expect(404);
  });
});
