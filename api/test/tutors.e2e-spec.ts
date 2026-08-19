import request from 'supertest';
import { Client } from 'pg';
import { acceptGuidelines } from './accept-guidelines';

/**
 * Tutor search + detail against a RUNNING server. Sets up eligible tutors by approving
 * them via direct SQL (verification is the admin flow, built later) and seeds a review
 * and an in-progress session with pg. See app.e2e-spec.ts for the HTTP-integration rationale.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';

const password = 'SuperSecret123';
const tag = `srch_${Date.now()}`;

describe('Tutor search (e2e)', () => {
  let db: Client;
  let token: string;
  let studentId: string;
  let courseId1: string;
  let courseId2: string;
  let universityId: string;
  let locationId: string;
  const tutors: Record<string, string> = {};

  const signup = async (name: string, emailTag: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${emailTag}_${name}@peertute.test`, password, name, phone: '+260970002000' })
      .expect(201);
    await acceptGuidelines(BASE, r.body.accessToken);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  const registerTutor = async (tok: string, rate: number, courseIds: string[]) => {
    const r = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${tok}`)
      .send({ universityId, defaultRate: rate, defaultHours: 2, courseIds })
      .expect(201);
    await acceptGuidelines(BASE, tok);
    return r.body.userId as string;
  };

  const seedCompletedSessions = async (tutorId: string, courseId: string, count: number) => {
    if (count === 0) return;
    await db.query(
      `INSERT INTO booking_session (student_id, tutor_id, course_id, status)
       SELECT $1, $2, $3, 'completed' FROM generate_series(1, $4)`,
      [studentId, tutorId, courseId, count],
    );
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const s = await signup('Searcher', tag);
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
    courseId1 = courses.body[0].id;
    courseId2 = courses.body[1].id;

    const locs = await request(BASE)
      .get(`/api/universities/${universityId}/meetup-locations`)
      .set(bearer)
      .expect(200);
    locationId = locs.body[0].id;

    const t1 = await signup('TutorOne', tag);
    tutors.T1 = await registerTutor(t1.token, 100, [courseId1]);
    const t2 = await signup('TutorTwo', tag);
    tutors.T2 = await registerTutor(t2.token, 200, [courseId1]);
    const t3 = await signup('TutorThree', tag);
    tutors.T3 = await registerTutor(t3.token, 300, [courseId1]);
    const t5 = await signup('TutorFive', tag);
    tutors.T5 = await registerTutor(t5.token, 120, [courseId1]); // stays unverified

    const t6 = await signup('TutorSix', tag);
    const reg6 = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t6.token}`)
      .send({
        universityId,
        defaultRate: 200,
        onlineRate: 20,
        preferredMeetupLocationId: locationId,
        courseIds: [courseId1],
      })
      .expect(201);
    await acceptGuidelines(BASE, t6.token);
    tutors.T6 = reg6.body.userId as string;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      tutors.T6,
    ]);

    const t7 = await signup('TutorSeven', tag);
    const reg7 = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t7.token}`)
      .send({ universityId, onlineRate: 50, courseIds: [courseId2] })
      .expect(201);
    await acceptGuidelines(BASE, t7.token);
    tutors.T7 = reg7.body.userId as string; // online-only: no defaultRate
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      tutors.T7,
    ]);

    const t8 = await signup('TutorEight', tag);
    const reg8 = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t8.token}`)
      .send({ universityId, defaultRate: 90, courseIds: [courseId2] })
      .expect(201);
    await acceptGuidelines(BASE, t8.token);
    tutors.T8 = reg8.body.userId as string; // in-person-only: no onlineRate
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      tutors.T8,
    ]);

    const experienceCounts: Record<string, number> = {
      TE0: 0,
      TE1: 1,
      TE10: 10,
      TE11: 11,
      TE20: 20,
      TE21: 21,
      TE50: 50,
      TE51: 51,
    };
    for (const [key, count] of Object.entries(experienceCounts)) {
      const t = await signup(key, tag);
      const reg = await request(BASE)
        .post('/api/me/tutor-registration')
        .set('Authorization', `Bearer ${t.token}`)
        .send({ universityId, defaultRate: 100, courseIds: [courseId2] })
        .expect(201);
      await acceptGuidelines(BASE, t.token);
      tutors[key] = reg.body.userId as string;
      await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
        tutors[key],
      ]);
      await seedCompletedSessions(tutors[key], courseId2, count);
    }

    // Approve T1-T3 (verification = admin flow, simulated). Seed a 5★ review for T2 and
    // an in-progress session for T3.
    await db.query(
      `UPDATE tutor_profile SET verification_state='approved' WHERE user_id IN ($1,$2,$3)`,
      [tutors.T1, tutors.T2, tutors.T3],
    );
    await db.query(
      `WITH s AS (
         INSERT INTO booking_session (student_id,tutor_id,course_id,status)
         VALUES ($1,$2,$3,'completed') RETURNING id)
       INSERT INTO review (session_id,author_id,target_id,rating,comment)
       SELECT id,$1,$2,5,'Excellent' FROM s`,
      [studentId, tutors.T2, courseId1],
    );
    await db.query(
      `INSERT INTO booking_session (student_id,tutor_id,course_id,status)
       VALUES ($1,$2,$3,'in_progress')`,
      [studentId, tutors.T3, courseId1],
    );
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  const get = (path: string) => request(BASE).get(path).set('Authorization', `Bearer ${token}`);

  /**
   * The ids from a search response that belong to THIS run.
   *
   * courseId1/courseId2 come from the shared seeded catalog, not from per-run fixtures, so
   * any genuinely approved tutor in the dev database also matches these queries. Asserting
   * absolute totals here made the suite depend on the database being empty of real accounts,
   * which it never is. Filtering to our own fixtures keeps every assertion about the search
   * behaviour under test.
   */
  const mineIn = (body: { items: { id: string }[] }) => {
    const own = new Set(Object.values(tutors));
    return body.items.map((i) => i.id).filter((id) => own.has(id));
  };

  it('requires auth', () => request(BASE).get('/api/tutors').expect(401));

  it('finds eligible tutors for a course, rating-ranked, excluding unverified', async () => {
    const r = await get(`/api/tutors?courseId=${courseId1}&pageSize=100`).expect(200);
    const mine = mineIn(r.body);
    expect(mine.sort()).toEqual([tutors.T1, tutors.T2, tutors.T3, tutors.T6].sort());
    expect(mine).not.toContain(tutors.T5); // unverified
    // T2 holds the only 5★ review in this run, so it must lead our own tutors.
    expect(mineIn(r.body)[0]).toBe(tutors.T2);
    const t2 = r.body.items.find((i: { id: string }) => i.id === tutors.T2);
    expect(t2.averageRating).toBe(5);
  });

  it('never returns the searcher to themselves, even when they are an eligible tutor', async () => {
    // A student who becomes a tutor searches the course they themselves teach. Finding
    // yourself is not merely odd: booking is the next tap, and a session with one person in
    // both roles breaks every timer, payment and review path that follows.
    const self = await signup('SelfSearch', tag);
    await registerTutor(self.token, 100, [courseId1]);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      self.id,
    ]);

    const asSelf = await request(BASE)
      .get(`/api/tutors?courseId=${courseId1}&pageSize=100`)
      .set('Authorization', `Bearer ${self.token}`)
      .expect(200);
    expect(asSelf.body.items.map((i: { id: string }) => i.id)).not.toContain(self.id);

    // ...but they are a real, findable tutor for everybody else.
    const asOther = await get(`/api/tutors?courseId=${courseId1}&pageSize=100`).expect(200);
    expect(asOther.body.items.map((i: { id: string }) => i.id)).toContain(self.id);
  });

  it('flags an in-session tutor as occupied and excludes with availableOnly', async () => {
    const all = await get(`/api/tutors?courseId=${courseId1}&pageSize=100`).expect(200);
    expect(all.body.items.find((i: { id: string }) => i.id === tutors.T3).occupied).toBe(true);

    const avail = await get(`/api/tutors?courseId=${courseId1}&availableOnly=true&pageSize=100`).expect(200);
    expect(mineIn(avail.body).sort()).toEqual([tutors.T1, tutors.T2, tutors.T6].sort());
    expect(mineIn(avail.body)).not.toContain(tutors.T3); // occupied
  });

  it('filters by rate', async () => {
    // minRate=150: T2 (default 200), T3 (default 300), and T6 (default_rate 200 >= 150).
    await get(`/api/tutors?courseId=${courseId1}&minRate=150&pageSize=100`)
      .expect(200)
      .then((r) => expect(mineIn(r.body).sort()).toEqual([tutors.T2, tutors.T3, tutors.T6].sort()));
    // maxRate=150: T1 (default 100 <= 150) and T6 (online_rate 20 <= 150).
    await get(`/api/tutors?courseId=${courseId1}&maxRate=150&pageSize=100`).expect(200).then((r) => {
      const mine = mineIn(r.body);
      expect(mine.sort()).toEqual([tutors.T1, tutors.T6].sort());
      expect(mine[0]).toBe(tutors.T1); // both unrated, T1 < T6 alphabetically
    });
  });

  it('matches a tutor via default_rate/online_rate without mixing bounds across different columns', async () => {
    // T6 has default_rate=200, online_rate=20. A range that only default_rate satisfies on
    // its own (both bounds together) must match...
    const matches = await get(`/api/tutors?courseId=${courseId1}&minRate=180&maxRate=250`).expect(200);
    expect(matches.body.items.map((i: { id: string }) => i.id)).toContain(tutors.T6);

    // ...but a range where minRate is only satisfied by default_rate (200) and maxRate is
    // only satisfied by online_rate (20) — with NEITHER column satisfying both bounds
    // together — must NOT match. This is the exact bug a naive per-column-independent OR
    // would produce.
    const noMatch = await get(`/api/tutors?courseId=${courseId1}&minRate=100&maxRate=150`).expect(200);
    expect(noMatch.body.items.map((i: { id: string }) => i.id)).not.toContain(tutors.T6);
  });

  it('filters by mode', async () => {
    const inPerson = await get(`/api/tutors?courseId=${courseId2}&mode=in_person`).expect(200);
    const inPersonIds = inPerson.body.items.map((i: { id: string }) => i.id);
    expect(inPersonIds).toContain(tutors.T8);
    expect(inPersonIds).not.toContain(tutors.T7);

    const online = await get(`/api/tutors?courseId=${courseId2}&mode=online`).expect(200);
    const onlineIds = online.body.items.map((i: { id: string }) => i.id);
    expect(onlineIds).toContain(tutors.T7);
    expect(onlineIds).not.toContain(tutors.T8);
  });

  it('filters by preferred meetup location', async () => {
    const r = await get(`/api/tutors?courseId=${courseId1}&meetupLocationId=${locationId}`).expect(200);
    const ids = r.body.items.map((i: { id: string }) => i.id);
    expect(ids).toContain(tutors.T6);
    expect(ids).not.toContain(tutors.T1);
  });

  it('returns preferredMeetupLocation on detail when set, null otherwise', async () => {
    await get(`/api/tutors/${tutors.T6}`)
      .expect(200)
      .then((r) => expect(r.body.preferredMeetupLocation.id).toBe(locationId));
    await get(`/api/tutors/${tutors.T1}`)
      .expect(200)
      .then((r) => expect(r.body.preferredMeetupLocation).toBeNull());
  });

  it('filters by experience level at every tier boundary', async () => {
    const casesForTier: Record<string, string[]> = {
      new: ['TE0'],
      experienced: ['TE1', 'TE10'],
      veteran: ['TE11', 'TE20'],
      expert: ['TE21', 'TE50'],
      master_tutor: ['TE51'],
    };
    for (const [tier, keys] of Object.entries(casesForTier)) {
      const r = await get(`/api/tutors?courseId=${courseId2}&experienceLevel=${tier}`).expect(200);
      const ids = r.body.items.map((i: { id: string }) => i.id);
      for (const key of keys) {
        expect(ids).toContain(tutors[key]);
      }
      // Every other boundary tutor must be excluded from this tier's result.
      const otherKeys = Object.values(casesForTier).flat().filter((k) => !keys.includes(k));
      for (const key of otherKeys) {
        expect(ids).not.toContain(tutors[key]);
      }
    }
  });

  it('returns completedSessionCount and experienceLevel on search results and detail', async () => {
    const r = await get(`/api/tutors?courseId=${courseId2}&experienceLevel=veteran`).expect(200);
    const te20 = r.body.items.find((i: { id: string }) => i.id === tutors.TE20);
    expect(te20.completedSessionCount).toBe(20);
    expect(te20.experienceLevel).toBe('veteran');

    await get(`/api/tutors/${tutors.TE51}`)
      .expect(200)
      .then((d) => {
        expect(d.body.completedSessionCount).toBe(51);
        expect(d.body.experienceLevel).toBe('master_tutor');
      });
  });

  it('rejects an unknown experienceLevel value (400)', () =>
    get(`/api/tutors?courseId=${courseId2}&experienceLevel=legendary`).expect(400));

  it('paginates', async () => {
    // Mechanics, not a global total: the catalog is shared with real accounts, so `total`
    // counts them too. What matters is that a page holds one item and page 2 is a different
    // tutor from page 1.
    const first = await get(`/api/tutors?courseId=${courseId1}&pageSize=1&page=1`).expect(200);
    expect(first.body.items).toHaveLength(1);
    expect(first.body.total).toBeGreaterThanOrEqual(4); // at least this run's four eligible

    const second = await get(`/api/tutors?courseId=${courseId1}&pageSize=1&page=2`).expect(200);
    expect(second.body.items).toHaveLength(1);
    expect(second.body.items[0].id).not.toBe(first.body.items[0].id);
  });

  it('returns a tutor detail with specializations and reviews', () =>
    get(`/api/tutors/${tutors.T2}`)
      .expect(200)
      .then((r) => {
        expect(r.body.averageRating).toBe(5);
        expect(r.body.reviewCount).toBe(1);
        expect(r.body.reviews).toHaveLength(1);
        expect(r.body.reviews[0].author).toBe('Searcher');
        expect(r.body.specializations.length).toBeGreaterThanOrEqual(1);
      }));

  it('returns detail for an unverified tutor (permissive) and 404 for unknown', async () => {
    await get(`/api/tutors/${tutors.T5}`).expect(200).then((r) => {
      expect(r.body.verificationState).toBe('unverified');
    });
    await get('/api/tutors/99999999').expect(404);
  });
});
