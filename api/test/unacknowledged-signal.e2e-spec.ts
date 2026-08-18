import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

/**
 * The unconfirmed-payment signal in the moderation queue.
 *
 * Payment is off-platform, so a student who felt short-changed leaves no trace except never
 * confirming. These tests pin the two rules that stop that becoming an accusation: it takes
 * SEVERAL DIFFERENT students, and only sessions past their confirmation deadline count.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL = process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';
const ADMIN_EMAIL = process.env.STAFF_BOOTSTRAP_EMAIL ?? 'admin@peertute.local';
const ADMIN_PASSWORD = process.env.STAFF_BOOTSTRAP_PASSWORD ?? 'ChangeMe123!';
const password = 'SuperSecret123';
const tag = `unack_${Date.now()}`;
const nameTag = 'Zz' + Date.now().toString(36).replace(/[0-9]/g, (d) => String.fromCharCode(97 + Number(d)));

describe('Moderation — unconfirmed payment signal (e2e)', () => {
  let db: Client;
  let adminTok: string;
  let courseId: string;
  const u: Record<string, { token: string; id: string }> = {};

  const get = (p: string, tok: string) => request(BASE).get(p).set('Authorization', `Bearer ${tok}`);
  const post = (p: string, tok: string, body?: object) =>
    request(BASE).post(p).set('Authorization', `Bearer ${tok}`).send(body ?? {});

  const signup = async (key: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${key}@peertute.test`, password, name: `${nameTag}${key}`, phone: '+260970007700' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    u[key] = { token: r.body.accessToken, id: r.body.user.id };
  };

  /** A finished session the student never confirmed payment for, already past its deadline. */
  const unacknowledgedSession = async (studentId: string, tutorId: string, minutes = 60) => {
    const { rows } = await db.query(
      `INSERT INTO booking_session
         (student_id, tutor_id, course_id, status, dispute_resolution_value,
          payment_ack_student, payment_ack_tutor, payment_ack_deadline)
       VALUES ($1, $2, $3, 'completed', $4, false, true, now() - interval '1 day')
       RETURNING id`,
      [studentId, tutorId, courseId, minutes],
    );
    return rows[0].id as string;
  };

  const signal = async () =>
    (await get('/api/admin/signals/unacknowledged?pageSize=100', adminTok).expect(200)).body;

  const rowFor = (body: { items: { tutor: { id: string } }[] }, tutorId: string) =>
    body.items.find((i) => i.tutor.id === tutorId);

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
    adminTok = (
      await request(BASE).post('/api/admin/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }).expect(200)
    ).body.accessToken;

    await signup('tutor');
    await signup('studentA');
    await signup('studentB');

    const unis = await get('/api/universities', u.tutor.token).expect(200);
    const schools = await get(`/api/universities/${unis.body[0].id}/schools`, u.tutor.token).expect(200);
    const programs = await get(`/api/schools/${schools.body[0].id}/programs`, u.tutor.token).expect(200);
    const courses = await get(`/api/programs/${programs.body[0].id}/courses`, u.tutor.token).expect(200);
    courseId = courses.body[0].id;

    await post('/api/me/tutor-registration', u.tutor.token, {
      universityId: unis.body[0].id,
      defaultRate: 100,
      courseIds: [courseId],
    }).expect(201);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('ignores a single student who never confirmed', async () => {
    await unacknowledgedSession(u.studentA.id, u.tutor.id);
    // Two sessions, but the same student — still one person's silence, which says nothing.
    await unacknowledgedSession(u.studentA.id, u.tutor.id);
    expect(rowFor(await signal(), u.tutor.id)).toBeUndefined();
  });

  it('surfaces the tutor once a second, different student also never confirmed', async () => {
    await unacknowledgedSession(u.studentB.id, u.tutor.id, 30);
    const row = rowFor(await signal(), u.tutor.id);
    expect(row).toBeDefined();
    expect(row.distinctStudents).toBe(2);
    expect(row.sessionCount).toBe(3);
    expect(row.unpaidMinutes).toBe(150); // 60 + 60 + 30
  });

  it('ignores sessions still inside their confirmation window', async () => {
    await signup('tutorFresh');
    await signup('studentC');
    await post('/api/me/tutor-registration', u.tutorFresh.token, {
      universityId: (await get('/api/universities', u.tutorFresh.token).expect(200)).body[0].id,
      defaultRate: 100,
      courseIds: [courseId],
    }).expect(201);

    // Deadlines in the future: the students still have time to confirm, so this is not
    // evidence of anything yet.
    for (const student of [u.studentA, u.studentB, u.studentC]) {
      await db.query(
        `INSERT INTO booking_session
           (student_id, tutor_id, course_id, status, dispute_resolution_value,
            payment_ack_student, payment_ack_tutor, payment_ack_deadline)
         VALUES ($1, $2, $3, 'completed', 45, false, true, now() + interval '1 day')`,
        [student.id, u.tutorFresh.id, courseId],
      );
    }
    expect(rowFor(await signal(), u.tutorFresh.id)).toBeUndefined();
  });

  it('is staff-only', () =>
    request(BASE).get('/api/admin/signals/unacknowledged').expect(401));
});
