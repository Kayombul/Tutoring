import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

/**
 * Verification document upload + staff viewing against a RUNNING server (LocalDisk driver).
 * See app.e2e-spec.ts for the HTTP-integration rationale.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL =
  process.env.DATABASE_URL ??
  'postgresql://peertute:peertute@127.0.0.1:5433/peertute';
const password = 'SuperSecret123';
const tag = `upl_${Date.now()}`;

// A valid 1x1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

describe('Verification uploads (e2e)', () => {
  let db: Client;
  let tutorTok: string;
  let studentTok: string;

  const post = (p: string, tok: string) =>
    request(BASE).post(p).set('Authorization', `Bearer ${tok}`);
  const get = (p: string, tok: string) =>
    request(BASE).get(p).set('Authorization', `Bearer ${tok}`);

  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({
        email: `${tag}_${name}@peertute.test`,
        password,
        name,
        phone: '+260970008000',
      })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    return {
      token: r.body.accessToken as string,
      id: r.body.user.id as string,
    };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
    const tutor = await signup('Tutor');
    const student = await signup('Student');
    tutorTok = tutor.token;
    studentTok = student.token;

    const unis = await get('/api/universities', tutorTok).expect(200);
    const schools = await get(
      `/api/universities/${unis.body[0].id}/schools`,
      tutorTok,
    ).expect(200);
    const programs = await get(
      `/api/schools/${schools.body[0].id}/programs`,
      tutorTok,
    ).expect(200);
    const courses = await get(
      `/api/programs/${programs.body[0].id}/courses`,
      tutorTok,
    ).expect(200);
    await post('/api/me/tutor-registration', tutorTok)
      .send({
        universityId: unis.body[0].id,
        defaultRate: 100,
        courseIds: [courses.body[0].id],
      })
      .expect(201);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('uploads two documents and submits for verification', async () => {
    const slip = await post('/api/me/verification-documents', tutorTok)
      .field('type', 'result_slip')
      .attach('file', PNG, { filename: 'slip.png', contentType: 'image/png' })
      .expect(201);
    expect(slip.body.key).toMatch(/^verification\/\d+\/[0-9a-f-]{36}\.png$/);

    const photo = await post('/api/me/verification-documents', tutorTok)
      .field('type', 'live_photo')
      .attach('file', PNG, { filename: 'me.png', contentType: 'image/png' })
      .expect(201);

    await post('/api/me/tutor-verification', tutorTok)
      .send({ resultSlipRef: slip.body.key, livePhotoRef: photo.body.key })
      .expect(200)
      .then((r) => expect(r.body.verificationState).toBe('pending'));
  });

  it('rejects an unsupported mimetype and an oversize file', async () => {
    await post('/api/me/verification-documents', tutorTok)
      .field('type', 'live_photo')
      .attach('file', Buffer.from('hello'), {
        filename: 'x.txt',
        contentType: 'text/plain',
      })
      .expect(400);

    const big = Buffer.alloc(9 * 1024 * 1024, 1); // 9 MiB > 8 MiB
    await post('/api/me/verification-documents', tutorTok)
      .field('type', 'result_slip')
      .attach('file', big, { filename: 'big.png', contentType: 'image/png' })
      .expect(400);
  });

  it('rejects a verification submit with a ref outside the caller namespace', async () => {
    await post('/api/me/tutor-verification', tutorTok)
      .send({
        resultSlipRef: 'verification/999999/abc.png',
        livePhotoRef: 'verification/999999/def.png',
      })
      .expect(400);
  });

  it('forbids a non-tutor from uploading', async () => {
    await post('/api/me/verification-documents', studentTok)
      .field('type', 'result_slip')
      .attach('file', PNG, { filename: 'slip.png', contentType: 'image/png' })
      .expect(403);
  });

  it('lets staff fetch a document image, and 404s an unknown id', async () => {
    // Staff login (bootstrap admin).
    const login = await request(BASE)
      .post('/api/admin/auth/login')
      .send({ email: 'admin@peertute.local', password: 'ChangeMe123!' })
      .expect(200);
    const staffTok = login.body.accessToken as string;

    // Find our pending tutor's documents in the queue. Use a large pageSize so the
    // newly-created tutor (highest user_id, ordered last) is not paged off page 1.
    const queue = await request(BASE)
      .get('/api/admin/verifications')
      .query({ pageSize: 100 })
      .set('Authorization', `Bearer ${staffTok}`)
      .expect(200);
    // Compare case-insensitively: signup lowercases the address (the account-field guards
    // added for URGENT_BUGS item 4 apply a trim+toLowerCase transform), so the stored value
    // never matches the mixed-case literal this test sends.
    const mine = queue.body.items.find(
      (v: { email: string }) => v.email.toLowerCase() === `${tag}_tutor@peertute.test`,
    );
    expect(mine).toBeTruthy();
    const docId = mine.documents[0].id as string;

    const content = await request(BASE)
      .get(`/api/admin/verification-documents/${docId}/content`)
      .set('Authorization', `Bearer ${staffTok}`)
      .expect(200);
    expect(content.headers['content-type']).toContain('image/png');
    expect(Number(content.headers['content-length'])).toBeGreaterThan(0);

    await request(BASE)
      .get('/api/admin/verification-documents/99999999/content')
      .set('Authorization', `Bearer ${staffTok}`)
      .expect(404);
  });

  it('rejects a non-staff caller', async () => {
    await request(BASE)
      .get('/api/admin/verification-documents/1/content')
      .set('Authorization', `Bearer ${tutorTok}`)
      .expect(401);
  });
});
