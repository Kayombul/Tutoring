import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

/**
 * Academics (reference reads) + profiles (student/tutor) against a RUNNING server.
 * See app.e2e-spec.ts for why these are HTTP integration tests. Requires the seed
 * data (a university with a Computer Science program + courses) to be present.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';

describe('Academics + Profiles (e2e)', () => {
  const email = `e2e_prof_${Date.now()}@peertute.test`;
  let token: string;
  let universityId: string;
  let schoolId: string;
  let programId: string;
  let courseIds: string[];
  let meetupLocationId: string;

  beforeAll(async () => {
    const res = await request(BASE)
      .post('/api/auth/signup')
      .send({ email, password: 'SuperSecret123', name: 'Prof E2E', phone: '+260970000020' })
      .expect(201);
    await acceptGuidelines(BASE, res.body.accessToken);
    token = res.body.accessToken;
  });

  afterAll(async () => {
    const client = new Client({ connectionString: DB_URL });
    await client.connect();
    await client.query('DELETE FROM app_user WHERE email = $1', [email]);
    await client.end();
  });

  const auth = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);

  it('requires auth for reference data', () =>
    request(BASE).get('/api/universities').expect(401));

  it('walks the academic hierarchy', async () => {
    const unis = await auth(request(BASE).get('/api/universities')).expect(200);
    universityId = unis.body[0].id;
    expect(universityId).toBeTruthy();

    const schools = await auth(
      request(BASE).get(`/api/universities/${universityId}/schools`),
    ).expect(200);
    schoolId = schools.body[0].id;

    const programs = await auth(request(BASE).get(`/api/schools/${schoolId}/programs`)).expect(200);
    programId = programs.body[0].id;

    const courses = await auth(request(BASE).get(`/api/programs/${programId}/courses`)).expect(200);
    courseIds = courses.body.map((c: { id: string }) => c.id);
    expect(courseIds.length).toBeGreaterThanOrEqual(2);

    const locs = await auth(
      request(BASE).get(`/api/universities/${universityId}/meetup-locations`),
    ).expect(200);
    meetupLocationId = locs.body[0].id;
    expect(meetupLocationId).toBeTruthy();
  });

  it('creates an empty student profile at signup', () =>
    auth(request(BASE).get('/api/me/student-profile'))
      .expect(200)
      .then((r) => {
        expect(r.body.university).toBeNull();
      }));

  it('derives school + university when only programId is set', () =>
    auth(request(BASE).put('/api/me/student-profile'))
      .send({ programId, bio: 'CS student' })
      .expect(200)
      .then((r) => {
        expect(r.body.program.id).toBe(programId);
        expect(r.body.school.id).toBe(schoolId);
        expect(r.body.university.id).toBe(universityId);
        expect(r.body.bio).toBe('CS student');
      }));

  it('rejects an inconsistent hierarchy (400)', () =>
    auth(request(BASE).put('/api/me/student-profile'))
      .send({ universityId: '99999999', programId })
      .expect(400));

  it('registers as a tutor with specializations', () =>
    auth(request(BASE).post('/api/me/tutor-registration'))
      .send({
        universityId,
        defaultRate: 150.5,
        defaultHours: 2,
        onlineRate: 60,
        preferredMeetupLocationId: meetupLocationId,
        bio: 'CS tutor',
        courseIds: courseIds.slice(0, 2),
      })
      .expect(201)
      .then((r) => {
        expect(r.body.defaultRate).toBe(150.5);
        expect(r.body.onlineRate).toBe(60);
        expect(r.body.preferredMeetupLocation.id).toBe(meetupLocationId);
        expect(r.body.specializations).toHaveLength(2);
        expect(r.body.subscriptionState).toBe('trial');
        expect(r.body.verificationState).toBe('unverified');
      }));

  it('updates onlineRate independently of defaultRate', () =>
    auth(request(BASE).put('/api/me/tutor-profile'))
      .send({ onlineRate: 65 })
      .expect(200)
      .then((r) => {
        expect(r.body.onlineRate).toBe(65);
        expect(r.body.defaultRate).toBe(150.5); // untouched by this update
      }));

  it('updates preferredMeetupLocationId independently of other fields', () =>
    auth(request(BASE).put('/api/me/tutor-profile'))
      .send({ preferredMeetupLocationId: meetupLocationId })
      .expect(200)
      .then((r) => {
        expect(r.body.preferredMeetupLocation.id).toBe(meetupLocationId);
        expect(r.body.onlineRate).toBe(65); // untouched by this update (set by the previous test)
      }));

  it('rejects an unknown preferredMeetupLocationId (400)', () =>
    auth(request(BASE).put('/api/me/tutor-profile'))
      .send({ preferredMeetupLocationId: '99999999' })
      .expect(400));

  it('rejects a preferredMeetupLocationId from a different campus (400)', async () => {
    const db = new Client({ connectionString: DB_URL });
    await db.connect();
    let otherUniId: string | undefined;
    try {
      const otherUni = await db.query(
        `INSERT INTO university (name) VALUES ($1) RETURNING id`,
        [`Other Uni ${Date.now()}`],
      );
      otherUniId = otherUni.rows[0].id;
      const otherLoc = await db.query(
        `INSERT INTO meetup_location (university_id, name) VALUES ($1, $2) RETURNING id`,
        [otherUni.rows[0].id, 'Off-campus spot'],
      );
      await auth(request(BASE).put('/api/me/tutor-profile'))
        .send({ preferredMeetupLocationId: String(otherLoc.rows[0].id) })
        .expect(400);
    } finally {
      // meetup_location.university_id has onDelete: Cascade, so deleting the
      // university row also removes the throwaway meetup_location row.
      if (otherUniId !== undefined) {
        await db.query(`DELETE FROM university WHERE id = $1`, [otherUniId]);
      }
      await db.end();
    }
  });

  it('rejects a duplicate tutor registration (409)', () =>
    auth(request(BASE).post('/api/me/tutor-registration')).send({ universityId }).expect(409));

  it('replaces the specialization set', () =>
    auth(request(BASE).put('/api/me/tutor-profile/specializations'))
      .send({ courseIds: [courseIds[0]] })
      .expect(200)
      .then((r) => {
        expect(r.body.specializations).toHaveLength(1);
      }));

  it('rejects unknown course ids (400)', () =>
    auth(request(BASE).put('/api/me/tutor-profile/specializations'))
      .send({ courseIds: ['99999999'] })
      .expect(400));
});
