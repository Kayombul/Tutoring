import request from 'supertest';

const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const password = 'SuperSecret123';
const tag = `notif_${Date.now()}`;

describe('Notifications — core (e2e)', () => {
  let token: string;

  beforeAll(async () => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}@peertute.test`, password, name: 'Notif Tester', phone: '+260970005000' })
      .expect(201);
    token = r.body.accessToken as string;
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });

  it('requires auth', () => request(BASE).get('/api/me/notifications').expect(401));

  it('starts empty with zero unread', async () => {
    const list = await request(BASE).get('/api/me/notifications').set(auth()).expect(200);
    expect(list.body.items).toEqual([]);
    expect(list.body.unreadCount).toBe(0);

    const unread = await request(BASE).get('/api/me/notifications/unread-count').set(auth()).expect(200);
    expect(unread.body.count).toBe(0);
  });

  it('registers, upserts, and unregisters a device token', async () => {
    await request(BASE)
      .post('/api/me/device-tokens')
      .set(auth())
      .send({ token: `${tag}_device1`, platform: 'android' })
      .expect(201);
    // Re-registering the same token (token refresh returning an unchanged value) upserts,
    // never errors or duplicates.
    await request(BASE)
      .post('/api/me/device-tokens')
      .set(auth())
      .send({ token: `${tag}_device1`, platform: 'android' })
      .expect(201);
    await request(BASE)
      .delete(`/api/me/device-tokens/${tag}_device1`)
      .set(auth())
      .expect(200);
  });

  it('rejects an invalid platform', () =>
    request(BASE)
      .post('/api/me/device-tokens')
      .set(auth())
      .send({ token: `${tag}_device2`, platform: 'toaster' })
      .expect(400));
});
