import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

/**
 * Booking + session state machine against a RUNNING server (the maintenance sweep
 * endpoint is available because the server runs with NODE_ENV=development). Timeout
 * paths are exercised by back-dating rows with pg, then triggering the sweep. See
 * app.e2e-spec.ts for the HTTP-integration rationale.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';

const password = 'SuperSecret123';
const tag = `sess_${Date.now()}`;

describe('Session state machine (e2e)', () => {
  let db: Client;
  let studentTok: string;
  let tutorTok: string;
  let otherTok: string;
  let studentId: string;
  let tutorId: string;
  let courseId: string;
  let courseId2: string;

  const post = (path: string, tok: string, body?: object) =>
    request(BASE).post(path).set('Authorization', `Bearer ${tok}`).send(body ?? {});
  const get = (path: string, tok: string) =>
    request(BASE).get(path).set('Authorization', `Bearer ${tok}`);

  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${name}@peertute.test`, password, name, phone: '+260970007000' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  const newBooking = async (): Promise<string> => {
    const r = await post('/api/bookings', studentTok, { tutorId, courseId }).expect(201);
    return r.body.id as string;
  };
  const toInProgress = async (): Promise<string> => {
    const id = await newBooking();
    await post(`/api/bookings/${id}/accept`, tutorTok).expect(200);
    await post(`/api/bookings/${id}/timer/start`, studentTok).expect(200);
    await post(`/api/bookings/${id}/timer/start`, tutorTok).expect(200);
    return id;
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const student = await signup('Student');
    const tutor = await signup('Tutor');
    const other = await signup('Other');
    studentTok = student.token;
    tutorTok = tutor.token;
    otherTok = other.token;
    studentId = student.id;
    tutorId = tutor.id;

    const unis = await get('/api/universities', studentTok).expect(200);
    const schools = await get(`/api/universities/${unis.body[0].id}/schools`, studentTok).expect(200);
    const programs = await get(`/api/schools/${schools.body[0].id}/programs`, studentTok).expect(200);
    const courses = await get(`/api/programs/${programs.body[0].id}/courses`, studentTok).expect(200);
    courseId = courses.body[0].id;
    courseId2 = courses.body[1].id;

    await post('/api/me/tutor-registration', tutorTok, {
      universityId: unis.body[0].id,
      defaultRate: 100,
      courseIds: [courseId],
    }).expect(201);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [tutorId]);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('runs the full happy path request → closed', async () => {
    const id = await newBooking();
    await get(`/api/bookings/${id}`, studentTok).expect(200).then((r) => expect(r.body.status).toBe('requested'));

    await post(`/api/bookings/${id}/accept`, studentTok).expect(403); // non-tutor
    await post(`/api/bookings/${id}/accept`, tutorTok).expect(200).then((r) => expect(r.body.status).toBe('confirmed'));

    await post(`/api/bookings/${id}/timer/start`, studentTok).expect(200).then((r) => expect(r.body.status).toBe('confirmed'));
    await post(`/api/bookings/${id}/timer/start`, tutorTok).expect(200).then((r) => expect(r.body.status).toBe('in_progress'));

    await post(`/api/bookings/${id}/cancel`, studentTok).expect(409); // can't cancel mid-session

    await post(`/api/bookings/${id}/timer/stop`, studentTok).expect(200).then((r) => expect(r.body.status).toBe('in_progress'));
    await post(`/api/bookings/${id}/timer/stop`, tutorTok).expect(200).then((r) => expect(r.body.status).toBe('completed'));

    await post(`/api/bookings/${id}/payment-ack`, studentTok).expect(200);
    await post(`/api/bookings/${id}/payment-ack`, studentTok).expect(409); // double
    await post(`/api/bookings/${id}/payment-ack`, tutorTok).expect(200).then((r) => expect(r.body.status).toBe('closed'));

    await get(`/api/bookings/${id}`, otherTok).expect(403); // non-participant

    // FR-8.1: closing the session awards session_completed_paid eligible XP to BOTH parties, once.
    const xp = await db.query(
      `SELECT user_id::text AS user_id FROM xp_event
       WHERE session_id=$1 AND type='session_completed_paid' AND bucket='eligible'`,
      [id],
    );
    expect(xp.rows.map((r) => r.user_id).sort()).toEqual([studentId, tutorId].sort());
  });

  it('starts the tutor trial clock at the first confirmed booking (FR-7.1)', async () => {
    const before = await db.query(`SELECT trial_start_date FROM tutor_profile WHERE user_id=$1`, [tutorId]);
    // Already confirmed one in the happy path, so trial is set by now.
    expect(before.rows[0].trial_start_date).not.toBeNull();
  });

  it('rejects booking yourself and a course the tutor does not teach', async () => {
    await post('/api/bookings', tutorTok, { tutorId, courseId }).expect(400);
    await post('/api/bookings', studentTok, { tutorId, courseId: courseId2 }).expect(400);
  });

  it('declines a request', async () => {
    const id = await newBooking();
    await post(`/api/bookings/${id}/decline`, tutorTok).expect(200).then((r) => expect(r.body.status).toBe('declined'));
  });

  it('expires an unanswered request via the sweep (FR-4.2)', async () => {
    const id = await newBooking();
    await db.query(`UPDATE booking_session SET request_expires_at = now() - interval '1 hour' WHERE id=$1`, [id]);
    await post('/api/maintenance/session-sweep', studentTok).expect(200);
    await get(`/api/bookings/${id}`, studentTok).expect(200).then((r) => expect(r.body.status).toBe('expired'));
  });

  it('auto-resolves a disputed timer to the lower duration after the stall window (FR-4.5)', async () => {
    const id = await toInProgress();
    await db.query(
      `UPDATE booking_session
       SET student_timer_start = now()-interval '2 days', student_timer_end = now()-interval '2 days'+interval '30 min',
           tutor_timer_start   = now()-interval '2 days', tutor_timer_end   = now()-interval '2 days'+interval '45 min',
           timer_agreement='disputed'
       WHERE id=$1`,
      [id],
    );
    await post('/api/maintenance/session-sweep', studentTok).expect(200);
    await get(`/api/bookings/${id}`, studentTok).expect(200).then((r) => {
      expect(r.body.status).toBe('stalled');
      expect(r.body.lockedMinutes).toBe(30);
      expect(r.body.staffFlagReason).toBe('timer_stall');
    });
  });

  it('flags a completed session with missing payment acks (FR-4.6)', async () => {
    const id = await toInProgress();
    await post(`/api/bookings/${id}/timer/stop`, studentTok).expect(200);
    await post(`/api/bookings/${id}/timer/stop`, tutorTok).expect(200).then((r) => expect(r.body.status).toBe('completed'));
    await db.query(`UPDATE booking_session SET payment_ack_deadline = now() - interval '1 hour' WHERE id=$1`, [id]);
    await post('/api/maintenance/session-sweep', studentTok).expect(200);
    await get(`/api/bookings/${id}`, studentTok).expect(200).then((r) => {
      expect(r.body.status).toBe('staff_flagged');
      expect(r.body.staffFlagReason).toBe('missing_payment_ack');
    });
  });
});
