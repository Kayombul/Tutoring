import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

/**
 * Attachments on a tutoring-request brief (URGENT_BUGS item 14, Task 6).
 *
 * Two gates meet here and they are deliberately different: attaching is Student+, opening
 * someone else's attachment is Tutor Pro, and seeing that attachments EXIST is free — a
 * Standard tutor should be able to tell what upgrading would buy them.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL = process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';
const password = 'SuperSecret123';
const tag = `reqatt_${Date.now()}`;

describe('Tutoring-request brief attachments (e2e)', () => {
  let db: Client;
  const u: Record<string, { token: string; id: string }> = {};
  let requestId: string;
  let courseId: string;

  const get = (p: string, tok: string) =>
    request(BASE).get(p).set('Authorization', `Bearer ${tok}`);
  const post = (p: string, tok: string, body?: object) =>
    request(BASE).post(p).set('Authorization', `Bearer ${tok}`).send(body ?? {});

  const attach = (tok: string, id: string, name = 'brief.pdf', mime = 'application/pdf', bytes = 20_000) =>
    request(BASE)
      .post(`/api/tutoring-requests/${id}/attachments`)
      .set('Authorization', `Bearer ${tok}`)
      .attach('file', Buffer.alloc(bytes), { filename: name, contentType: mime });

  const setTier = (userId: string, plan: string) =>
    db.query(
      `INSERT INTO subscription (user_id, plan, status) VALUES ($1, $2::plan_tier, 'active')
       ON CONFLICT (user_id) DO UPDATE SET plan = EXCLUDED.plan, status = 'active'`,
      [userId, plan],
    );
  const clearTier = (userId: string) => db.query(`DELETE FROM subscription WHERE user_id=$1`, [userId]);

  const signup = async (key: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${key}@peertute.test`, password, name: key, phone: '+260970008000' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    u[key] = { token: r.body.accessToken, id: r.body.user.id };
  };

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

    requestId = (
      await post('/api/tutoring-requests', u.student.token, {
        courseId,
        description: 'Need help with question 3 of the assignment',
        budgetZmw: 150,
      }).expect(201)
    ).body.id;
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('refuses a free student, naming Student+', async () => {
    await clearTier(u.student.id);
    const r = await attach(u.student.token, requestId);
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({
      code: 'ENTITLEMENT_REQUIRED',
      capability: 'canAttachToRequests',
      requiredTier: 'student_plus',
    });
  });

  it('lets a Student+ student attach', async () => {
    await setTier(u.student.id, 'student_plus');
    const r = await attach(u.student.token, requestId);
    expect(r.status).toBe(201);
    expect(r.body.name).toBe('brief.pdf');
  });

  it('returns attachment metadata on the request, so tutors can see what exists', async () => {
    const mine = await get('/api/tutoring-requests/mine', u.student.token).expect(200);
    const found = mine.body.items.find((i: { id: string }) => i.id === requestId);
    expect(found.attachments).toHaveLength(1);
    expect(found.attachments[0]).toMatchObject({ name: 'brief.pdf', mime: 'application/pdf' });
  });

  it('lets the student open their own attachment without any Pro tier', async () => {
    const mine = await get('/api/tutoring-requests/mine', u.student.token).expect(200);
    const attachmentId = mine.body.items.find((i: { id: string }) => i.id === requestId).attachments[0].id;
    const r = await get(`/api/tutoring-requests/${requestId}/attachments/${attachmentId}`, u.student.token);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('application/pdf');
  });

  it('refuses a non-Pro tutor the bytes, naming Tutor Pro', async () => {
    await clearTier(u.tutor.id);
    const mine = await get('/api/tutoring-requests/mine', u.student.token).expect(200);
    const attachmentId = mine.body.items.find((i: { id: string }) => i.id === requestId).attachments[0].id;
    const r = await get(`/api/tutoring-requests/${requestId}/attachments/${attachmentId}`, u.tutor.token);
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ requiredTier: 'tutor_pro' });
  });

  it('lets a Tutor Pro tutor open it', async () => {
    await setTier(u.tutor.id, 'tutor_pro');
    const mine = await get('/api/tutoring-requests/mine', u.student.token).expect(200);
    const attachmentId = mine.body.items.find((i: { id: string }) => i.id === requestId).attachments[0].id;
    const r = await get(`/api/tutoring-requests/${requestId}/attachments/${attachmentId}`, u.tutor.token);
    expect(r.status).toBe(200);
  });

  it('refuses another student attaching to a request that is not theirs', async () => {
    await signup('outsider');
    await setTier(u.outsider.id, 'student_plus');
    const r = await attach(u.outsider.token, requestId);
    expect(r.status).toBe(403);
  });

  it('caps a brief at five files', async () => {
    await setTier(u.student.id, 'student_plus');
    // One is already attached; four more reach the cap, the sixth is refused.
    for (let i = 0; i < 4; i++) {
      expect((await attach(u.student.token, requestId, `extra${i}.pdf`)).status).toBe(201);
    }
    const over = await attach(u.student.token, requestId, 'sixth.pdf');
    expect(over.status).toBe(400);
    expect(JSON.stringify(over.body.message)).toContain('at most 5');
  });

  it('lets the student remove their own attachment', async () => {
    const mine = await get('/api/tutoring-requests/mine', u.student.token).expect(200);
    const attachmentId = mine.body.items.find((i: { id: string }) => i.id === requestId).attachments[0].id;
    await request(BASE)
      .delete(`/api/tutoring-requests/${requestId}/attachments/${attachmentId}`)
      .set('Authorization', `Bearer ${u.student.token}`)
      .expect(200);
    const after = await get('/api/tutoring-requests/mine', u.student.token).expect(200);
    expect(after.body.items.find((i: { id: string }) => i.id === requestId).attachments).toHaveLength(4);
  });

  it('requires auth', () =>
    request(BASE).post(`/api/tutoring-requests/${requestId}/attachments`).expect(401));
});
