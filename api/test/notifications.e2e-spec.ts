import request from 'supertest';
import { Client } from 'pg';

const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';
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

describe('Notifications — booking lifecycle (e2e)', () => {
  const btag = `notifbk_${Date.now()}`;
  let db: Client;
  let studentToken: string;
  let tutorToken: string;
  let tutorId: string;
  let courseId: string;

  const post = (path: string, tok: string, body?: object) =>
    request(BASE).post(path).set('Authorization', `Bearer ${tok}`).send(body ?? {});
  const get = (path: string, tok: string) =>
    request(BASE).get(path).set('Authorization', `Bearer ${tok}`);

  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${btag}_${name}@peertute.test`, password, name, phone: '+260970005100' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  const newBooking = async (studentTok: string) =>
    (await post('/api/bookings', studentTok, { tutorId, courseId }).expect(201)).body.id as string;

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const student = await signup('Student');
    studentToken = student.token;
    const tutor = await signup('Tutor');
    tutorToken = tutor.token;
    tutorId = tutor.id;

    const unis = await get('/api/universities', studentToken).expect(200);
    const schools = await get(`/api/universities/${unis.body[0].id}/schools`, studentToken).expect(200);
    const programs = await get(`/api/schools/${schools.body[0].id}/programs`, studentToken).expect(200);
    const courses = await get(`/api/programs/${programs.body[0].id}/courses`, studentToken).expect(200);
    courseId = courses.body[0].id;

    await post('/api/me/tutor-registration', tutorToken, {
      universityId: unis.body[0].id,
      defaultRate: 100,
      courseIds: [courseId],
    }).expect(201);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [tutorId]);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${btag}_%`]);
    await db.end();
  });

  it('notifies the tutor when a booking is requested', async () => {
    const bookingId = await newBooking(studentToken);
    const notifs = await get('/api/me/notifications', tutorToken).expect(200);
    expect(
      notifs.body.items.some(
        (n: { type: string; data: { bookingId?: string } | null }) =>
          n.type === 'booking_requested' && n.data?.bookingId === bookingId,
      ),
    ).toBe(true);
  });

  it('notifies the student when the tutor accepts', async () => {
    const bookingId = await newBooking(studentToken);
    await post(`/api/bookings/${bookingId}/accept`, tutorToken).expect(200);
    const notifs = await get('/api/me/notifications', studentToken).expect(200);
    expect(
      notifs.body.items.some(
        (n: { type: string; data: { bookingId?: string } | null }) =>
          n.type === 'booking_accepted' && n.data?.bookingId === bookingId,
      ),
    ).toBe(true);
  });

  it('notifies the student when the tutor declines', async () => {
    const bookingId = await newBooking(studentToken);
    await post(`/api/bookings/${bookingId}/decline`, tutorToken).expect(200);
    const notifs = await get('/api/me/notifications', studentToken).expect(200);
    expect(
      notifs.body.items.some(
        (n: { type: string; data: { bookingId?: string } | null }) =>
          n.type === 'booking_declined' && n.data?.bookingId === bookingId,
      ),
    ).toBe(true);
  });

  it('notifies the other party when a booking is cancelled', async () => {
    const bookingId = await newBooking(studentToken);
    await post(`/api/bookings/${bookingId}/accept`, tutorToken).expect(200);
    await post(`/api/bookings/${bookingId}/cancel`, studentToken).expect(200);
    const notifs = await get('/api/me/notifications', tutorToken).expect(200);
    expect(
      notifs.body.items.some(
        (n: { type: string; data: { bookingId?: string } | null }) =>
          n.type === 'booking_cancelled' && n.data?.bookingId === bookingId,
      ),
    ).toBe(true);
  });

  it('notifies the student when a request times out via the sweep', async () => {
    const bookingId = await newBooking(studentToken);
    await db.query(`UPDATE booking_session SET request_expires_at = now() - interval '1 hour' WHERE id=$1`, [
      bookingId,
    ]);
    await post('/api/maintenance/session-sweep', studentToken).expect(200);
    const notifs = await get('/api/me/notifications', studentToken).expect(200);
    expect(
      notifs.body.items.some(
        (n: { type: string; data: { bookingId?: string } | null }) =>
          n.type === 'booking_timeout' && n.data?.bookingId === bookingId,
      ),
    ).toBe(true);
  });
});

describe('Notifications — messages + group sessions (e2e)', () => {
  const mtag = `notifmsg_${Date.now()}`;
  let db: Client;
  let studentToken: string;
  let tutorToken: string;
  let tutorId: string;
  let courseId: string;
  let universityId: string;

  const post = (path: string, tok: string, body?: object) =>
    request(BASE).post(path).set('Authorization', `Bearer ${tok}`).send(body ?? {});
  const get = (path: string, tok: string) =>
    request(BASE).get(path).set('Authorization', `Bearer ${tok}`);

  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${mtag}_${name}@peertute.test`, password, name, phone: '+260970005200' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const student = await signup('Student');
    studentToken = student.token;
    const tutor = await signup('Tutor');
    tutorToken = tutor.token;
    tutorId = tutor.id;

    const unis = await get('/api/universities', studentToken).expect(200);
    universityId = unis.body[0].id;
    const schools = await get(`/api/universities/${universityId}/schools`, studentToken).expect(200);
    const programs = await get(`/api/schools/${schools.body[0].id}/programs`, studentToken).expect(200);
    const courses = await get(`/api/programs/${programs.body[0].id}/courses`, studentToken).expect(200);
    courseId = courses.body[0].id;

    await post('/api/me/tutor-registration', tutorToken, {
      universityId,
      defaultRate: 100,
      courseIds: [courseId],
    }).expect(201);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [tutorId]);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${mtag}_%`]);
    await db.end();
  });

  it('notifies the other 1:1 participant on a new message', async () => {
    const bookingId = (await post('/api/bookings', studentToken, { tutorId, courseId }).expect(201)).body
      .id as string;
    await post(`/api/bookings/${bookingId}/accept`, tutorToken).expect(200);
    await post(`/api/bookings/${bookingId}/messages`, studentToken, { body: 'Hi there' }).expect(201);

    const notifs = await get('/api/me/notifications', tutorToken).expect(200);
    expect(
      notifs.body.items.some(
        (n: { type: string; data: { sessionId?: string } | null }) =>
          n.type === 'message_received' && n.data?.sessionId === bookingId,
      ),
    ).toBe(true);
  });

  it('notifies the tutor when a student joins their group session, and every other participant (not the sender) on a group message', async () => {
    const created = await post('/api/group-sessions', tutorToken, {
      courseId,
      title: 'Notif Group Session',
      mode: 'online',
      scheduledStartAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
      durationMinutes: 60,
      pricePerStudent: 20,
      maxSeats: 5,
    }).expect(201);
    const groupSessionId = created.body.id as string;

    const studentB = await signup('StudentB');

    await post(`/api/group-sessions/${groupSessionId}/join`, studentToken).expect(201);
    let tutorNotifs = await get('/api/me/notifications', tutorToken).expect(200);
    expect(
      tutorNotifs.body.items.some(
        (n: { type: string; data: { groupSessionId?: string } | null }) =>
          n.type === 'group_session_joined' && n.data?.groupSessionId === groupSessionId,
      ),
    ).toBe(true);

    await post(`/api/group-sessions/${groupSessionId}/join`, studentB.token).expect(201);

    await post(`/api/group-sessions/${groupSessionId}/messages`, studentToken, {
      body: 'Hello group',
    }).expect(201);

    tutorNotifs = await get('/api/me/notifications', tutorToken).expect(200);
    expect(
      tutorNotifs.body.items.some(
        (n: { type: string; data: { groupSessionId?: string } | null }) =>
          n.type === 'group_message_received' && n.data?.groupSessionId === groupSessionId,
      ),
    ).toBe(true);

    const studentBNotifs = await get('/api/me/notifications', studentB.token).expect(200);
    expect(
      studentBNotifs.body.items.some(
        (n: { type: string }) => n.type === 'group_message_received',
      ),
    ).toBe(true);

    const senderNotifs = await get('/api/me/notifications', studentToken).expect(200);
    expect(
      senderNotifs.body.items.some((n: { type: string }) => n.type === 'group_message_received'),
    ).toBe(false);
  });

  it('sends a group-session reminder to every participant ~1h before the scheduled start', async () => {
    const created = await post('/api/group-sessions', tutorToken, {
      courseId,
      title: 'Reminder Test Session',
      mode: 'online',
      scheduledStartAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      durationMinutes: 60,
      pricePerStudent: 20,
      maxSeats: 5,
    }).expect(201);
    const groupSessionId = created.body.id as string;
    const studentC = await signup('StudentC');
    await post(`/api/group-sessions/${groupSessionId}/join`, studentC.token).expect(201);

    await post('/api/maintenance/group-session-reminder-sweep', studentC.token).expect(200);

    const notifs = await get('/api/me/notifications', studentC.token).expect(200);
    expect(
      notifs.body.items.some(
        (n: { type: string; data: { groupSessionId?: string } | null }) =>
          n.type === 'group_session_reminder' && n.data?.groupSessionId === groupSessionId,
      ),
    ).toBe(true);

    // Re-running the sweep must not double-send (reminder_sent_at guard).
    await post('/api/maintenance/group-session-reminder-sweep', studentC.token).expect(200);
    const after = await get('/api/me/notifications', studentC.token).expect(200);
    const count = after.body.items.filter(
      (n: { type: string; data: { groupSessionId?: string } | null }) =>
        n.type === 'group_session_reminder' && n.data?.groupSessionId === groupSessionId,
    ).length;
    expect(count).toBe(1);
  });
});
