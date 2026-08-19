import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

const DB_URL = process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const password = 'SuperSecret123';
const tag = `academics_${Date.now()}`;
const ADMIN_EMAIL = process.env.STAFF_BOOTSTRAP_EMAIL ?? 'admin@peertute.local';
const ADMIN_PASSWORD = process.env.STAFF_BOOTSTRAP_PASSWORD ?? 'ChangeMe123!';

// A short per-call random token, NOT the shared `tag` above — several test cases in this
// file need their catalog text to be fuzzy-DISSIMILAR from every other test case's text
// (they're all checked against the same `program`/`course` table via trigram similarity).
// A single long shared suffix (like the full millisecond timestamp in `tag`) would itself
// dominate the similarity score between two otherwise-unrelated strings and cause false
// matches — this was a real bug caught while writing these tests, not a hypothetical one.
const uniq = () => Math.random().toString(36).slice(2, 8);

describe('Academics — autocomplete catalog resolve/suggest (e2e)', () => {
  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${name}@peertute.test`, password, name, phone: '+260970009000' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  const auth = (tok: string) => ({ Authorization: `Bearer ${tok}` });

  let adminToken: string;
  let db: Client;

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
    const login = await request(BASE)
      .post('/api/admin/auth/login')
      .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD })
      .expect(200);
    adminToken = login.body.accessToken;
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('a brand-new program resolves to a pending row, invisible to suggest', async () => {
    const u = await signup('P1');
    const text = `${uniq()} ${uniq()} ${uniq()}`;
    const resolved = await request(BASE)
      .post('/api/programs/resolve')
      .set(auth(u.token))
      .send({ text })
      .expect(201);
    expect(resolved.body.status).toBe('pending');
    expect(resolved.body.name).toBe(text);

    const suggested = await request(BASE)
      .get(`/api/programs/suggest?q=${encodeURIComponent(text)}`)
      .set(auth(u.token))
      .expect(200);
    expect(suggested.body.items.some((i: { id: string }) => i.id === resolved.body.id)).toBe(false);
  });

  it('a second distinct user resolving identical text promotes the pending program to approved', async () => {
    const u1 = await signup('P2a');
    const u2 = await signup('P2b');
    const text = `${uniq()} ${uniq()} ${uniq()}`;

    const first = await request(BASE).post('/api/programs/resolve').set(auth(u1.token)).send({ text }).expect(201);
    expect(first.body.status).toBe('pending');

    const second = await request(BASE).post('/api/programs/resolve').set(auth(u2.token)).send({ text }).expect(201);
    expect(second.body.id).toBe(first.body.id);
    expect(second.body.status).toBe('approved');

    const suggested = await request(BASE)
      .get(`/api/programs/suggest?q=${encodeURIComponent(text)}`)
      .set(auth(u1.token))
      .expect(200);
    expect(suggested.body.items.some((i: { id: string }) => i.id === first.body.id)).toBe(true);

    // The same user resolving again is a no-op endorsement, not a second distinct vote —
    // already approved by the 2-distinct-user threshold above, so this just confirms it
    // doesn't error or duplicate.
    const third = await request(BASE).post('/api/programs/resolve').set(auth(u1.token)).send({ text }).expect(201);
    expect(third.body.id).toBe(first.body.id);
  });

  it('same flow works for courses (create pending, promote on second endorser)', async () => {
    const u1 = await signup('C1a');
    const u2 = await signup('C1b');
    // Creating a course now requires a code AND a name, so this text is shaped like one a
    // student would actually type. Programs have no such rule, which is why the program
    // test above still uses bare words.
    const text = `ZZ${Math.floor(100 + Math.random() * 900)} ${uniq()} ${uniq()}`;

    const first = await request(BASE).post('/api/courses/resolve').set(auth(u1.token)).send({ text }).expect(201);
    expect(first.body.status).toBe('pending');

    const suggestedBefore = await request(BASE)
      .get(`/api/courses/suggest?q=${encodeURIComponent(text)}`)
      .set(auth(u1.token))
      .expect(200);
    // Pending courses ARE suggested now (2026-08-17). Before that they were hidden until two
    // endorsers promoted them, which made a tutor's own course unfindable and the tutor
    // invisible in search. Promotion still matters for ranking, not for visibility.
    expect(suggestedBefore.body.items.some((i: { id: string }) => i.id === first.body.id)).toBe(true);

    const second = await request(BASE).post('/api/courses/resolve').set(auth(u2.token)).send({ text }).expect(201);
    expect(second.body.id).toBe(first.body.id);
    expect(second.body.status).toBe('approved');

    const suggestedAfter = await request(BASE)
      .get(`/api/courses/suggest?q=${encodeURIComponent(text)}`)
      .set(auth(u1.token))
      .expect(200);
    expect(suggestedAfter.body.items.some((i: { id: string }) => i.id === first.body.id)).toBe(true);
  });

  it('creating a course requires both a code and a name', async () => {
    const u = await signup('CG1');

    // Name with no code: this is what produced the invented placeholder codes that reached
    // the admin console as gibberish.
    const nameOnly = await request(BASE)
      .post('/api/courses/resolve')
      .set(auth(u.token))
      .send({ text: `${uniq()} ${uniq()}` })
      .expect(400);
    expect(nameOnly.body.message).toMatch(/course code/i);

    // Code with no name: creates an entry nobody can recognise in a picker.
    const codeOnly = await request(BASE)
      .post('/api/courses/resolve')
      .set(auth(u.token))
      .send({ text: `ZQ${Math.floor(100 + Math.random() * 900)}` })
      .expect(400);
    expect(codeOnly.body.message).toMatch(/course name/i);

    // Both halves: accepted.
    const ok = await request(BASE)
      .post('/api/courses/resolve')
      .set(auth(u.token))
      .send({ text: `ZQ${Math.floor(100 + Math.random() * 900)} ${uniq()} Technology` })
      .expect(201);
    expect(ok.body.status).toBe('pending');
  });

  it('an existing course is still matchable by its bare code', async () => {
    const u1 = await signup('CG2a');
    const u2 = await signup('CG2b');
    const code = `ZW${Math.floor(100 + Math.random() * 900)}`;

    const created = await request(BASE)
      .post('/api/courses/resolve')
      .set(auth(u1.token))
      .send({ text: `${code} ${uniq()} Systems` })
      .expect(201);

    // The completeness rule gates creation only. Typing just the code to find a course that
    // already exists is normal, and must keep working.
    const matched = await request(BASE)
      .post('/api/courses/resolve')
      .set(auth(u2.token))
      .send({ text: code })
      .expect(201);
    expect(matched.body.id).toBe(created.body.id);
  });

  it('a rejected program is excluded from later fuzzy-match reuse', async () => {
    const u1 = await signup('R1');
    const u2 = await signup('R2');
    const text = `${uniq()} ${uniq()} ${uniq()}`;

    const first = await request(BASE).post('/api/programs/resolve').set(auth(u1.token)).send({ text }).expect(201);
    expect(first.body.status).toBe('pending');

    await request(BASE)
      .post(`/api/admin/catalog/program/${first.body.id}/reject`)
      .set(auth(adminToken))
      .expect(200);

    // A second, independent submission of the exact same text must NOT silently revive
    // the rejected row — it should create its own new pending row instead.
    const second = await request(BASE).post('/api/programs/resolve').set(auth(u2.token)).send({ text }).expect(201);
    expect(second.body.id).not.toBe(first.body.id);
    expect(second.body.status).toBe('pending');
  });

  it('admin can force-approve a pending program regardless of endorsement count', async () => {
    const u = await signup('F1');
    const text = `${uniq()} ${uniq()} ${uniq()}`;

    const resolved = await request(BASE).post('/api/programs/resolve').set(auth(u.token)).send({ text }).expect(201);
    expect(resolved.body.status).toBe('pending');

    await request(BASE)
      .post(`/api/admin/catalog/program/${resolved.body.id}/approve`)
      .set(auth(adminToken))
      .expect(200);

    const suggested = await request(BASE)
      .get(`/api/programs/suggest?q=${encodeURIComponent(text)}`)
      .set(auth(u.token))
      .expect(200);
    expect(suggested.body.items.some((i: { id: string }) => i.id === resolved.body.id)).toBe(true);
  });

  it('the admin pending-catalog list shows submitter and endorsement count', async () => {
    const u = await signup('L1');
    const text = `${uniq()} ${uniq()} ${uniq()}`;
    const resolved = await request(BASE).post('/api/programs/resolve').set(auth(u.token)).send({ text }).expect(201);

    const listing = await request(BASE)
      .get('/api/admin/catalog/pending?type=program')
      .set(auth(adminToken))
      .expect(200);
    const row = listing.body.items.find((i: { id: string }) => i.id === resolved.body.id);
    expect(row).toBeDefined();
    expect(row.text).toBe(text);
    expect(row.endorsementCount).toBe(1);
  });
});

describe('Academics — year of study validation (e2e)', () => {
  let db: Client;

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_yos_%`]);
    await db.end();
  });

  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_yos_${name}@peertute.test`, password, name, phone: '+260970009100' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };
  const auth = (tok: string) => ({ Authorization: `Bearer ${tok}` });

  it('accepts a valid tutor registration yearOfStudy (1-5) and rejects out of range', async () => {
    const u = await signup('T1');
    const unis = await request(BASE).get('/api/universities').set(auth(u.token)).expect(200);
    const universityId = unis.body[0].id;

    const ok = await request(BASE)
      .post('/api/me/tutor-registration')
      .set(auth(u.token))
      .send({ universityId, defaultRate: 100, yearOfStudy: 3 })
      .expect(201);
    expect(ok.body.yearOfStudy).toBe(3);

    const u2 = await signup('T2');
    await request(BASE)
      .post('/api/me/tutor-registration')
      .set(auth(u2.token))
      .send({ universityId, defaultRate: 100, yearOfStudy: 6 })
      .expect(400);
  });

  it('accepts a valid tutoring-request yearOfStudy (1-5) and rejects out of range', async () => {
    const u = await signup('S1');
    const unis = await request(BASE).get('/api/universities').set(auth(u.token)).expect(200);
    const schools = await request(BASE).get(`/api/universities/${unis.body[0].id}/schools`).set(auth(u.token)).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(auth(u.token)).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(auth(u.token)).expect(200);
    const courseId = courses.body[0].id;

    const ok = await request(BASE)
      .post('/api/tutoring-requests')
      .set(auth(u.token))
      .send({ courseId, description: 'Need help', budgetZmw: 50, yearOfStudy: 2 })
      .expect(201);
    expect(ok.body.yearOfStudy).toBe(2);

    await request(BASE)
      .post('/api/tutoring-requests')
      .set(auth(u.token))
      .send({ courseId, description: 'Need help', budgetZmw: 50, yearOfStudy: 0 })
      .expect(400);
  });
});
