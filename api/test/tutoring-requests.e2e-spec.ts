import request from 'supertest';
import { Client } from 'pg';

const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL = process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';
const password = 'SuperSecret123';
const tag = `reqcrud_${Date.now()}`;

describe('Tutoring requests — create/mine/close (e2e)', () => {
  let db: Client;
  let studentTok: string;
  let courseId: string;

  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${name}@peertute.test`, password, name, phone: '+260970005000' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
    const s = await signup('Student');
    studentTok = s.token;
    const bearer = { Authorization: `Bearer ${studentTok}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    const schools = await request(BASE).get(`/api/universities/${unis.body[0].id}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    courseId = courses.body[0].id;
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  const auth = (tok: string) => ({ Authorization: `Bearer ${tok}` });

  it('requires auth', () => request(BASE).post('/api/tutoring-requests').send({}).expect(401));

  it('creates a request and returns it in mine', async () => {
    const created = await request(BASE)
      .post('/api/tutoring-requests')
      .set(auth(studentTok))
      .send({ courseId, description: 'Need help before Friday', budgetZmw: 80, deadline: '2030-01-01' })
      .expect(201);
    expect(created.body.budgetZmw).toBe(80);
    expect(created.body.deadline).toBe('2030-01-01');
    expect(created.body.closedAt).toBeNull();
    expect(created.body.interestedTutors).toEqual([]);

    const mine = await request(BASE).get('/api/tutoring-requests/mine').set(auth(studentTok)).expect(200);
    expect(mine.body.items.some((r: { id: string }) => r.id === created.body.id)).toBe(true);
  });

  it('creates a request with no deadline (optional field)', async () => {
    const created = await request(BASE)
      .post('/api/tutoring-requests')
      .set(auth(studentTok))
      .send({ courseId, description: 'Any time works', budgetZmw: 50 })
      .expect(201);
    expect(created.body.deadline).toBeNull();
  });

  it('closes a request (owner-only) and it stays visible in mine with closedAt set', async () => {
    const created = await request(BASE)
      .post('/api/tutoring-requests')
      .set(auth(studentTok))
      .send({ courseId, description: 'To be closed', budgetZmw: 60 })
      .expect(201);

    const other = await signup('Other');
    await request(BASE)
      .patch(`/api/tutoring-requests/${created.body.id}/close`)
      .set(auth(other.token))
      .expect(403);

    const closed = await request(BASE)
      .patch(`/api/tutoring-requests/${created.body.id}/close`)
      .set(auth(studentTok))
      .expect(200);
    expect(closed.body.closedAt).not.toBeNull();

    const mine = await request(BASE).get('/api/tutoring-requests/mine').set(auth(studentTok)).expect(200);
    const found = mine.body.items.find((r: { id: string }) => r.id === created.body.id);
    expect(found.closedAt).not.toBeNull();
  });

  it('closing an unknown request 404s', () =>
    request(BASE).patch('/api/tutoring-requests/999999999/close').set(auth(studentTok)).expect(404));
});

describe('Tutoring requests — matching + express interest (e2e)', () => {
  let db: Client;
  let studentTok: string;
  let tutorTok: string;
  let otherCourseTutorTok: string;
  let courseId: string;
  let otherCourseId: string;
  let universityId: string;

  const signup2 = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}2_${name}@peertute.test`, password, name, phone: '+260970006000' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const s = await signup2('Student');
    studentTok = s.token;
    const bearer = { Authorization: `Bearer ${studentTok}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    universityId = unis.body[0].id;
    const schools = await request(BASE).get(`/api/universities/${universityId}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    courseId = courses.body[0].id;
    otherCourseId = courses.body[1]?.id ?? courses.body[0].id;

    // The student's own student_profile starts with no university/school/program (set at
    // signup with `create: {}`) — matching/expressInterest both key off the student's
    // university, so it must be set here or every request would look "no university" to them.
    await request(BASE)
      .put('/api/me/student-profile')
      .set(bearer)
      .send({ programId: programs.body[0].id })
      .expect(200);

    const t = await signup2('Tutor');
    tutorTok = t.token;
    const reg = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseId] })
      .expect(201);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [reg.body.userId]);

    const t2 = await signup2('OtherCourseTutor');
    otherCourseTutorTok = t2.token;
    const reg2 = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t2.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [otherCourseId] })
      .expect(201);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [reg2.body.userId]);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}2_%`]);
    await db.end();
  });

  const auth = (tok: string) => ({ Authorization: `Bearer ${tok}` });

  it('matching only shows requests for courses the tutor teaches, at their own university', async () => {
    const created = await request(BASE)
      .post('/api/tutoring-requests')
      .set(auth(studentTok))
      .send({ courseId, description: 'Matching test', budgetZmw: 70 })
      .expect(201);

    const matches = await request(BASE).get('/api/tutoring-requests/matching').set(auth(tutorTok)).expect(200);
    expect(matches.body.items.some((r: { id: string }) => r.id === created.body.id)).toBe(true);

    if (otherCourseId !== courseId) {
      const noMatch = await request(BASE).get('/api/tutoring-requests/matching').set(auth(otherCourseTutorTok)).expect(200);
      expect(noMatch.body.items.some((r: { id: string }) => r.id === created.body.id)).toBe(false);
    }
  });

  it('expresses interest, is idempotent, and closed requests are rejected', async () => {
    const created = await request(BASE)
      .post('/api/tutoring-requests')
      .set(auth(studentTok))
      .send({ courseId, description: 'Interest test', budgetZmw: 70 })
      .expect(201);

    const first = await request(BASE).post(`/api/tutoring-requests/${created.body.id}/interest`).set(auth(tutorTok)).expect(201);
    const second = await request(BASE).post(`/api/tutoring-requests/${created.body.id}/interest`).set(auth(tutorTok)).expect(201);
    expect(second.body.interestId).toBe(first.body.interestId);

    await request(BASE).patch(`/api/tutoring-requests/${created.body.id}/close`).set(auth(studentTok)).expect(200);
    await request(BASE).post(`/api/tutoring-requests/${created.body.id}/interest`).set(auth(otherCourseTutorTok)).expect(409);
  });

  it('a tutor with an existing interest can still resume it (idempotent) after the request closes', async () => {
    const created = await request(BASE)
      .post('/api/tutoring-requests')
      .set(auth(studentTok))
      .send({ courseId, description: 'Resume-after-close test', budgetZmw: 70 })
      .expect(201);

    const before = await request(BASE).post(`/api/tutoring-requests/${created.body.id}/interest`).set(auth(tutorTok)).expect(201);
    await request(BASE).patch(`/api/tutoring-requests/${created.body.id}/close`).set(auth(studentTok)).expect(200);
    const after = await request(BASE).post(`/api/tutoring-requests/${created.body.id}/interest`).set(auth(tutorTok)).expect(201);
    expect(after.body.interestId).toBe(before.body.interestId);
  });

  it('rejects interest from a tutor who does not teach the course', async () => {
    if (otherCourseId === courseId) return; // only one course seeded in this environment
    const created = await request(BASE)
      .post('/api/tutoring-requests')
      .set(auth(studentTok))
      .send({ courseId, description: 'Course mismatch test', budgetZmw: 70 })
      .expect(201);
    await request(BASE).post(`/api/tutoring-requests/${created.body.id}/interest`).set(auth(otherCourseTutorTok)).expect(400);
  });
});
