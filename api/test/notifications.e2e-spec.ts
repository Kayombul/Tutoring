import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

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
    await acceptGuidelines(BASE, r.body.accessToken);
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
    await acceptGuidelines(BASE, r.body.accessToken);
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
    await acceptGuidelines(BASE, r.body.accessToken);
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

describe('Notifications — requests, reviews, subscriptions, verification (e2e)', () => {
  const rtag = `notifreq_${Date.now()}`;
  let db: Client;

  const post = (path: string, tok: string, body?: object) =>
    request(BASE).post(path).set('Authorization', `Bearer ${tok}`).send(body ?? {});
  const patch = (path: string, tok: string, body?: object) =>
    request(BASE).patch(path).set('Authorization', `Bearer ${tok}`).send(body ?? {});
  const get = (path: string, tok: string) =>
    request(BASE).get(path).set('Authorization', `Bearer ${tok}`);

  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${rtag}_${name}@peertute.test`, password, name, phone: '+260970005300' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    // Pinned to UTC to match PrismaService's own connection (see prisma.service.ts) — the
    // grace/lapse test below backdates a DATE column (subscription.grace_until) via raw
    // now()-relative SQL, and a session-timezone mismatch between this client and the app's
    // UTC-pinned one can put the two on different sides of a calendar-day boundary right
    // around real-world UTC midnight, even though both are "correct" in their own timezone.
    db = new Client({ connectionString: DB_URL, options: '-c timezone=UTC' });
    await db.connect();
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${rtag}_%`]);
    await db.end();
  });

  it('notifies only the requesting student on a new tutor interest, and never leaks it to a different tutor', async () => {
    const student = await signup('Student');
    const bearer = { Authorization: `Bearer ${student.token}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    const universityId = unis.body[0].id;
    const schools = await request(BASE).get(`/api/universities/${universityId}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    const courseId = courses.body[0].id;
    await request(BASE)
      .put('/api/me/student-profile')
      .set(bearer)
      .send({ programId: programs.body[0].id })
      .expect(200);

    const tutorA = await signup('TutorA');
    const regA = await post('/api/me/tutor-registration', tutorA.token, {
      universityId,
      defaultRate: 100,
      courseIds: [courseId],
    }).expect(201);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [regA.body.userId]);

    const tutorB = await signup('TutorB');
    const regB = await post('/api/me/tutor-registration', tutorB.token, {
      universityId,
      defaultRate: 100,
      courseIds: [courseId],
    }).expect(201);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [regB.body.userId]);

    const created = await post('/api/tutoring-requests', student.token, {
      courseId,
      description: 'Notif interest test',
      budgetZmw: 70,
    }).expect(201);
    const requestId = created.body.id as string;

    await post(`/api/tutoring-requests/${requestId}/interest`, tutorA.token).expect(201);
    await post(`/api/tutoring-requests/${requestId}/interest`, tutorB.token).expect(201);

    const studentNotifs = await get('/api/me/notifications', student.token).expect(200);
    const interestNotifs = studentNotifs.body.items.filter(
      (n: { type: string }) => n.type === 'request_interest',
    );
    expect(interestNotifs.length).toBe(2);
    expect(interestNotifs.some((n: { body: string }) => n.body.includes('TutorA'))).toBe(true);
    expect(interestNotifs.some((n: { body: string }) => n.body.includes('TutorB'))).toBe(true);

    // Neither tutor's own notifications ever mention the OTHER tutor's interest.
    const tutorANotifs = await get('/api/me/notifications', tutorA.token).expect(200);
    expect(tutorANotifs.body.items.some((n: { type: string }) => n.type === 'request_interest')).toBe(false);
    const tutorBNotifs = await get('/api/me/notifications', tutorB.token).expect(200);
    expect(tutorBNotifs.body.items.some((n: { type: string }) => n.type === 'request_interest')).toBe(false);
  });

  it('notifies the other party on a request-thread message', async () => {
    const student = await signup('MsgStudent');
    const bearer = { Authorization: `Bearer ${student.token}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    const universityId = unis.body[0].id;
    const schools = await request(BASE).get(`/api/universities/${universityId}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    const courseId = courses.body[0].id;
    await request(BASE)
      .put('/api/me/student-profile')
      .set(bearer)
      .send({ programId: programs.body[0].id })
      .expect(200);

    const tutor = await signup('MsgTutor');
    const reg = await post('/api/me/tutor-registration', tutor.token, {
      universityId,
      defaultRate: 100,
      courseIds: [courseId],
    }).expect(201);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [reg.body.userId]);

    const created = await post('/api/tutoring-requests', student.token, {
      courseId,
      description: 'Notif message test',
      budgetZmw: 70,
    }).expect(201);
    const interest = await post(`/api/tutoring-requests/${created.body.id}/interest`, tutor.token).expect(201);
    const interestId = interest.body.interestId as string;

    await post(`/api/tutoring-requests/interests/${interestId}/messages`, tutor.token, {
      body: 'Happy to help',
    }).expect(201);

    const studentNotifs = await get('/api/me/notifications', student.token).expect(200);
    expect(
      studentNotifs.body.items.some(
        (n: { type: string; data: { interestId?: string } | null }) =>
          n.type === 'request_message_received' && n.data?.interestId === interestId,
      ),
    ).toBe(true);
  });

  it('notifies the reviewed party on a new review', async () => {
    const student = await signup('RevStudent');
    const tutor = await signup('RevTutor');
    const bearer = { Authorization: `Bearer ${student.token}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    const schools = await request(BASE).get(`/api/universities/${unis.body[0].id}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    const courseId = courses.body[0].id;
    await post('/api/me/tutor-registration', tutor.token, {
      universityId: unis.body[0].id,
      defaultRate: 100,
      courseIds: [courseId],
    }).expect(201);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [tutor.id]);

    const bookingId = (await post('/api/bookings', student.token, { tutorId: tutor.id, courseId }).expect(201)).body
      .id as string;
    await post(`/api/bookings/${bookingId}/accept`, tutor.token).expect(200);
    await post(`/api/bookings/${bookingId}/timer/start`, student.token).expect(200);
    await post(`/api/bookings/${bookingId}/timer/start`, tutor.token).expect(200);
    await post(`/api/bookings/${bookingId}/timer/stop`, student.token).expect(200);
    await post(`/api/bookings/${bookingId}/timer/stop`, tutor.token).expect(200);
    await post(`/api/bookings/${bookingId}/payment-ack`, student.token).expect(200);
    await post(`/api/bookings/${bookingId}/payment-ack`, tutor.token).expect(200);

    await post(`/api/bookings/${bookingId}/reviews`, student.token, { rating: 5, comment: 'Great tutor' }).expect(
      201,
    );

    const tutorNotifs = await get('/api/me/notifications', tutor.token).expect(200);
    expect(
      tutorNotifs.body.items.some(
        (n: { type: string; data: { sessionId?: string } | null }) =>
          n.type === 'review_received' && n.data?.sessionId === bookingId,
      ),
    ).toBe(true);
  });

  it('notifies the tutor when their subscription enters grace or lapses', async () => {
    const tutor = await signup('SubTutor');
    const bearer = { Authorization: `Bearer ${tutor.token}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    const schools = await request(BASE).get(`/api/universities/${unis.body[0].id}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    await post('/api/me/tutor-registration', tutor.token, {
      universityId: unis.body[0].id,
      defaultRate: 100,
      courseIds: [courses.body[0].id],
    }).expect(201);
    // Subscription rows are lazily created on first GET (getOrCreate) — force it into
    // existence before backdating the trial, or processRenewals() finds no row to sweep.
    await get('/api/me/subscription', tutor.token).expect(200);
    // Backdate the trial so processRenewals() treats it as due.
    await db.query(`UPDATE tutor_profile SET trial_start_date = now() - interval '31 days', trial_end_date = now() - interval '1 day' WHERE user_id=$1`, [
      tutor.id,
    ]);

    await post('/api/maintenance/subscription-sweep', tutor.token).expect(200);
    let notifs = await get('/api/me/notifications', tutor.token).expect(200);
    expect(notifs.body.items.some((n: { type: string }) => n.type === 'subscription_grace')).toBe(true);

    // Push the grace window into the past so the next sweep lapses it.
    await db.query(`UPDATE subscription SET grace_until = now() - interval '1 day' WHERE tutor_id=$1`, [tutor.id]);
    await post('/api/maintenance/subscription-sweep', tutor.token).expect(200);
    notifs = await get('/api/me/notifications', tutor.token).expect(200);
    expect(notifs.body.items.some((n: { type: string }) => n.type === 'subscription_lapsed')).toBe(true);
  });

  it('notifies the tutor when verification is approved or rejected', async () => {
    const ADMIN_EMAIL = process.env.STAFF_BOOTSTRAP_EMAIL ?? 'admin@peertute.local';
    const ADMIN_PASSWORD = process.env.STAFF_BOOTSTRAP_PASSWORD ?? 'ChangeMe123!';
    const adminTok = (
      await request(BASE).post('/api/admin/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }).expect(200)
    ).body.accessToken as string;

    const tutorApprove = await signup('VerifyApprove');
    const tutorReject = await signup('VerifyReject');
    const bearer = { Authorization: `Bearer ${tutorApprove.token}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    const schools = await request(BASE).get(`/api/universities/${unis.body[0].id}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    const courseId = courses.body[0].id;

    await post('/api/me/tutor-registration', tutorApprove.token, {
      universityId: unis.body[0].id,
      defaultRate: 100,
      courseIds: [courseId],
    }).expect(201);
    await post('/api/me/tutor-registration', tutorReject.token, {
      universityId: unis.body[0].id,
      defaultRate: 100,
      courseIds: [courseId],
    }).expect(201);

    await post(`/api/admin/verifications/${tutorApprove.id}/approve`, adminTok).expect(200);
    await post(`/api/admin/verifications/${tutorReject.id}/reject`, adminTok, { reason: 'Blurry document' }).expect(
      200,
    );

    const approveNotifs = await get('/api/me/notifications', tutorApprove.token).expect(200);
    expect(approveNotifs.body.items.some((n: { type: string }) => n.type === 'verification_approved')).toBe(true);
    const rejectNotifs = await get('/api/me/notifications', tutorReject.token).expect(200);
    expect(rejectNotifs.body.items.some((n: { type: string }) => n.type === 'verification_rejected')).toBe(true);
  });
});
