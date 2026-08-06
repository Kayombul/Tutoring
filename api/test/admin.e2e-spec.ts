import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

/**
 * Admin backend against a RUNNING server: staff auth + role scoping, the verification
 * loop (submit → approve → discoverable), ban, moderation strike, and the audit trail.
 * Requires the bootstrap admin (STAFF_BOOTSTRAP_EMAIL/PASSWORD) to exist.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';
const ADMIN_EMAIL = process.env.STAFF_BOOTSTRAP_EMAIL ?? 'admin@peertute.local';
const ADMIN_PASSWORD = process.env.STAFF_BOOTSTRAP_PASSWORD ?? 'ChangeMe123!';

const password = 'SuperSecret123';
const tag = `adme_${Date.now()}`;

describe('Admin backend (e2e)', () => {
  let db: Client;
  let adminTok: string;
  let modTok: string;
  let modEmail: string;
  let auditBaseline = 0;
  const u: Record<string, { token: string; id: string; email: string }> = {};
  let courseId: string;

  const sGet = (p: string, tok: string) => request(BASE).get(p).set('Authorization', `Bearer ${tok}`);
  const sPost = (p: string, tok: string, body?: object) =>
    request(BASE).post(p).set('Authorization', `Bearer ${tok}`).send(body ?? {});

  const signup = async (key: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${key}@peertute.test`, password, name: key, phone: '+260970000500' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    u[key] = { token: r.body.accessToken, id: r.body.user.id, email: `${tag}_${key}@peertute.test` };
  };
  const inSearch = async (tutorId: string) =>
    (await sGet(`/api/tutors?courseId=${courseId}`, u.student.token).expect(200)).body.items.some(
      (t: { id: string }) => t.id === tutorId,
    );

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
    auditBaseline = Number((await db.query(`SELECT COALESCE(MAX(id),0) AS m FROM admin_action`)).rows[0].m);

    adminTok = (
      await request(BASE).post('/api/admin/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }).expect(200)
    ).body.accessToken;

    modEmail = `${tag}_mod@peertute.local`;
    await sPost('/api/admin/staff', adminTok, { name: 'Mod', email: modEmail, password: 'ModPass123', role: 'moderator' }).expect(201);
    modTok = (
      await request(BASE).post('/api/admin/auth/login').send({ email: modEmail, password: 'ModPass123' }).expect(200)
    ).body.accessToken;

    await signup('student');
    await signup('tutor');
    const unis = await sGet('/api/universities', u.student.token).expect(200);
    const schools = await sGet(`/api/universities/${unis.body[0].id}/schools`, u.student.token).expect(200);
    const programs = await sGet(`/api/schools/${schools.body[0].id}/programs`, u.student.token).expect(200);
    const courses = await sGet(`/api/programs/${programs.body[0].id}/courses`, u.student.token).expect(200);
    courseId = courses.body[0].id;
    await sPost('/api/me/tutor-registration', u.tutor.token, { universityId: unis.body[0].id, defaultRate: 100, courseIds: [courseId] }).expect(201);
  });

  afterAll(async () => {
    // Remove test-created audit rows first (FK RESTRICT on staff_id), then the staff + users.
    await db.query(`DELETE FROM admin_action WHERE id > $1`, [auditBaseline]);
    await db.query(`DELETE FROM staff_user WHERE email = $1`, [modEmail]);
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('authenticates staff and rejects user tokens', async () => {
    const me = await sGet('/api/admin/auth/me', adminTok).expect(200);
    expect(me.body.role).toBe('admin');
    await request(BASE).post('/api/admin/auth/login').send({ email: ADMIN_EMAIL, password: 'nope' }).expect(401);
    await sGet('/api/admin/dashboard', u.student.token).expect(401); // a user JWT is not a staff JWT
    await sGet('/api/admin/dashboard', modTok).expect(200);
  });

  it('runs the verification loop: submit → approve → discoverable', async () => {
    expect(await inSearch(u.tutor.id)).toBe(false); // unverified
    await sPost('/api/me/tutor-verification', u.tutor.token, {
      resultSlipRef: `verification/${u.tutor.id}/slip.jpg`,
      livePhotoRef: `verification/${u.tutor.id}/selfie.jpg`,
    }).expect(200);

    const queue = await sGet('/api/admin/verifications', modTok).expect(200);
    expect(queue.body.items.some((v: { tutorId: string }) => v.tutorId === u.tutor.id)).toBe(true);

    const approve = await sPost(`/api/admin/verifications/${u.tutor.id}/approve`, modTok).expect(200);
    expect(approve.body.verificationState).toBe('approved');
    expect(await inSearch(u.tutor.id)).toBe(true);
  });

  it('enforces admin-only ban and moderator strike/resolve', async () => {
    await signup('victim');
    // stranger report (no shared history) → open, no auto strike
    await sPost('/api/reports', u.student.token, { targetId: u.victim.id, reportType: 'misconduct', reason: 'spam' }).expect(201);
    const report = (await sGet('/api/admin/reports', modTok).expect(200)).body.items.find(
      (r: { target: { id: string } }) => r.target.id === u.victim.id,
    );
    expect(report).toBeDefined();

    const strike = await sPost(`/api/admin/reports/${report.id}/strike`, modTok, { weight: 1 }).expect(200);
    expect(strike.body.weight).toBe(1);
    await sPost(`/api/admin/reports/${report.id}/resolve`, modTok, { note: 'done' }).expect(200);

    await sPost(`/api/admin/users/${u.victim.id}/ban`, modTok, {}).expect(403); // moderator can't ban
    await sPost(`/api/admin/users/${u.victim.id}/ban`, adminTok, { reason: 'abuse' }).expect(200);
    await request(BASE).post('/api/auth/login').send({ email: u.victim.email, password }).expect(401); // banned
    await sPost(`/api/admin/users/${u.victim.id}/unban`, adminTok).expect(200);
  });

  it('scopes subscription actions to admins and writes the audit trail', async () => {
    await sPost(`/api/admin/subscriptions/${u.tutor.id}/comp`, modTok, { months: 1 }).expect(403);
    const comp = await sPost(`/api/admin/subscriptions/${u.tutor.id}/comp`, adminTok, { months: 3 }).expect(200);
    expect(comp.body.status).toBe('active');

    const audit = await sGet('/api/admin/audit', adminTok).expect(200);
    const actions = audit.body.items.map((a: { action: string }) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['verification_approved', 'user_ban', 'strike_issued', 'subscription_comped']));
  });

  it('lists group sessions for staff', async () => {
    const r = await sGet('/api/admin/group-sessions', modTok).expect(200);
    expect(Array.isArray(r.body.items)).toBe(true);
    expect(r.body).toHaveProperty('total');
  });
});
