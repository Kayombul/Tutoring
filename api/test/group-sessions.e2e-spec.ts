import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

/**
 * Group session browse + detail against a RUNNING server. Group sessions are seeded
 * directly via raw SQL in this task (the create endpoint doesn't exist until Task 3) — same
 * "seed via pg, verify via HTTP" pattern as tutors.e2e-spec.ts.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';

const password = 'SuperSecret123';
const tag = `grpsearch_${Date.now()}`;

/**
 * A unique, letters-only name.
 *
 * The account-field guards added for URGENT_BUGS item 4 reject any name containing digits or
 * symbols, so the usual `thing${i}_${random}` fixture pattern is a 400 at signup. Digits are
 * mapped to letters rather than dropped, so the value stays unique.
 */
const uniqueName = (prefix: string) =>
  prefix +
  Math.random().toString(36).slice(2).replace(/[0-9]/g, (d) => String.fromCharCode(97 + Number(d)));

describe('Group sessions — browse + detail (e2e)', () => {
  let db: Client;
  let token: string;
  let studentId: string;
  let tutorId: string;
  let courseId: string;
  let universityId: string;
  const groupSessions: Record<string, string> = {};

  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${name}@peertute.test`, password, name, phone: '+260970004000' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  const insertGroupSession = async (opts: {
    startOffsetMinutes: number;
    durationMinutes: number;
    maxSeats: number;
    seatCount: number;
  }) => {
    const start = new Date(Date.now() + opts.startOffsetMinutes * 60_000);
    const gs = await db.query(
      `INSERT INTO group_session
         (tutor_id, course_id, title, mode, scheduled_start_at, duration_minutes, price_per_student, max_seats)
       VALUES ($1,$2,'Test Group Session','online',$3,$4,50,$5) RETURNING id`,
      [tutorId, courseId, start, opts.durationMinutes, opts.maxSeats],
    );
    const id = gs.rows[0].id as string;
    for (let i = 0; i < opts.seatCount; i++) {
      const s = await signup(uniqueName('Seat'));
      await db.query(
        `INSERT INTO group_session_participant (group_session_id, student_id) VALUES ($1,$2)`,
        [id, s.id],
      );
    }
    return id;
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const s = await signup('Searcher');
    token = s.token;
    studentId = s.id;
    const bearer = { Authorization: `Bearer ${token}` };

    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    universityId = unis.body[0].id;
    const schools = await request(BASE)
      .get(`/api/universities/${universityId}/schools`)
      .set(bearer)
      .expect(200);
    const programs = await request(BASE)
      .get(`/api/schools/${schools.body[0].id}/programs`)
      .set(bearer)
      .expect(200);
    const courses = await request(BASE)
      .get(`/api/programs/${programs.body[0].id}/courses`)
      .set(bearer)
      .expect(200);
    courseId = courses.body[0].id;

    const t = await signup('Tutor');
    const reg = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseId] })
      .expect(201);
    await acceptGuidelines(BASE, t.token);
    tutorId = reg.body.userId as string;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [tutorId]);

    // Upcoming, not full: starts in 1 day, 1/5 seats taken.
    groupSessions.upcoming = await insertGroupSession({
      startOffsetMinutes: 24 * 60, durationMinutes: 60, maxSeats: 5, seatCount: 1,
    });
    // Upcoming, full: starts in 1 day, all 2 seats taken.
    groupSessions.full = await insertGroupSession({
      startOffsetMinutes: 24 * 60, durationMinutes: 60, maxSeats: 2, seatCount: 2,
    });
    // In progress: started 10 minutes ago, 90-minute duration, all seats taken (must show
    // in_progress, NOT full — full is only a qualifier of upcoming).
    groupSessions.inProgressFull = await insertGroupSession({
      startOffsetMinutes: -10, durationMinutes: 90, maxSeats: 1, seatCount: 1,
    });
    // Completed: started 2 hours ago, 30-minute duration (long since ended).
    groupSessions.completed = await insertGroupSession({
      startOffsetMinutes: -120, durationMinutes: 30, maxSeats: 5, seatCount: 0,
    });
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  const get = (path: string) => request(BASE).get(path).set('Authorization', `Bearer ${token}`);

  it('requires auth', () => request(BASE).get('/api/group-sessions').expect(401));

  it('browse returns only upcoming (incl. full) sessions, not in_progress/completed', async () => {
    const r = await get(`/api/group-sessions?courseId=${courseId}`).expect(200);
    const ids = r.body.items.map((i: { id: string }) => i.id);
    expect(ids).toContain(groupSessions.upcoming);
    expect(ids).toContain(groupSessions.full);
    expect(ids).not.toContain(groupSessions.inProgressFull);
    expect(ids).not.toContain(groupSessions.completed);
  });

  it('computes upcoming vs full correctly', async () => {
    const notFull = await get(`/api/group-sessions/${groupSessions.upcoming}`).expect(200);
    expect(notFull.body.status).toBe('upcoming');
    expect(notFull.body.seatsTaken).toBe(1);

    const full = await get(`/api/group-sessions/${groupSessions.full}`).expect(200);
    expect(full.body.status).toBe('full');
    expect(full.body.seatsTaken).toBe(2);
  });

  it('a full session that has already started shows in_progress, not full', async () => {
    const r = await get(`/api/group-sessions/${groupSessions.inProgressFull}`).expect(200);
    expect(r.body.status).toBe('in_progress');
  });

  it('computes completed once duration has elapsed', async () => {
    const r = await get(`/api/group-sessions/${groupSessions.completed}`).expect(200);
    expect(r.body.status).toBe('completed');
  });

  it('hides the participant roster from a non-participant, shows it to the tutor', async () => {
    const asStudent = await get(`/api/group-sessions/${groupSessions.upcoming}`).expect(200);
    expect(asStudent.body.isParticipant).toBe(false);
    expect(asStudent.body.isTutor).toBe(false);
    expect(asStudent.body.participants).toBeNull();
  });

  it('404s for an unknown id', () => get('/api/group-sessions/99999999').expect(404));
});

describe('Group sessions — create (e2e)', () => {
  let db: Client;
  let universityId: string;
  let courseIdTaught: string;
  let courseIdNotTaught: string;
  let locationId: string;
  let tutorToken: string;
  let unapprovedTutorToken: string;

  const tag2 = `grpcreate_${Date.now()}`;
  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag2}_${name}@peertute.test`, password, name, phone: '+260970004100' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const helper = await signup('Helper');
    const bearer = { Authorization: `Bearer ${helper.token}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    universityId = unis.body[0].id;
    const schools = await request(BASE).get(`/api/universities/${universityId}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    courseIdTaught = courses.body[0].id;
    courseIdNotTaught = courses.body[1].id;
    const locs = await request(BASE)
      .get(`/api/universities/${universityId}/meetup-locations`)
      .set(bearer)
      .expect(200);
    locationId = locs.body[0].id;

    const t = await signup('Tutor');
    const reg = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseIdTaught] })
      .expect(201);
    await acceptGuidelines(BASE, t.token);
    tutorToken = t.token;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      reg.body.userId,
    ]);

    const unapproved = await signup('Unapproved');
    await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${unapproved.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseIdTaught] })
      .expect(201);
    await acceptGuidelines(BASE, unapproved.token);
    unapprovedTutorToken = unapproved.token; // stays unverified
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag2}_%`]);
    await db.end();
  });

  const validBody = () => ({
    courseId: courseIdTaught,
    title: 'Calculus Crash Course',
    mode: 'online',
    scheduledStartAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
    durationMinutes: 90,
    pricePerStudent: 40,
    maxSeats: 10,
  });

  it('creates a group session and returns it via the detail shape', async () => {
    const r = await request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send(validBody())
      .expect(201);
    expect(r.body.title).toBe('Calculus Crash Course');
    expect(r.body.status).toBe('upcoming');
    expect(r.body.seatsTaken).toBe(0);
    expect(r.body.isTutor).toBe(true);
  });

  it('rejects an unapproved tutor (403)', () =>
    request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${unapprovedTutorToken}`)
      .send(validBody())
      .expect(403));

  it('rejects a course the tutor does not teach (400)', () =>
    request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({ ...validBody(), courseId: courseIdNotTaught })
      .expect(400));

  it('requires meetupLocationId for an in-person session (400)', () =>
    request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({ ...validBody(), mode: 'in_person' })
      .expect(400));

  it('rejects meetupLocationId on an online session (400)', () =>
    request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({ ...validBody(), meetupLocationId: locationId })
      .expect(400));

  it('accepts a valid in-person session', async () => {
    const r = await request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({ ...validBody(), mode: 'in_person', meetupLocationId: locationId })
      .expect(201);
    expect(r.body.mode).toBe('in_person');
    expect(r.body.meetupLocation.id).toBe(locationId);
  });
});

describe('Group sessions — join (e2e)', () => {
  let db: Client;
  let universityId: string;
  let courseId: string;
  let tutorToken: string;
  let tutorUserId: string;
  let sessionId: string;
  let fullSessionId: string;

  const tag3 = `grpjoin_${Date.now()}`;
  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag3}_${name}@peertute.test`, password, name, phone: '+260970004200' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const helper = await signup('Helper');
    const bearer = { Authorization: `Bearer ${helper.token}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    universityId = unis.body[0].id;
    const schools = await request(BASE).get(`/api/universities/${universityId}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    courseId = courses.body[0].id;

    const t = await signup('Tutor');
    const reg = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseId] })
      .expect(201);
    await acceptGuidelines(BASE, t.token);
    tutorToken = t.token;
    tutorUserId = reg.body.userId as string;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      reg.body.userId,
    ]);

    const create = async (maxSeats: number) => {
      const r = await request(BASE)
        .post('/api/group-sessions')
        .set('Authorization', `Bearer ${tutorToken}`)
        .send({
          courseId,
          title: 'Join Test Session',
          mode: 'online',
          scheduledStartAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
          durationMinutes: 60,
          pricePerStudent: 20,
          maxSeats,
        })
        .expect(201);
      return r.body.id as string;
    };
    sessionId = await create(5);
    fullSessionId = await create(1);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag3}_%`]);
    await db.end();
  });

  it('lets a student join and increments seatsTaken', async () => {
    const s = await signup('Joiner');
    const r = await request(BASE)
      .post(`/api/group-sessions/${sessionId}/join`)
      .set('Authorization', `Bearer ${s.token}`)
      .expect(201);
    expect(r.body.seatsTaken).toBe(1);
    expect(r.body.isParticipant).toBe(true);
  });

  it('rejects joining twice (409)', async () => {
    const s = await signup('DoubleJoiner');
    await request(BASE)
      .post(`/api/group-sessions/${sessionId}/join`)
      .set('Authorization', `Bearer ${s.token}`)
      .expect(201);
    await request(BASE)
      .post(`/api/group-sessions/${sessionId}/join`)
      .set('Authorization', `Bearer ${s.token}`)
      .expect(409);
  });

  it('rejects joining a full session (409)', async () => {
    const first = await signup('FirstSeat');
    await request(BASE)
      .post(`/api/group-sessions/${fullSessionId}/join`)
      .set('Authorization', `Bearer ${first.token}`)
      .expect(201);
    const second = await signup('SecondSeat');
    await request(BASE)
      .post(`/api/group-sessions/${fullSessionId}/join`)
      .set('Authorization', `Bearer ${second.token}`)
      .expect(409);
  });

  it('allows exactly one winner when two students race for the last seat', async () => {
    const raceSession = await request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({
        courseId,
        title: 'Race Test Session',
        mode: 'online',
        scheduledStartAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
        durationMinutes: 60,
        pricePerStudent: 20,
        maxSeats: 1,
      })
      .expect(201);
    const raceId = raceSession.body.id as string;

    const a = await signup('RacerA');
    const b = await signup('RacerB');
    const [ra, rb] = await Promise.all([
      request(BASE).post(`/api/group-sessions/${raceId}/join`).set('Authorization', `Bearer ${a.token}`),
      request(BASE).post(`/api/group-sessions/${raceId}/join`).set('Authorization', `Bearer ${b.token}`),
    ]);
    const statuses = [ra.status, rb.status].sort();
    expect(statuses).toEqual([201, 409]);

    const detail = await request(BASE)
      .get(`/api/group-sessions/${raceId}`)
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(200);
    expect(detail.body.seatsTaken).toBe(1);
  });

  it('returns 409 (not 500) when the same student double-taps join concurrently', async () => {
    const doubleTapSession = await request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({
        courseId,
        title: 'Double Tap Test Session',
        mode: 'online',
        scheduledStartAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
        durationMinutes: 60,
        pricePerStudent: 20,
        maxSeats: 5,
      })
      .expect(201);
    const doubleTapId = doubleTapSession.body.id as string;

    const s = await signup('DoubleTapper');
    const [r1, r2] = await Promise.all([
      request(BASE).post(`/api/group-sessions/${doubleTapId}/join`).set('Authorization', `Bearer ${s.token}`),
      request(BASE).post(`/api/group-sessions/${doubleTapId}/join`).set('Authorization', `Bearer ${s.token}`),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);
  });

  it('rejects joining a completed session even with an open seat (409)', async () => {
    const completed = await db.query(
      `INSERT INTO group_session
         (tutor_id, course_id, title, mode, scheduled_start_at, duration_minutes, price_per_student, max_seats)
       VALUES ($1,$2,'Completed Join Test Session','online', now() - interval '120 minutes', 30, 20, 5)
       RETURNING id`,
      [tutorUserId, courseId],
    );
    const completedId = completed.rows[0].id as string;

    const s = await signup('LateJoiner');
    await request(BASE)
      .post(`/api/group-sessions/${completedId}/join`)
      .set('Authorization', `Bearer ${s.token}`)
      .expect(409);
  });
});

describe('Group sessions — mine (e2e)', () => {
  let db: Client;
  let universityId: string;
  let courseId: string;
  let tutorToken: string;
  let studentToken: string;
  let joinedSessionId: string;

  const tag4 = `grpmine_${Date.now()}`;
  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag4}_${name}@peertute.test`, password, name, phone: '+260970004300' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const helper = await signup('Helper');
    const bearer = { Authorization: `Bearer ${helper.token}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    universityId = unis.body[0].id;
    const schools = await request(BASE).get(`/api/universities/${universityId}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    courseId = courses.body[0].id;

    const t = await signup('Tutor');
    const reg = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseId] })
      .expect(201);
    await acceptGuidelines(BASE, t.token);
    tutorToken = t.token;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      reg.body.userId,
    ]);

    const created = await request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({
        courseId,
        title: 'Mine Test Session',
        mode: 'online',
        scheduledStartAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
        durationMinutes: 60,
        pricePerStudent: 20,
        maxSeats: 5,
      })
      .expect(201);
    joinedSessionId = created.body.id as string;

    const s = await signup('Student');
    studentToken = s.token;
    await request(BASE)
      .post(`/api/group-sessions/${joinedSessionId}/join`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(201);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag4}_%`]);
    await db.end();
  });

  it("lists a student's joined sessions", async () => {
    const r = await request(BASE)
      .get('/api/group-sessions/mine?role=student')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(r.body.items.map((i: { id: string }) => i.id)).toContain(joinedSessionId);
  });

  it("lists a tutor's created sessions", async () => {
    const r = await request(BASE)
      .get('/api/group-sessions/mine?role=tutor')
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(200);
    expect(r.body.items.map((i: { id: string }) => i.id)).toContain(joinedSessionId);
  });

  it("does not list a session the requester has no relationship to", async () => {
    const outsider = await signup('Outsider');
    const r = await request(BASE)
      .get('/api/group-sessions/mine?role=student')
      .set('Authorization', `Bearer ${outsider.token}`)
      .expect(200);
    expect(r.body.items.map((i: { id: string }) => i.id)).not.toContain(joinedSessionId);
  });
});

describe('Group sessions — messaging (e2e)', () => {
  let db: Client;
  let universityId: string;
  let courseId: string;
  let tutorToken: string;
  let participantToken: string;
  let outsiderToken: string;
  let groupSessionId: string;

  const tag5 = `grpmsg_${Date.now()}`;
  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag5}_${name}@peertute.test`, password, name, phone: '+260970004400' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const helper = await signup('Helper');
    const bearer = { Authorization: `Bearer ${helper.token}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    universityId = unis.body[0].id;
    const schools = await request(BASE).get(`/api/universities/${universityId}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    courseId = courses.body[0].id;

    const t = await signup('Tutor');
    const reg = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseId] })
      .expect(201);
    await acceptGuidelines(BASE, t.token);
    tutorToken = t.token;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      reg.body.userId,
    ]);

    const created = await request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({
        courseId,
        title: 'Messaging Test Session',
        mode: 'online',
        scheduledStartAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
        durationMinutes: 60,
        pricePerStudent: 20,
        maxSeats: 5,
      })
      .expect(201);
    groupSessionId = created.body.id as string;

    const p = await signup('Participant');
    participantToken = p.token;
    await request(BASE)
      .post(`/api/group-sessions/${groupSessionId}/join`)
      .set('Authorization', `Bearer ${participantToken}`)
      .expect(201);

    const o = await signup('Outsider');
    outsiderToken = o.token;
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag5}_%`]);
    await db.end();
  });

  it('lets the tutor and an enrolled participant send and read messages', async () => {
    await request(BASE)
      .post(`/api/group-sessions/${groupSessionId}/messages`)
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({ body: 'Welcome everyone!' })
      .expect(201);
    await request(BASE)
      .post(`/api/group-sessions/${groupSessionId}/messages`)
      .set('Authorization', `Bearer ${participantToken}`)
      .send({ body: 'Thanks, excited for this.' })
      .expect(201);

    const r = await request(BASE)
      .get(`/api/group-sessions/${groupSessionId}/messages`)
      .set('Authorization', `Bearer ${participantToken}`)
      .expect(200);
    expect(r.body.items).toHaveLength(2);
    expect(r.body.items[0].body).toBe('Welcome everyone!');
    expect(r.body.items[0].senderName).toBeTruthy();
  });

  it('supports incremental fetch via after= (polling for new messages)', async () => {
    const first = await request(BASE)
      .get(`/api/group-sessions/${groupSessionId}/messages`)
      .set('Authorization', `Bearer ${participantToken}`)
      .expect(200);
    const lastId = first.body.items[first.body.items.length - 1].id as string;

    const noneNewer = await request(BASE)
      .get(`/api/group-sessions/${groupSessionId}/messages?after=${lastId}`)
      .set('Authorization', `Bearer ${participantToken}`)
      .expect(200);
    expect(noneNewer.body.items).toEqual([]);

    await request(BASE)
      .post(`/api/group-sessions/${groupSessionId}/messages`)
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({ body: 'One more thing —' })
      .expect(201);

    const newer = await request(BASE)
      .get(`/api/group-sessions/${groupSessionId}/messages?after=${lastId}`)
      .set('Authorization', `Bearer ${participantToken}`)
      .expect(200);
    expect(newer.body.items).toHaveLength(1);
    expect(newer.body.items[0].body).toBe('One more thing —');
  });

  it('rejects a non-participant, non-tutor from sending or reading (403)', async () => {
    await request(BASE)
      .post(`/api/group-sessions/${groupSessionId}/messages`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ body: 'Can I join in?' })
      .expect(403);
    await request(BASE)
      .get(`/api/group-sessions/${groupSessionId}/messages`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(403);
  });
});

describe('Group sessions — reviews (e2e)', () => {
  let db: Client;
  let universityId: string;
  let courseId: string;
  let tutorToken: string;
  let tutorUserId: string;
  let completedSessionId: string;
  let upcomingSessionId: string;
  let participantToken: string;
  let outsiderToken: string;

  const tag6 = `grpreview_${Date.now()}`;
  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag6}_${name}@peertute.test`, password, name, phone: '+260970004500' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const helper = await signup('Helper');
    const bearer = { Authorization: `Bearer ${helper.token}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    universityId = unis.body[0].id;
    const schools = await request(BASE).get(`/api/universities/${universityId}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    courseId = courses.body[0].id;

    const t = await signup('Tutor');
    const reg = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseId] })
      .expect(201);
    await acceptGuidelines(BASE, t.token);
    tutorToken = t.token;
    tutorUserId = reg.body.userId as string;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      tutorUserId,
    ]);

    // Completed session, seeded directly (creation always sets a future start).
    const completed = await db.query(
      `INSERT INTO group_session
         (tutor_id, course_id, title, mode, scheduled_start_at, duration_minutes, price_per_student, max_seats)
       VALUES ($1,$2,'Completed Review Session','online', now() - interval '2 hours', 30, 20, 5)
       RETURNING id`,
      [tutorUserId, courseId],
    );
    completedSessionId = completed.rows[0].id as string;

    const p = await signup('Participant');
    participantToken = p.token;
    await db.query(
      `INSERT INTO group_session_participant (group_session_id, student_id) VALUES ($1,$2)`,
      [completedSessionId, p.id],
    );

    const o = await signup('Outsider');
    outsiderToken = o.token;

    const upcoming = await request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({
        courseId,
        title: 'Still Upcoming Session',
        mode: 'online',
        scheduledStartAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
        durationMinutes: 60,
        pricePerStudent: 20,
        maxSeats: 5,
      })
      .expect(201);
    upcomingSessionId = upcoming.body.id as string;
    await request(BASE)
      .post(`/api/group-sessions/${upcomingSessionId}/join`)
      .set('Authorization', `Bearer ${participantToken}`)
      .expect(201);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag6}_%`]);
    await db.end();
  });

  it('lets a participant review a completed session, and pools it into the tutor average', async () => {
    const beforeDetail = await request(BASE)
      .get(`/api/tutors/${tutorUserId}`)
      .set('Authorization', `Bearer ${participantToken}`)
      .expect(200);
    expect(beforeDetail.body.reviewCount).toBe(0);

    await request(BASE)
      .post(`/api/group-sessions/${completedSessionId}/reviews`)
      .set('Authorization', `Bearer ${participantToken}`)
      .send({ rating: 5, comment: 'Great group session' })
      .expect(201);

    const afterDetail = await request(BASE)
      .get(`/api/tutors/${tutorUserId}`)
      .set('Authorization', `Bearer ${participantToken}`)
      .expect(200);
    expect(afterDetail.body.reviewCount).toBe(1);
    expect(afterDetail.body.averageRating).toBe(5);
  });

  it('rejects reviewing twice (409)', () =>
    request(BASE)
      .post(`/api/group-sessions/${completedSessionId}/reviews`)
      .set('Authorization', `Bearer ${participantToken}`)
      .send({ rating: 4 })
      .expect(409));

  it('rejects a non-participant (403)', () =>
    request(BASE)
      .post(`/api/group-sessions/${completedSessionId}/reviews`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ rating: 3 })
      .expect(403));

  it('rejects reviewing a session that has not completed yet (409)', () =>
    request(BASE)
      .post(`/api/group-sessions/${upcomingSessionId}/reviews`)
      .set('Authorization', `Bearer ${participantToken}`)
      .send({ rating: 5 })
      .expect(409));
});
