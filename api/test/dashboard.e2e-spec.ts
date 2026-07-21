import request from 'supertest';

const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const password = 'SuperSecret123';
const tag = `dash_${Date.now()}`;

describe('Student dashboard (e2e)', () => {
  let studentTok: string;

  beforeAll(async () => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_student@peertute.test`, password, name: 'Student', phone: '+260970008000' })
      .expect(201);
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
