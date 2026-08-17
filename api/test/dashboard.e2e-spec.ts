import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL = process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';
const password = 'SuperSecret123';
const tag = `dash_${Date.now()}`;

describe('Student dashboard (e2e)', () => {
  let studentTok: string;

  beforeAll(async () => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_student@peertute.test`, password, name: 'Student', phone: '+260970008000' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    studentTok = r.body.accessToken;
  });

  it('requires auth', () => request(BASE).get('/api/me/dashboard').expect(401));

  it('returns all four sections, even with no university set on the profile', async () => {
    const r = await request(BASE).get('/api/me/dashboard').set('Authorization', `Bearer ${studentTok}`).expect(200);
    expect(r.body).toHaveProperty('recommendedTutors');
    expect(r.body).toHaveProperty('upcomingGroupSessions');
    expect(r.body).toHaveProperty('trendingCourses');
    expect(r.body).toHaveProperty('testimonials');
    expect(Array.isArray(r.body.trendingCourses)).toBe(true);
    expect(Array.isArray(r.body.testimonials)).toBe(true);
    // No university set yet on a brand-new signup -> university-scoped cards are empty,
    // platform-wide cards (trending courses / testimonials) still attempt to populate.
    expect(r.body.university).toBeNull();
    expect(r.body.recommendedTutors).toEqual([]);
    expect(r.body.upcomingGroupSessions).toEqual([]);
  });
});

describe('Student dashboard — recommended tutors follow course search history (e2e)', () => {
  const rtag = `dashrec_${Date.now()}`;
  let db: Client;
  let studentTok: string;
  let universityId: string;
  let courseA: string;
  let courseB: string;
  let tutorAId: string;
  let tutorBId: string;

  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${rtag}_${name}@peertute.test`, password, name, phone: '+260970008100' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const student = await signup('Student');
    studentTok = student.token;
    const bearer = { Authorization: `Bearer ${studentTok}` };

    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    universityId = unis.body[0].id;
    const schools = await request(BASE).get(`/api/universities/${universityId}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    courseA = courses.body[0].id;
    courseB = courses.body[1]?.id ?? courses.body[0].id;

    await request(BASE)
      .put('/api/me/student-profile')
      .set(bearer)
      .send({ programId: programs.body[0].id })
      .expect(200);

    const tA = await signup('TutorA');
    tutorAId = tA.id;
    await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${tA.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseA] })
      .expect(201);
    await acceptGuidelines(BASE, tA.token);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [tutorAId]);

    const tB = await signup('TutorB');
    tutorBId = tB.id;
    await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${tB.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseB] })
      .expect(201);
    await acceptGuidelines(BASE, tB.token);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [tutorBId]);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${rtag}_%`]);
    await db.end();
  });

  const dashboard = () =>
    request(BASE).get('/api/me/dashboard').set('Authorization', `Bearer ${studentTok}`).expect(200);

  it('cold start (no search history): still recommends tutors, each anchored to their own taught course', async () => {
    if (courseA === courseB) return; // academic seed data didn't have 2 distinct courses; skip
    const r = await dashboard();
    const byId: Record<string, { course: { id: string } | null }> = {};
    for (const t of r.body.recommendedTutors) byId[t.id] = t;
    expect(byId[tutorAId]?.course?.id).toBe(courseA);
    expect(byId[tutorBId]?.course?.id).toBe(courseB);
  });

  it('after searching a course, recommended tutors are anchored to that course, not a blanket list', async () => {
    if (courseA === courseB) return;
    await request(BASE)
      .get(`/api/tutors?courseId=${courseB}`)
      .set('Authorization', `Bearer ${studentTok}`)
      .expect(200);

    const r = await dashboard();
    const ids = r.body.recommendedTutors.map((t: { id: string }) => t.id);
    expect(ids).toContain(tutorBId);
    expect(ids).not.toContain(tutorAId); // tutorA doesn't teach courseB, and courseA was never searched
    const tutorBEntry = r.body.recommendedTutors.find((t: { id: string }) => t.id === tutorBId);
    expect(tutorBEntry.course.id).toBe(courseB);
  });

  it('searching a second course puts it first (most-recently-searched wins)', async () => {
    if (courseA === courseB) return;
    await request(BASE)
      .get(`/api/tutors?courseId=${courseA}`)
      .set('Authorization', `Bearer ${studentTok}`)
      .expect(200);

    const r = await dashboard();
    const ids = r.body.recommendedTutors.map((t: { id: string }) => t.id);
    expect(ids).toContain(tutorBId); // courseB search from the previous test still in history

    // Relative order, not absolute position: courseA and courseB come from the shared seeded
    // catalog, so genuinely approved tutors in the database are recommended alongside these
    // fixtures and can occupy index 0. What this test is actually about is that the
    // most-recently-searched course outranks the earlier one.
    expect(ids.indexOf(tutorAId)).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf(tutorAId)).toBeLessThan(ids.indexOf(tutorBId));
  });
});
