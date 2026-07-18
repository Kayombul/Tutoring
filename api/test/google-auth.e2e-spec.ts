import request from 'supertest';
import { Client } from 'pg';

/**
 * Google Sign-In against a RUNNING server. Uses RealGoogleVerifier's opt-in sentinel-token
 * bypass (ALLOW_TEST_GOOGLE_TOKENS=true, see api/src/auth/google/real-google-verifier.ts) to
 * exercise the full verify → link/create → issue-tokens flow without a live Google API call.
 * See app.e2e-spec.ts for the HTTP-integration rationale.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';

function fakeGoogleToken(identity: {
  sub: string;
  email: string;
  name: string;
  emailVerified?: boolean;
}): string {
  const payload = { emailVerified: true, ...identity };
  return 'test-google-token:' + Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

const tag = `gauth_${Date.now()}`;

describe('Google Sign-In (e2e)', () => {
  let db: Client;

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('creates a new account via the pending-phone flow', async () => {
    const email = `${tag}_new@peertute.test`;
    const token = fakeGoogleToken({ sub: `${tag}-sub-new`, email, name: 'New Googler' });

    const first = await request(BASE).post('/api/auth/google').send({ idToken: token }).expect(200);
    expect(first.body.needsPhone).toBe(true);
    expect(typeof first.body.pendingToken).toBe('string');

    const completed = await request(BASE)
      .post('/api/auth/google/complete')
      .send({ pendingToken: first.body.pendingToken, phone: '+260970000001' })
      .expect(200);
    expect(completed.body.user.email).toBe(email);
    expect(completed.body.accessToken).toBeTruthy();

    const me = await request(BASE)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${completed.body.accessToken}`)
      .expect(200);
    expect(me.body.isStudent).toBe(true);

    const row = await db.query(`SELECT password_hash FROM app_user WHERE email=$1`, [email]);
    expect(row.rows[0].password_hash).toBeNull();
  });

  it('logs straight in on a second Google auth for an already-linked identity', async () => {
    const email = `${tag}_relink@peertute.test`;
    const sub = `${tag}-sub-relink`;
    const token = fakeGoogleToken({ sub, email, name: 'Relink Googler' });

    const first = await request(BASE).post('/api/auth/google').send({ idToken: token }).expect(200);
    await request(BASE)
      .post('/api/auth/google/complete')
      .send({ pendingToken: first.body.pendingToken, phone: '+260970000002' })
      .expect(200);

    const second = await request(BASE).post('/api/auth/google').send({ idToken: token }).expect(200);
    expect(second.body.needsPhone).toBeUndefined();
    expect(second.body.user.email).toBe(email);
    expect(second.body.accessToken).toBeTruthy();
  });

  it('auto-links a Google identity to an existing password account by email', async () => {
    const email = `${tag}_link@peertute.test`;
    await request(BASE)
      .post('/api/auth/signup')
      .send({ email, password: 'SuperSecret123', name: 'Password First', phone: '+260970000003' })
      .expect(201);

    const gToken = fakeGoogleToken({ sub: `${tag}-sub-link`, email, name: 'Password First' });
    const res = await request(BASE).post('/api/auth/google').send({ idToken: gToken }).expect(200);
    expect(res.body.needsPhone).toBeUndefined();
    expect(res.body.user.email).toBe(email);

    const row = await db.query(
      `SELECT count(*)::int AS n FROM user_identity ui JOIN app_user u ON u.id=ui.user_id WHERE u.email=$1`,
      [email],
    );
    expect(row.rows[0].n).toBe(1);
  });

  it('refuses to auto-link when the Google identity email is not verified', async () => {
    const email = `${tag}_unverified@peertute.test`;
    await request(BASE)
      .post('/api/auth/signup')
      .send({ email, password: 'SuperSecret123', name: 'Unverified Target', phone: '+260970000006' })
      .expect(201);

    const gToken = fakeGoogleToken({
      sub: `${tag}-sub-unverified`,
      email,
      name: 'Unverified Target',
      emailVerified: false,
    });
    await request(BASE).post('/api/auth/google').send({ idToken: gToken }).expect(401);

    const row = await db.query(
      `SELECT count(*)::int AS n FROM user_identity ui JOIN app_user u ON u.id=ui.user_id WHERE u.email=$1`,
      [email],
    );
    expect(row.rows[0].n).toBe(0);
  });

  it('refuses to link an unverified Google identity that only matches an account created AFTER the initial call', async () => {
    const email = `${tag}_late_unverified@peertute.test`;
    const gToken = fakeGoogleToken({
      sub: `${tag}-sub-late-unverified`,
      email,
      name: 'Late Unverified',
      emailVerified: false,
    });
    const first = await request(BASE).post('/api/auth/google').send({ idToken: gToken }).expect(200);
    expect(first.body.needsPhone).toBe(true);

    // A DIFFERENT account is created for the same email in the window before /complete.
    await request(BASE)
      .post('/api/auth/signup')
      .send({ email, password: 'SuperSecret123', name: 'Real Owner', phone: '+260970000007' })
      .expect(201);

    await request(BASE)
      .post('/api/auth/google/complete')
      .send({ pendingToken: first.body.pendingToken, phone: '+260970000008' })
      .expect(401);

    const row = await db.query(
      `SELECT count(*)::int AS n FROM user_identity ui JOIN app_user u ON u.id=ui.user_id WHERE u.email=$1`,
      [email],
    );
    expect(row.rows[0].n).toBe(0);
  });

  it('rejects password login on a Google-only account with a generic error', async () => {
    const email = `${tag}_googleonly@peertute.test`;
    const token = fakeGoogleToken({ sub: `${tag}-sub-googleonly`, email, name: 'Google Only' });
    const first = await request(BASE).post('/api/auth/google').send({ idToken: token }).expect(200);
    await request(BASE)
      .post('/api/auth/google/complete')
      .send({ pendingToken: first.body.pendingToken, phone: '+260970000004' })
      .expect(200);

    const attempt = await request(BASE)
      .post('/api/auth/login')
      .send({ email, password: 'WhateverPassword1' })
      .expect(401);
    expect(attempt.body.message).toMatch(/invalid credentials/i);
  });

  it('rejects an expired or tampered pending token', async () => {
    await request(BASE)
      .post('/api/auth/google/complete')
      .send({ pendingToken: 'not-a-real-token', phone: '+260970000005' })
      .expect(401);
  });

  it('refuses a non-sentinel idToken with 503 while GOOGLE_CLIENT_IDS is unset', async () => {
    // The dev server (and this suite) runs with GOOGLE_CLIENT_IDS intentionally blank —
    // real Cloud Console credentials don't exist yet. Any token that isn't the e2e
    // sentinel format must be refused before ever reaching google-auth-library.
    await request(BASE)
      .post('/api/auth/google')
      .send({ idToken: 'garbage-not-a-sentinel-and-not-a-real-jwt' })
      .expect(503);
  });
});
