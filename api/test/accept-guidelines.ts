import request from 'supertest';

/**
 * Satisfies the guidelines gate for a freshly created test user (URGENT_BUGS item 12).
 *
 * The gate is a global guard: an account that has not accepted the current guidelines gets
 * 403 `guidelines_required` on essentially every endpoint. That is deliberate — item 12
 * requires that there be no way around it, so there is no test-only bypass flag to set. A
 * backdoor that turns the gate off would be a backdoor in production too.
 *
 * So every e2e spec that signs a user up must also walk them through the gate, exactly as
 * the app does. Call this immediately after signup, and again after making someone a tutor
 * (becoming a tutor raises the second, tutor-specific gate).
 *
 * Idempotent and self-updating: it accepts whatever the server currently says is
 * outstanding, so bumping a guidelines version does not require touching any spec.
 */
export async function acceptGuidelines(base: string, token: string): Promise<void> {
  const res = await request(base)
    .get('/api/me/guidelines/outstanding')
    .set('Authorization', `Bearer ${token}`)
    .expect(200);

  const items = (res.body.items ?? []) as { audience: string; version: string }[];
  for (const doc of items) {
    await request(base)
      .post('/api/me/guidelines/accept')
      .set('Authorization', `Bearer ${token}`)
      .send({ audience: doc.audience, version: doc.version })
      .expect(200);
  }
}
