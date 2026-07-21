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
