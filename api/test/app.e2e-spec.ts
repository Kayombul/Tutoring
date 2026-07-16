import request from 'supertest';

/**
 * HTTP integration test against a RUNNING api instance (default http://localhost:3000).
 *
 * We hit the live server over HTTP rather than booting Nest in-process because Prisma 7's
 * client loads a WASM query compiler via dynamic import(), which Jest's default CommonJS
 * VM can't do. The server runs Prisma in a normal Node process where that works.
 *
 * Start the server first:  node dist/main.js   (or npm run start:dev)
 * Override the base URL with API_BASE_URL if needed.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';

describe('Health (e2e)', () => {
  it('GET /api/health reports the DB is up', async () => {
    const res = await request(BASE).get('/api/health').expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.db).toBe('up');
  });
});
