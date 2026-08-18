/**
 * Sends one real push to every registered device, to prove the server half of FCM works.
 *
 * Exists because nothing else does: the API only sends push as a side effect of a booking,
 * message or session event, which needs two accounts and a live session to reach. This drives
 * the exact same path — service-account credentials → firebase-admin → FCM → handset — with
 * none of that setup, so "is push actually configured" is one command rather than an
 * afternoon.
 *
 *   node scripts/send-test-push.js
 *
 * Reads FIREBASE_SERVICE_ACCOUNT_JSON and DATABASE_URL from the repo-root .env, the same
 * source the API uses. Prints no secrets.
 */
const path = require('node:path');
const { Client } = require('pg');

require('dotenv').config({ path: path.resolve(__dirname, '..', '..', '.env') });

async function main() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) {
    console.error('FIREBASE_SERVICE_ACCOUNT_JSON is not set — the API would use NoopPushProvider.');
    process.exit(1);
  }

  const { cert, initializeApp } = require('firebase-admin/app');
  const { getMessaging } = require('firebase-admin/messaging');

  const serviceAccount = JSON.parse(raw);
  console.log('project:', serviceAccount.project_id);

  const db = new Client({
    connectionString:
      process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute',
  });
  await db.connect();
  const { rows } = await db.query(
    `SELECT dt.token, u.email
       FROM device_token dt
       JOIN app_user u ON u.id = dt.user_id`,
  );
  await db.end();

  if (rows.length === 0) {
    console.error('No device tokens registered. Open the app and allow notifications first.');
    process.exit(1);
  }
  console.log(`sending to ${rows.length} device(s):`, rows.map((r) => r.email).join(', '));

  const app = initializeApp({ credential: cert(serviceAccount) });
  const res = await getMessaging(app).sendEachForMulticast({
    tokens: rows.map((r) => r.token),
    notification: {
      title: 'PeerTute push is live',
      body: 'If you can read this with the app closed, the whole chain works.',
    },
    data: { kind: 'test' },
  });

  console.log(`success: ${res.successCount}  failure: ${res.failureCount}`);
  res.responses.forEach((r, i) => {
    if (!r.success) console.error(`  token ${i} failed:`, r.error?.code, r.error?.message);
  });
  process.exit(res.failureCount > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('send failed:', e.message);
  process.exit(1);
});
