import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

/**
 * End-to-end auth flow against a RUNNING api instance (default http://localhost:3000).
 * See app.e2e-spec.ts for why these hit the live server over HTTP rather than booting
 * Nest in-process. Cleanup uses pg directly (pure JS — no Prisma WASM in the test VM).
 *
 * Start the server first:  node dist/main.js
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';

describe('Auth (e2e)', () => {
  const email = `e2e_auth_${Date.now()}@peertute.test`;
  const password = 'SuperSecret123';
  let accessToken: string;
  let refreshToken: string;

  afterAll(async () => {
    const client = new Client({ connectionString: DB_URL });
    await client.connect();
    await client.query("DELETE FROM app_user WHERE email LIKE 'e2e_auth_%'"); // cascades to tokens
    await client.end();
  });

  it('signs up and returns tokens + a student account', async () => {
    const res = await request(BASE)
      .post('/api/auth/signup')
      .send({ email, password, name: 'E2E User', phone: '+260970000001' })
      .expect(201);
    await acceptGuidelines(BASE, res.body.accessToken);

    expect(res.body.user.email).toBe(email);
    expect(res.body.user.isStudent).toBe(true);
    expect(res.body.user.isTutor).toBe(false);
    expect(res.body.user).not.toHaveProperty('password_hash');
    expect(typeof res.body.accessToken).toBe('string');
    expect(typeof res.body.refreshToken).toBe('string');
    accessToken = res.body.accessToken;
    refreshToken = res.body.refreshToken;
  });

  it('rejects a weak password with 400', () =>
    request(BASE)
      .post('/api/auth/signup')
      .send({ email: `weak_${Date.now()}@peertute.test`, password: 'short', name: 'X', phone: '+260970000002' })
      .expect(400));

  it('rejects a duplicate email with 409', () =>
    request(BASE)
      .post('/api/auth/signup')
      .send({ email, password, name: 'Dup', phone: '+260970000003' })
      .expect(409));

  it('returns the current user with a valid token', () =>
    request(BASE)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200)
      .then((r) => {
        expect(r.body.email).toBe(email);
      }));

  it('rejects /me without a token', () => request(BASE).get('/api/auth/me').expect(401));

  it('logs in with correct credentials', () =>
    request(BASE)
      .post('/api/auth/login')
      .send({ email, password })
      .expect(200)
      .then((r) => {
        refreshToken = r.body.refreshToken;
        expect(r.body.accessToken).toBeTruthy();
      }));

  it('rejects login with a wrong password (401)', () =>
    request(BASE).post('/api/auth/login').send({ email, password: 'wrong' }).expect(401));

  it('rotates the refresh token, revoking the old one', async () => {
    const rotated = await request(BASE)
      .post('/api/auth/refresh')
      .send({ refreshToken })
      .expect(200);
    expect(rotated.body.refreshToken).not.toBe(refreshToken);

    // The old token is now dead.
    await request(BASE).post('/api/auth/refresh').send({ refreshToken }).expect(401);
    refreshToken = rotated.body.refreshToken;
  });

  it('refresh reflects a role change made after the token was issued', async () => {
    const tutorEmail = `e2e_auth_tutorrefresh_${Date.now()}@peertute.test`;
    const signup = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: tutorEmail, password, name: 'Refresh Tutor', phone: '+260970000004' })
      .expect(201);
    await acceptGuidelines(BASE, signup.body.accessToken);
    expect(signup.body.user.isTutor).toBe(false);
    const tutorAccess = signup.body.accessToken as string;
    const tutorRefresh = signup.body.refreshToken as string;

    const unis = await request(BASE)
      .get('/api/universities')
      .set('Authorization', `Bearer ${tutorAccess}`)
      .expect(200);
    const universityId = unis.body[0].id;

    await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${tutorAccess}`)
      .send({ universityId, defaultRate: 100, defaultHours: 2 })
      .expect(201);
    await acceptGuidelines(BASE, tutorAccess);

    const refreshed = await request(BASE)
      .post('/api/auth/refresh')
      .send({ refreshToken: tutorRefresh })
      .expect(200);
    expect(refreshed.body.user.isTutor).toBe(true);
  });

  it('logs out and invalidates the refresh token', async () => {
    await request(BASE).post('/api/auth/logout').send({ refreshToken }).expect(204);
    await request(BASE).post('/api/auth/refresh').send({ refreshToken }).expect(401);
  });
});
