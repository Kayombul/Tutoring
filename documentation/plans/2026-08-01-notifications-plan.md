# Notifications (In-App + Push) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every user an in-app notification tab (bell + badge, list, mark-read) and real
push delivery via FCM, fed by sixteen trigger points across the existing booking, message,
group-session, tutoring-request, review, subscription, and verification flows.

**Architecture:** Two new tables (`notification`, `device_token`) plus a one-column addition
(`group_session.reminder_sent_at`). A new `NotificationsModule` (`api/src/notifications/`)
exposes `NotificationsService.notify()`/`notifyMany()` as the single entry point every other
feature service calls via constructor injection — no existing service's public behavior
changes shape, this is purely additive. Push delivery goes through a swappable
`PushProvider` interface (`NoopPushProvider` default, `FcmPushProvider` once
`FIREBASE_SERVICE_ACCOUNT_JSON` is set) — the same provider-abstraction pattern this codebase
already uses for `StorageProvider` and `MomoGateway`. On the Flutter side: a bell/badge in
`AppShell`'s `AppBar`, a new `NotificationsScreen`, and `firebase_messaging` wiring for real
push (inert until the owner supplies Firebase credentials).

**Tech Stack:** NestJS 11 + PostgreSQL 16 + Prisma 7 (Prisma Client for everything in this
module — no raw SQL needed) for `api/`; `firebase-admin` (new dependency) for push send;
Flutter (provider + http) + `firebase_core`/`firebase_messaging`/`flutter_local_notifications`
(new dependencies) for `app/`.

## Global Constraints

- `notification.type` is application-validated `TEXT`, not a Postgres enum — see the design
  doc's rationale. The full set of sixteen type strings lives in one place:
  `api/src/notifications/notification-types.ts`.
- `notify()`/`notifyMany()` NEVER throw in a way that breaks the caller's transaction. The
  in-app DB write is awaited (must persist reliably); the push send is fire-and-forget
  (`void this.sendPushBestEffort(...)`, never awaited by `notify()`'s caller) with every error
  caught and logged inside `NotificationsService` itself.
- No admin surface, no notification preferences/muting, no one-on-one session reminders
  (no fixed schedule exists for them), no "request closed" notice to non-chosen tutors, no web
  push, no testimonial social-sharing — all explicitly out of scope for this plan (see design
  doc).
- Row 10 (tutoring-request interest) notifies **only** the requesting student — the body text
  must never name or count other interested tutors. This codebase has one prior real bug in
  exactly this area (`4a5b461`) — treat this as a hard privacy rule, not a style preference.
- Row 9 (group-session reminder) is guarded by `reminder_sent_at IS NULL` and sets it
  immediately after sending — the cron must never re-notify the same session twice.
- Backend e2e tests run as real HTTP calls against a running server (this project's
  established constraint) using the `NoopPushProvider` — no live Firebase credentials exist in
  dev/CI, which is exactly what the provider abstraction is for.
- Flutter has no HTTP-mocking test harness — Flutter tasks are verified with `flutter analyze`
  plus manual pixel-verification, not automated tests.
- Flutter SDK is at `C:\Users\Administrator\flutter`, not on PATH — prepend
  `C:\Users\Administrator\flutter\bin` (PowerShell) or `/c/Users/Administrator/flutter/bin`
  (bash) before any `flutter` command.
- Every task ends in its own commit.

---

### Task 1: Database migration — `notification`, `device_token`, `group_session.reminder_sent_at`

**Files:**
- Create: `db/migrations/0020_notifications.sql`
- Modify (regenerated, not hand-edited): `api/prisma/schema.prisma`

**Interfaces:**
- Produces: `notification`, `device_token` tables; `group_session.reminder_sent_at` column.
  After Prisma regeneration, confirm the model names Prisma introspects (this task's last step)
  — later tasks assume `prisma.notification`, `prisma.device_token`, and
  `prisma.group_session.reminder_sent_at`, and must be corrected if introspection differs.

- [ ] **Step 1: Write the migration**

```sql
-- PeerTute — Notifications (in-app + push)
-- PostgreSQL 14+ · depends on 0001_init.sql, 0013_group_tutoring_sessions.sql
--
-- Adds in-app notifications and a device-token table for push delivery. `notification.type`
-- is TEXT, not a Postgres enum (this project's no-migration-schema philosophy already treats
-- enum churn as friction, and the set of notification kinds is expected to keep growing) —
-- validation of known values lives in the application layer. `device_token` is a separate
-- table, not a column on app_user, since an FCM token is inherently multi-device; the nearest
-- existing precedent for a one-row-per-device table is user_refresh_token. See
-- documentation/specs/2026-08-01-notifications-design.md.

BEGIN;

CREATE TABLE notification (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    type        TEXT NOT NULL,
    title       TEXT NOT NULL,
    body        TEXT NOT NULL,
    data        JSONB NULL,
    read_at     TIMESTAMPTZ NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_notification_user_created ON notification(user_id, created_at DESC);
CREATE INDEX idx_notification_user_unread ON notification(user_id) WHERE read_at IS NULL;

CREATE TABLE device_token (
    token         TEXT PRIMARY KEY,
    user_id       BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    platform      TEXT NOT NULL CHECK (platform IN ('android', 'ios', 'web')),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_devicetoken_user ON device_token(user_id);

-- One-shot guard for the group-session reminder sweep (Task 5) — without it, a cron running
-- every few minutes would re-notify every participant on every tick until the session starts.
ALTER TABLE group_session ADD COLUMN reminder_sent_at TIMESTAMPTZ NULL;

COMMIT;
```

Save to `db/migrations/0020_notifications.sql`.

- [ ] **Step 2: Ensure Postgres is running**

Run: `powershell -File db/scripts/pg-dev.ps1 status`
If not running: `powershell -File db/scripts/pg-dev.ps1 start`

- [ ] **Step 3: Apply the migration**

```bash
cd db && npm run migrate
```
Expected: `0020_notifications.sql` listed as applied, no errors.

- [ ] **Step 4: Verify**

```bash
cd db && npm run migrate:status
```
Expected: `0020_notifications.sql` shown as applied (the last entry).

- [ ] **Step 5: Regenerate the Prisma schema and client**

```bash
cd api && npm run db:pull && npm run db:gen
```
Expected: both exit 0.

- [ ] **Step 6: Confirm the model names**

```bash
grep -n "model notification" -A 12 api/prisma/schema.prisma
grep -n "model device_token" -A 10 api/prisma/schema.prisma
grep -n "model group_session " -A 20 api/prisma/schema.prisma
```
Confirm `prisma.notification`, `prisma.device_token` exist and `group_session` has
`reminder_sent_at`. If Prisma introspected different names, substitute the actual names
everywhere in Tasks 2–6.

- [ ] **Step 7: Confirm the build is still green**

```bash
cd api && npm run build
```
Expected: exit 0 (this migration adds nothing consumed yet, so nothing should break).

- [ ] **Step 8: Commit**

```bash
git add db/migrations/0020_notifications.sql api/prisma/schema.prisma
git commit -m "feat(db): add notification, device_token tables and group_session.reminder_sent_at"
```

---

### Task 2: Backend — core notifications module (list, unread-count, mark-read, device tokens)

**Files:**
- Create: `api/src/notifications/notifications.module.ts`
- Create: `api/src/notifications/notifications.controller.ts`
- Create: `api/src/notifications/notifications.service.ts`
- Create: `api/src/notifications/notification-types.ts`
- Create: `api/src/notifications/dto/list-notifications.dto.ts`
- Create: `api/src/notifications/dto/register-device-token.dto.ts`
- Create: `api/src/notifications/push/push.provider.ts`
- Create: `api/src/notifications/push/noop-push.provider.ts`
- Modify: `api/src/app.module.ts`
- Test: `api/test/notifications.e2e-spec.ts`

**Interfaces:**
- Consumes: `toBigId` from `api/src/common/ids.ts`; `JwtAuthGuard`/`CurrentUser`/`AuthUser`
  from `api/src/auth/`.
- Produces (consumed by every task from here on):
  `NotificationsService.notify(userId, type, title, body, data?): Promise<void>`,
  `.notifyMany(userIds, type, title, body, data?): Promise<void>`. This task wires
  `NotificationsService` behind `NoopPushProvider` only — `FcmPushProvider` is Task 3.

- [ ] **Step 1: Write the failing e2e tests**

Create `api/test/notifications.e2e-spec.ts`:

```ts
import request from 'supertest';

const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const password = 'SuperSecret123';
const tag = `notif_${Date.now()}`;

describe('Notifications — core (e2e)', () => {
  let token: string;

  beforeAll(async () => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}@peertute.test`, password, name: 'Notif Tester', phone: '+260970005000' })
      .expect(201);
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
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/notifications.e2e-spec.ts
```
Expected: FAIL — none of these routes exist yet.

- [ ] **Step 3: The notification type union**

`api/src/notifications/notification-types.ts`:

```ts
/**
 * Every notification kind this codebase raises. Kept as an app-layer union rather than a DB
 * enum — see documentation/specs/2026-08-01-notifications-design.md. notify() is internal-only
 * (never client-supplied), so there's no untrusted-input surface needing a DB constraint.
 */
export type NotificationType =
  | 'booking_requested'
  | 'booking_accepted'
  | 'booking_declined'
  | 'booking_cancelled'
  | 'booking_timeout'
  | 'message_received'
  | 'group_session_joined'
  | 'group_message_received'
  | 'group_session_reminder'
  | 'request_interest'
  | 'request_message_received'
  | 'review_received'
  | 'subscription_grace'
  | 'subscription_lapsed'
  | 'verification_approved'
  | 'verification_rejected';
```

- [ ] **Step 4: DTOs**

`api/src/notifications/dto/list-notifications.dto.ts`:

```ts
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class ListNotificationsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 20;
}
```

`api/src/notifications/dto/register-device-token.dto.ts`:

```ts
import { IsIn, IsString, MaxLength } from 'class-validator';

export class RegisterDeviceTokenDto {
  @IsString()
  @MaxLength(4096)
  token!: string;

  @IsIn(['android', 'ios', 'web'])
  platform!: 'android' | 'ios' | 'web';
}
```

- [ ] **Step 5: Push provider interface + no-op implementation**

`api/src/notifications/push/push.provider.ts`:

```ts
export const PUSH_PROVIDER = Symbol('PUSH_PROVIDER');

export interface PushProvider {
  send(
    tokens: string[],
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<{ failedTokens: string[] }>;
}
```

`api/src/notifications/push/noop-push.provider.ts`:

```ts
import { Injectable, Logger } from '@nestjs/common';
import type { PushProvider } from './push.provider';

/**
 * Used until FIREBASE_SERVICE_ACCOUNT_JSON is configured. Logs instead of sending — lets the
 * entire notifications feature (DB rows, in-app tab, all sixteen triggers) work and be tested
 * end-to-end with zero external dependency, the same role LocalDiskStorage/MockMomoGateway
 * play for their respective providers.
 */
@Injectable()
export class NoopPushProvider implements PushProvider {
  private readonly logger = new Logger(NoopPushProvider.name);

  async send(tokens: string[], title: string, body: string): Promise<{ failedTokens: string[] }> {
    this.logger.log(`[noop push] would send "${title}" / "${body}" to ${tokens.length} device(s)`);
    return { failedTokens: [] };
  }
}
```

- [ ] **Step 6: The service**

`api/src/notifications/notifications.service.ts`:

```ts
import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';
import { ListNotificationsDto } from './dto/list-notifications.dto';
import { RegisterDeviceTokenDto } from './dto/register-device-token.dto';
import { PUSH_PROVIDER } from './push/push.provider';
import type { PushProvider } from './push/push.provider';
import type { NotificationType } from './notification-types';

interface NotificationRow {
  id: bigint;
  type: string;
  title: string;
  body: string;
  data: unknown;
  read_at: Date | null;
  created_at: Date;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PUSH_PROVIDER) private readonly push: PushProvider,
  ) {}

  /**
   * The single entry point every other service calls to raise a notification. The in-app row
   * is awaited (must persist reliably); the push send is fire-and-forget and never allowed to
   * break the caller's transaction — a Firebase outage, or push simply not being configured
   * yet, must never stop a booking accept/decline or any other business action from
   * succeeding.
   */
  async notify(
    userId: string,
    type: NotificationType,
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<void> {
    const uid = toBigId(userId);
    await this.prisma.notification.create({
      data: { user_id: uid, type, title, body, data: data ?? undefined },
    });
    void this.sendPushBestEffort(uid, title, body, data);
  }

  /** Same as notify(), for events with more than one recipient. Never include the actor. */
  async notifyMany(
    userIds: string[],
    type: NotificationType,
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<void> {
    await Promise.all(userIds.map((id) => this.notify(id, type, title, body, data)));
  }

  async list(userId: string, dto: ListNotificationsDto) {
    const uid = toBigId(userId);
    const [total, unreadCount, rows] = await this.prisma.$transaction([
      this.prisma.notification.count({ where: { user_id: uid } }),
      this.prisma.notification.count({ where: { user_id: uid, read_at: null } }),
      this.prisma.notification.findMany({
        where: { user_id: uid },
        orderBy: { created_at: 'desc' },
        skip: (dto.page - 1) * dto.pageSize,
        take: dto.pageSize,
      }),
    ]);
    return {
      items: rows.map((n: NotificationRow) => this.mapNotification(n)),
      page: dto.page,
      pageSize: dto.pageSize,
      total,
      unreadCount,
    };
  }

  async unreadCount(userId: string) {
    const count = await this.prisma.notification.count({
      where: { user_id: toBigId(userId), read_at: null },
    });
    return { count };
  }

  /** Idempotent: the where clause makes marking an already-read (or someone else's) id a
   *  zero-row no-op rather than an error. */
  async markRead(userId: string, id: string) {
    await this.prisma.notification.updateMany({
      where: { id: toBigId(id, 'id'), user_id: toBigId(userId), read_at: null },
      data: { read_at: new Date() },
    });
    return { id, read: true };
  }

  async markAllRead(userId: string) {
    const res = await this.prisma.notification.updateMany({
      where: { user_id: toBigId(userId), read_at: null },
      data: { read_at: new Date() },
    });
    return { updated: res.count };
  }

  async registerDeviceToken(userId: string, dto: RegisterDeviceTokenDto) {
    await this.prisma.device_token.upsert({
      where: { token: dto.token },
      create: { token: dto.token, user_id: toBigId(userId), platform: dto.platform },
      update: { user_id: toBigId(userId), platform: dto.platform, last_seen_at: new Date() },
    });
    return { registered: true };
  }

  async unregisterDeviceToken(token: string) {
    await this.prisma.device_token.deleteMany({ where: { token } });
    return { unregistered: true };
  }

  private async sendPushBestEffort(
    userId: bigint,
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<void> {
    try {
      const tokens = await this.prisma.device_token.findMany({
        where: { user_id: userId },
        select: { token: true },
      });
      if (tokens.length === 0) return;
      const { failedTokens } = await this.push.send(
        tokens.map((t) => t.token),
        title,
        body,
        data,
      );
      if (failedTokens.length > 0) {
        await this.prisma.device_token.deleteMany({ where: { token: { in: failedTokens } } });
      }
    } catch (err) {
      this.logger.warn(`Push send failed for user ${userId}: ${(err as Error).message}`);
    }
  }

  private mapNotification(n: NotificationRow) {
    return {
      id: n.id.toString(),
      type: n.type,
      title: n.title,
      body: n.body,
      data: (n.data as Record<string, string> | null) ?? null,
      read: n.read_at != null,
      createdAt: n.created_at.toISOString(),
    };
  }
}
```

- [ ] **Step 7: The controller**

`api/src/notifications/notifications.controller.ts`:

```ts
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { ListNotificationsDto } from './dto/list-notifications.dto';
import { RegisterDeviceTokenDto } from './dto/register-device-token.dto';
import type { AuthUser } from '../auth/types';

@UseGuards(JwtAuthGuard)
@Controller('me')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('notifications')
  list(@CurrentUser() user: AuthUser, @Query() dto: ListNotificationsDto) {
    return this.notifications.list(user.userId, dto);
  }

  @Get('notifications/unread-count')
  unreadCount(@CurrentUser() user: AuthUser) {
    return this.notifications.unreadCount(user.userId);
  }

  @Post('notifications/:id/read')
  @HttpCode(200)
  markRead(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.notifications.markRead(user.userId, id);
  }

  @Post('notifications/read-all')
  @HttpCode(200)
  markAllRead(@CurrentUser() user: AuthUser) {
    return this.notifications.markAllRead(user.userId);
  }

  @Post('device-tokens')
  @HttpCode(201)
  registerDevice(@CurrentUser() user: AuthUser, @Body() dto: RegisterDeviceTokenDto) {
    return this.notifications.registerDeviceToken(user.userId, dto);
  }

  @Delete('device-tokens/:token')
  @HttpCode(200)
  unregisterDevice(@Param('token') token: string) {
    return this.notifications.unregisterDeviceToken(token);
  }
}
```

**Note for later tasks:** other controllers (`me/avatar`, `me/tutor-registration`, etc.) may
already declare `@Controller('me')` elsewhere — if Nest complains about a duplicate route
prefix at boot, check whether an existing `MeController` should absorb these routes instead of
a new one; if no such controller exists (multiple independent `@Controller('me')` classes are
fine in Nest, they just merge), no change is needed.

- [ ] **Step 8: The module**

`api/src/notifications/notifications.module.ts`:

```ts
import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { PUSH_PROVIDER } from './push/push.provider';
import { NoopPushProvider } from './push/noop-push.provider';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule], // for JwtAuthGuard
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    { provide: PUSH_PROVIDER, useClass: NoopPushProvider },
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
```

(Task 3 replaces the `PUSH_PROVIDER` provider with a config-driven factory — this task hardcodes
`NoopPushProvider` so the module is independently testable first.)

- [ ] **Step 9: Register the module**

In `api/src/app.module.ts`:

```ts
import { NotificationsModule } from './notifications/notifications.module';
```
```ts
    MessagesModule,
    GroupSessionsModule,
    NotificationsModule,
    SubscriptionsModule,
```

- [ ] **Step 10: Rebuild and restart the API server**

```bash
cd api && npm run build
```
Stop any running `node dist/main.js` process, then start it again.

- [ ] **Step 11: Run the tests to verify they pass**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/notifications.e2e-spec.ts
```
Expected: PASS, all tests green.

- [ ] **Step 12: Commit**

```bash
git add api/src/notifications api/src/app.module.ts api/test/notifications.e2e-spec.ts
git commit -m "feat(api): add core notifications module (list, mark-read, device tokens)"
```

---

### Task 3: Backend — real push via FCM (`FcmPushProvider`)

**Files:**
- Modify: `api/package.json` (add `firebase-admin`)
- Create: `api/src/notifications/push/fcm-push.provider.ts`
- Modify: `api/src/notifications/notifications.module.ts`
- Test: `api/test/notifications.e2e-spec.ts` (provider-selection unit-style check only — no
  live Firebase credentials exist in dev/CI, so this task does NOT add an e2e test that
  actually sends a push)

**Interfaces:**
- Produces: `FcmPushProvider implements PushProvider`. Selected only when
  `FIREBASE_SERVICE_ACCOUNT_JSON` is set in the environment; `NoopPushProvider` remains the
  default otherwise.

- [ ] **Step 1: Add the dependency**

```bash
cd api && npm install firebase-admin
```

- [ ] **Step 2: Implement the provider**

`api/src/notifications/push/fcm-push.provider.ts`:

```ts
import { Injectable, Logger } from '@nestjs/common';
import * as admin from 'firebase-admin';
import type { PushProvider } from './push.provider';

/**
 * Wraps firebase-admin's multicast send. Constructed from a single env var,
 * FIREBASE_SERVICE_ACCOUNT_JSON — the full service-account JSON as one string, parsed and
 * passed to admin.credential.cert(). One env var, no committed secret file, consistent with
 * this project's env-driven config elsewhere (see documentation/specs/2026-08-01-notifications-design.md).
 */
@Injectable()
export class FcmPushProvider implements PushProvider {
  private readonly logger = new Logger(FcmPushProvider.name);
  private readonly app: admin.app.App;

  constructor(serviceAccountJson: string) {
    const credential = admin.credential.cert(JSON.parse(serviceAccountJson));
    this.app = admin.apps.length ? admin.app() : admin.initializeApp({ credential });
  }

  async send(
    tokens: string[],
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<{ failedTokens: string[] }> {
    if (tokens.length === 0) return { failedTokens: [] };
    const res = await admin.messaging(this.app).sendEachForMulticast({
      tokens,
      notification: { title, body },
      data: data ?? {},
    });
    const failedTokens = res.responses
      .map((r, i) => (r.success ? null : tokens[i]))
      .filter((t): t is string => t != null);
    if (failedTokens.length > 0) {
      this.logger.warn(`${failedTokens.length} token(s) rejected by FCM, will be removed`);
    }
    return { failedTokens };
  }
}
```

- [ ] **Step 3: Config-driven provider selection**

Replace the `providers` array in `api/src/notifications/notifications.module.ts`:

```ts
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { PUSH_PROVIDER } from './push/push.provider';
import { FcmPushProvider } from './push/fcm-push.provider';
import { NoopPushProvider } from './push/noop-push.provider';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule, ConfigModule],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    {
      provide: PUSH_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const json = config.get<string>('FIREBASE_SERVICE_ACCOUNT_JSON');
        return json ? new FcmPushProvider(json) : new NoopPushProvider();
      },
    },
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
```

- [ ] **Step 4: Rebuild and restart the API server (no `FIREBASE_SERVICE_ACCOUNT_JSON` set)**

```bash
cd api && npm run build
```
Stop any running `node dist/main.js` process, then start it again. Confirm the server boots
with no `FIREBASE_SERVICE_ACCOUNT_JSON` set (falls back to `NoopPushProvider`, no crash).

- [ ] **Step 5: Regression check**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/notifications.e2e-spec.ts
```
Expected: PASS unchanged (still exercising `NoopPushProvider`).

- [ ] **Step 6: Commit**

```bash
git add api/package.json api/package-lock.json api/src/notifications
git commit -m "feat(api): add FcmPushProvider, config-driven push provider selection"
```

---

### Task 4: Wire triggers — bookings + session-maintenance (rows 1–5)

**Files:**
- Modify: `api/src/bookings/bookings.service.ts`
- Modify: `api/src/bookings/bookings.module.ts`
- Modify: `api/src/bookings/session-maintenance.service.ts`
- Test: `api/test/notifications.e2e-spec.ts`

**Interfaces:**
- Consumes: `NotificationsService.notify()` (Task 2). `BookingsModule` and the module owning
  `SessionMaintenanceService` must import `NotificationsModule` to inject it.

- [ ] **Step 1: Write the failing e2e tests**

Add to `api/test/notifications.e2e-spec.ts`, a new `describe` block. This reuses the same
signup/tutor-registration bootstrap shape as `group-sessions.e2e-spec.ts`:

```ts
describe('Notifications — booking lifecycle (e2e)', () => {
  const tag = `notifbk_${Date.now()}`;
  let studentToken: string;
  let tutorToken: string;
  let universityId: string;
  let courseId: string;

  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${name}@peertute.test`, password, name, phone: '+260970005100' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    const s = await signup('Student');
    studentToken = s.token;
    const bearer = { Authorization: `Bearer ${studentToken}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    universityId = unis.body[0].id;
    const schools = await request(BASE).get(`/api/universities/${universityId}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    courseId = courses.body[0].id;

    const t = await signup('Tutor');
    tutorToken = t.token;
    await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseId] })
      .expect(201);
  });

  it('notifies the tutor when a booking is requested', async () => {
    const created = await request(BASE)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ tutorId: (await request(BASE).get('/api/me').set('Authorization', `Bearer ${tutorToken}`).expect(200)).body.id, courseId })
      .expect(201);

    const tutorNotifs = await request(BASE)
      .get('/api/me/notifications')
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(200);
    expect(tutorNotifs.body.items.some((n: { type: string; data: { bookingId?: string } }) =>
      n.type === 'booking_requested' && n.data?.bookingId === created.body.id,
    )).toBe(true);
  });

  it('notifies the student when the tutor accepts', async () => {
    const bookingId = (await request(BASE)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ tutorId: (await request(BASE).get('/api/me').set('Authorization', `Bearer ${tutorToken}`).expect(200)).body.id, courseId })
      .expect(201)).body.id;

    await request(BASE)
      .put(`/api/bookings/${bookingId}/accept`)
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(200);

    const studentNotifs = await request(BASE)
      .get('/api/me/notifications')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(studentNotifs.body.items.some((n: { type: string }) => n.type === 'booking_accepted')).toBe(true);
  });
});
```

**Note for the implementer:** confirm the exact booking-creation and accept/decline route
paths and HTTP verbs (`POST /api/bookings`, `PUT /api/bookings/:id/accept`, etc.) and the shape
of `GET /api/me` (does it return `id` directly?) against `bookings.controller.ts` and
`auth.controller.ts` before finalizing this test — adjust paths/verbs to match if they differ
from the above.

- [ ] **Step 2: Run the tests to verify they fail**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/notifications.e2e-spec.ts
```
Expected: FAIL — no notifications exist for these events yet.

- [ ] **Step 3: Wire the module dependency**

In `api/src/bookings/bookings.module.ts`, add `NotificationsModule` to `imports` so
`BookingsService` and `SessionMaintenanceService` can inject `NotificationsService`.

- [ ] **Step 4: Inject and call in `bookings.service.ts`**

Add `NotificationsService` to the constructor:

```ts
constructor(
  private readonly prisma: PrismaService,
  private readonly config: ConfigService,
  private readonly engagement: EngagementService,
  private readonly notifications: NotificationsService,
) {}
```

At the end of `createBooking` (after the session row is created, using whatever local
variable already holds the created row / the mapped result), notify the tutor:

```ts
const mapped = await this.fetchAndMap(created.id);
await this.notifications.notify(
  dto.tutorId,
  'booking_requested',
  'New booking request',
  `${mapped.student.name} requested a session for ${mapped.course.title}`,
  { bookingId: mapped.id },
);
return mapped;
```

(Adjust field names — `mapped.student.name` / `mapped.course.title` / `mapped.id` — to
whatever `fetchAndMap`'s actual return shape uses; read `fetchAndMap` first if unsure.)

At the end of `accept`, notify the student:

```ts
await this.notifications.notify(
  session.student_id.toString(),
  'booking_accepted',
  'Booking accepted',
  'Your tutor accepted your session request.',
  { bookingId: session.id.toString() },
);
```

At the end of `decline`:

```ts
await this.notifications.notify(
  session.student_id.toString(),
  'booking_declined',
  'Booking declined',
  'Your tutor declined your session request.',
  { bookingId: session.id.toString() },
);
```

At the end of `cancel`, notify whichever party did NOT call cancel — `loadParticipant`
returns `role`, so the other party's id is whichever of `session.student_id`/`session.tutor_id`
does not match the acting `userId`:

```ts
const otherPartyId = role === 'student' ? session.tutor_id : session.student_id;
await this.notifications.notify(
  otherPartyId.toString(),
  'booking_cancelled',
  'Booking cancelled',
  'A session you were part of was cancelled.',
  { bookingId: session.id.toString() },
);
```

- [ ] **Step 5: Inject and call in `session-maintenance.service.ts`**

Add `NotificationsService` to the constructor. In `expireRequests`, switch from
`updateMany` to fetching the affected rows first (so each student can be notified
individually), then updating:

```ts
async expireRequests(): Promise<number> {
  const expiring = await this.prisma.booking_session.findMany({
    where: { status: session_status.requested, request_expires_at: { lt: new Date() } },
    select: { id: true, student_id: true },
  });
  if (expiring.length === 0) return 0;
  await this.prisma.booking_session.updateMany({
    where: { id: { in: expiring.map((s) => s.id) } },
    data: { status: session_status.expired, updated_at: new Date() },
  });
  await this.notifications.notifyMany(
    expiring.map((s) => s.student_id.toString()),
    'booking_timeout',
    'Request timed out',
    'Your booking request timed out with no response.',
    undefined,
  );
  // notifyMany fans out one notify() per id above; each carries no bookingId since it's a
  // batch — if a per-session bookingId in `data` is wanted, loop notify() individually instead:
  // for (const s of expiring) { await this.notifications.notify(s.student_id.toString(), ..., { bookingId: s.id.toString() }); }
  return expiring.length;
}
```

Prefer the per-session loop noted in the comment (so each notification's `data.bookingId` is
correct) — write it as:

```ts
async expireRequests(): Promise<number> {
  const expiring = await this.prisma.booking_session.findMany({
    where: { status: session_status.requested, request_expires_at: { lt: new Date() } },
    select: { id: true, student_id: true },
  });
  if (expiring.length === 0) return 0;
  await this.prisma.booking_session.updateMany({
    where: { id: { in: expiring.map((s) => s.id) } },
    data: { status: session_status.expired, updated_at: new Date() },
  });
  for (const s of expiring) {
    await this.notifications.notify(
      s.student_id.toString(),
      'booking_timeout',
      'Request timed out',
      'Your booking request timed out with no response.',
      { bookingId: s.id.toString() },
    );
  }
  return expiring.length;
}
```

- [ ] **Step 6: Rebuild and restart the API server**

```bash
cd api && npm run build
```
Stop any running `node dist/main.js` process, then start it again.

- [ ] **Step 7: Run the tests to verify they pass**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/notifications.e2e-spec.ts
```
Expected: PASS.

- [ ] **Step 8: Regression check on existing booking e2e suite**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/bookings.e2e-spec.ts
```
(Adjust filename if it differs.) Expected: PASS, no regressions — notification calls are
additive and must not change any existing booking response shape.

- [ ] **Step 9: Commit**

```bash
git add api/src/bookings api/test/notifications.e2e-spec.ts
git commit -m "feat(api): notify on booking requested/accepted/declined/cancelled/timed-out"
```

---

### Task 5: Wire triggers — messages + group sessions + group-session reminder (rows 6–9)

**Files:**
- Modify: `api/src/messages/messages.service.ts`
- Modify: `api/src/messages/messages.module.ts`
- Modify: `api/src/group-sessions/group-sessions.service.ts`
- Modify: `api/src/group-sessions/group-sessions.module.ts`
- Create: `api/src/group-sessions/group-session-reminder.service.ts`
- Test: `api/test/notifications.e2e-spec.ts`

**Interfaces:**
- Consumes: `NotificationsService.notify()`/`.notifyMany()` (Task 2).
- Produces: a new `@Cron` sweep, `GroupSessionReminderService.sendReminders()`, following the
  exact `SessionMaintenanceService`/`SubscriptionMaintenanceService` pattern (injectable,
  `@Cron`-decorated `runScheduled()` delegating to a plain method so tests can call it
  directly without waiting on the clock).

- [ ] **Step 1: Write the failing e2e tests**

Add to `api/test/notifications.e2e-spec.ts`:

```ts
describe('Notifications — messages + group sessions (e2e)', () => {
  const tag = `notifmsg_${Date.now()}`;
  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${name}@peertute.test`, password, name, phone: '+260970005200' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  it('notifies the other 1:1 participant on a new message', async () => {
    // Reuses a confirmed booking session's messaging endpoint the same way
    // messages.e2e-spec.ts already sets one up; see that file for the exact fixture shape
    // to copy (signup two users, create+accept a booking, then POST a message).
  });

  it('notifies the tutor when a student joins their group session', async () => {
    // Reuses group-sessions.e2e-spec.ts's create+join fixture shape.
  });

  it('notifies every other participant on a new group message, not the sender', async () => {
    // Two students join the same group session; student A sends a message; assert student B
    // (and the tutor) got a 'group_message_received' notification, and student A did not.
  });
});
```

**Note for the implementer:** these three tests are stubs describing intent — fill them in by
copying the exact fixture setup from `api/test/messages.e2e-spec.ts` and
`api/test/group-sessions.e2e-spec.ts` respectively (signup/tutor-registration/booking-accept
or group-session-create/join), then assert on `GET /api/me/notifications` the same way Task 4
did.

- [ ] **Step 2: Run the tests to verify they fail**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/notifications.e2e-spec.ts
```
Expected: FAIL (once the stub tests above are filled in with real assertions).

- [ ] **Step 3: Wire `messages.module.ts` and `sendMessage`**

Add `NotificationsModule` to `messages.module.ts`'s `imports`. In `messages.service.ts`, add
`NotificationsService` to the constructor. At the end of `sendMessage`, after the message is
created and mapped, notify the other participant (looked up via the same
`booking_session.student_id`/`tutor_id` pair `assertParticipant` already fetches — fetch it
once and reuse, don't call `assertParticipant` twice):

```ts
async sendMessage(userId: string, sessionId: string, dto: SendMessageDto) {
  const uid = toBigId(userId);
  const sid = toBigId(sessionId, 'sessionId');
  const session = await this.prisma.booking_session.findUnique({
    where: { id: sid },
    select: { student_id: true, tutor_id: true },
  });
  if (!session) throw new NotFoundException('Session not found');
  if (session.student_id !== uid && session.tutor_id !== uid) {
    throw new ForbiddenException('You are not a participant in this session');
  }
  // ... existing body/attachment validation and message.create() unchanged ...

  const recipientId = session.student_id === uid ? session.tutor_id : session.student_id;
  await this.notifications.notify(
    recipientId.toString(),
    'message_received',
    'New message',
    body || 'Sent an attachment',
    { sessionId },
  );
  return this.mapMessage(message);
}
```

(This inlines what `assertParticipant` did so the session row — needed to find the recipient
— isn't fetched twice; `assertParticipant` itself can stay as-is for `listMessages`/
`uploadAttachment`, which don't need the recipient id.)

- [ ] **Step 4: Wire `group-sessions.module.ts`, `joinGroupSession`, `sendGroupMessage`**

Add `NotificationsModule` to `group-sessions.module.ts`'s `imports`. In
`group-sessions.service.ts`, add `NotificationsService` to the constructor.

At the end of `joinGroupSession` (after the transaction commits, before
`return this.getGroupSessionDetail(...)`), fetch the tutor id and notify:

```ts
const gs = await this.prisma.group_session.findUnique({ where: { id: gsId }, select: { tutor_id: true, title: true } });
await this.notifications.notify(
  gs!.tutor_id.toString(),
  'group_session_joined',
  'New participant',
  `A student joined "${gs!.title}".`,
  { groupSessionId: groupSessionId },
);
```

At the end of `sendGroupMessage`, notify every other participant AND the tutor except the
sender:

```ts
const gs = await this.prisma.group_session.findUnique({
  where: { id: gsId },
  select: {
    tutor_id: true,
    title: true,
    group_session_participant: { select: { student_id: true } },
  },
});
const recipients = new Set<string>();
if (gs!.tutor_id !== uid) recipients.add(gs!.tutor_id.toString());
for (const p of gs!.group_session_participant) {
  if (p.student_id !== uid) recipients.add(p.student_id.toString());
}
await this.notifications.notifyMany(
  [...recipients],
  'group_message_received',
  `New message in ${gs!.title}`,
  body || 'Sent an attachment',
  { groupSessionId },
);
```

- [ ] **Step 5: The group-session reminder sweep**

`api/src/group-sessions/group-session-reminder.service.ts`:

```ts
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

/**
 * ~1h-before reminders for group sessions (design doc: one-on-one bookings have no fixed
 * schedule to remind about, so this only applies to group_session). Guarded by
 * reminder_sent_at so a cron ticking every few minutes never re-notifies the same session.
 */
@Injectable()
export class GroupSessionReminderService {
  private readonly logger = new Logger(GroupSessionReminderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async runScheduled(): Promise<void> {
    const sent = await this.sendReminders();
    if (sent > 0) this.logger.log(`sent ${sent} group-session reminder(s)`);
  }

  /** Sessions starting in the next 55–65 minutes that haven't been reminded yet. The 10-minute
   *  window matches the 5-minute cron cadence with margin, so no session is skipped between
   *  ticks. */
  async sendReminders(): Promise<number> {
    const now = new Date();
    const windowStart = new Date(now.getTime() + 55 * 60_000);
    const windowEnd = new Date(now.getTime() + 65 * 60_000);
    const due = await this.prisma.group_session.findMany({
      where: {
        reminder_sent_at: null,
        scheduled_start_at: { gte: windowStart, lte: windowEnd },
      },
      select: {
        id: true,
        title: true,
        tutor_id: true,
        group_session_participant: { select: { student_id: true } },
      },
    });
    for (const gs of due) {
      const recipients = [gs.tutor_id.toString(), ...gs.group_session_participant.map((p) => p.student_id.toString())];
      await this.notifications.notifyMany(
        recipients,
        'group_session_reminder',
        'Session starting soon',
        `"${gs.title}" starts in about an hour.`,
        { groupSessionId: gs.id.toString() },
      );
      await this.prisma.group_session.update({
        where: { id: gs.id },
        data: { reminder_sent_at: new Date() },
      });
    }
    return due.length;
  }
}
```

Register it as a provider in `group-sessions.module.ts` (add to `providers`, alongside
`NotificationsModule` in `imports`).

- [ ] **Step 6: Rebuild and restart the API server**

```bash
cd api && npm run build
```
Stop any running `node dist/main.js` process, then start it again.

- [ ] **Step 7: Run the tests to verify they pass**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/notifications.e2e-spec.ts
```
Expected: PASS. Add a direct unit-style e2e check for the reminder sweep by seeding a group
session with `scheduled_start_at` ~60 minutes out (raw SQL insert, same pattern as
`group-sessions.e2e-spec.ts`), calling `sendReminders()` isn't reachable over HTTP — instead,
assert the behavior indirectly isn't practical for a cron-only method in an e2e suite; note in
a code comment that `GroupSessionReminderService.sendReminders()` should get a small dedicated
unit test (not e2e) in a future pass if reminder correctness needs tighter coverage. This gap
is acceptable for V1 given the method's straightforward query logic.

- [ ] **Step 8: Regression checks**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/messages.e2e-spec.ts test/group-sessions.e2e-spec.ts
```
Expected: PASS, no regressions.

- [ ] **Step 9: Commit**

```bash
git add api/src/messages api/src/group-sessions api/test/notifications.e2e-spec.ts
git commit -m "feat(api): notify on messages, group-session joins, group chat, and reminders"
```

---

### Task 6: Wire triggers — tutoring requests, reviews, subscriptions, verification (rows 10–16)

**Files:**
- Modify: `api/src/tutoring-requests/tutoring-requests.service.ts`
- Modify: `api/src/tutoring-requests/tutoring-requests.module.ts`
- Modify: `api/src/reviews/reviews.service.ts`
- Modify: `api/src/reviews/reviews.module.ts`
- Modify: `api/src/subscriptions/subscription-maintenance.service.ts`
- Modify: `api/src/subscriptions/subscriptions.module.ts`
- Modify: `api/src/admin/admin-verification.service.ts`
- Modify: `api/src/admin/admin.module.ts`
- Test: `api/test/notifications.e2e-spec.ts`

**Interfaces:**
- Consumes: `NotificationsService.notify()` (Task 2).

- [ ] **Step 1: Write the failing e2e tests**

Add to `api/test/notifications.e2e-spec.ts` (each following the exact fixture pattern its
sibling test file already uses — `tutoring-requests.e2e-spec.ts`, `tutors.e2e-spec.ts`
(reviews), and a DB-side `UPDATE`/direct manipulation for the subscription/verification
maintenance checks, matching how those existing test files already drive those states):

```ts
describe('Notifications — requests, reviews, subscriptions, verification (e2e)', () => {
  it('notifies only the requesting student on a new tutor interest (never other tutors)', () => {
    // Copy tutoring-requests.e2e-spec.ts's create-request + two-tutors-express-interest
    // fixture. Assert: the student's notifications contain exactly one 'request_interest' row
    // per interested tutor, naming only that tutor's own action — and that NEITHER tutor's
    // own notification list contains anything about the OTHER tutor's interest (the privacy
    // rule from the design doc / Global Constraints).
  });

  it('notifies the other party on a request-thread message', () => {
    // Copy the request-thread messaging fixture; assert the recipient (student or that
    // interest's tutor) got a 'request_message_received' notification.
  });

  it('notifies the reviewed party on a new review', () => {
    // Copy tutors.e2e-spec.ts's review-creation fixture (closed session, payment acks);
    // assert the review target got a 'review_received' notification.
  });

  it('notifies the tutor when their subscription enters grace or lapses', () => {
    // Drive SubscriptionMaintenanceService.processRenewals()/processGraceLapses() directly
    // (same pattern subscriptions.e2e-spec.ts / the maintenance controller's manual-trigger
    // endpoint already uses), then assert the tutor has 'subscription_grace' /
    // 'subscription_lapsed' notifications.
  });

  it('notifies the tutor when verification is approved or rejected', () => {
    // Call the admin verification approve/reject endpoints (staff auth) against a pending
    // tutor, then assert the tutor has a 'verification_approved' / 'verification_rejected'
    // notification.
  });
});
```

**Note for the implementer:** these are intent-stubs — fill in real fixtures/assertions from
the sibling e2e files named above before running. The privacy assertion in the first test is
the most important one in this task; do not skip it.

- [ ] **Step 2: Run the tests to verify they fail**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/notifications.e2e-spec.ts
```
Expected: FAIL once the stubs are filled in.

- [ ] **Step 3: Wire `tutoring-requests.service.ts`**

Add `NotificationsModule` to `tutoring-requests.module.ts`'s `imports`; add
`NotificationsService` to `TutoringRequestsService`'s constructor.

At the end of `expressInterest`'s **new-interest** path only (not the early-return "resuming an
existing interest" path — resuming isn't a new event, don't re-notify), notify the requesting
student:

```ts
const created = await this.prisma.request_interest.create({
  data: { request_id: rid, tutor_id: tid },
});
const tutor = await this.prisma.app_user.findUnique({ where: { id: tid }, select: { name: true } });
await this.notifications.notify(
  request.student_id.toString(),
  'request_interest',
  'A tutor is interested',
  `${tutor!.name} is interested in your request.`,
  { requestId: rid.toString(), interestId: created.id.toString() },
);
return { interestId: created.id.toString(), requestId: rid.toString() };
```

**Do not** mention any other tutor, interest count, or any detail beyond this one tutor's own
name/action — see Global Constraints.

At the end of `sendRequestMessage`, notify the other party on that specific interest thread.
`assertRequestMessageParticipant` already validates the caller is either the request's student
or that interest's tutor — fetch both ids once (student via the interest's parent request,
tutor via the interest row itself) and notify whichever one isn't the sender:

```ts
const interest = await this.prisma.request_interest.findUnique({
  where: { id: iid },
  select: { tutor_id: true, tutoring_request: { select: { student_id: true } } },
});
const recipientId = interest!.tutor_id === uid ? interest!.tutoring_request.student_id : interest!.tutor_id;
await this.notifications.notify(
  recipientId.toString(),
  'request_message_received',
  'New message',
  body || 'Sent an attachment',
  { interestId },
);
```

(Adjust the relation field name `tutoring_request` if Prisma introspected a different name for
`request_interest`'s FK back to `tutoring_request` — confirm via
`grep -n "model request_interest" -A 15 api/prisma/schema.prisma`.)

- [ ] **Step 4: Wire `reviews.service.ts`**

Add `NotificationsModule` to `reviews.module.ts`'s `imports`; add `NotificationsService` to
`ReviewsService`'s constructor. At the end of `createReview` (after the review + XP ledger
transaction), notify `targetId`:

```ts
await this.notifications.notify(
  targetId.toString(),
  'review_received',
  'New review',
  'You received a new review.',
  { sessionId: sid.toString() },
);
```

- [ ] **Step 5: Wire `subscription-maintenance.service.ts`**

Add `NotificationsModule` to `subscriptions.module.ts`'s `imports`; add
`NotificationsService` to `SubscriptionMaintenanceService`'s constructor. In
`processRenewals`, right after `await this.setStatus(sub.tutor_id, subscription_status.grace, ...)`:

```ts
await this.notifications.notify(
  sub.tutor_id.toString(),
  'subscription_grace',
  'Subscription renewal due',
  'Your subscription is now in its grace period — renew to stay listed.',
  undefined,
);
```

In `processGraceLapses`, inside the `for (const s of lapsed)` loop, right after
`await this.setStatus(s.tutor_id, subscription_status.expired, ...)`:

```ts
await this.notifications.notify(
  s.tutor_id.toString(),
  'subscription_lapsed',
  'Subscription lapsed',
  'Your subscription has lapsed and you are no longer listed in search.',
  undefined,
);
```

(The `expired`-via-`auto_renew=false` branch in `processRenewals` is a deliberate opt-out, not
a lapse — leave it un-notified; only the grace-period path and the actual lapse path notify.)

- [ ] **Step 6: Wire `admin-verification.service.ts`**

Add `NotificationsModule` to `admin.module.ts`'s `imports`; add `NotificationsService` to
`AdminVerificationService`'s constructor. At the end of `approve`:

```ts
await this.notifications.notify(
  tid.toString(),
  'verification_approved',
  'Verification approved',
  'Your tutor verification was approved — you are now listed in search.',
  undefined,
);
```

At the end of `reject`:

```ts
await this.notifications.notify(
  tid.toString(),
  'verification_rejected',
  'Verification rejected',
  reason ? `Your tutor verification was rejected: ${reason}` : 'Your tutor verification was rejected.',
  undefined,
);
```

- [ ] **Step 7: Rebuild and restart the API server**

```bash
cd api && npm run build
```
Stop any running `node dist/main.js` process, then start it again.

- [ ] **Step 8: Run the tests to verify they pass**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/notifications.e2e-spec.ts
```
Expected: PASS, including the privacy assertion.

- [ ] **Step 9: Full regression**

```bash
cd api && npx jest --config ./test/jest-e2e.json
```
Expected: PASS across the whole suite — this task touches the most existing services, so a
full run (not just the affected files) is warranted here.

- [ ] **Step 10: Commit**

```bash
git add api/src/tutoring-requests api/src/reviews api/src/subscriptions api/src/admin api/test/notifications.e2e-spec.ts
git commit -m "feat(api): notify on request interest/messages, reviews, subscription and verification status changes"
```

---

### Task 7: Flutter — API client + models

**Files:**
- Modify: `app/lib/core/models.dart`
- Modify: `app/lib/core/peer_api.dart`

**Interfaces:**
- Produces: `NotificationItem` model; `PeerApi.listNotifications({page})`,
  `.unreadNotificationCount()`, `.markNotificationRead(id)`, `.markAllNotificationsRead()`,
  `.registerDeviceToken(token, platform)`, `.unregisterDeviceToken(token)`.

- [ ] **Step 1: Add the model**

In `app/lib/core/models.dart`, following the existing model class conventions (a plain class
with a `fromJson` factory, matching e.g. how `MessageAttachment` or `TutorSummary` are shaped
in this file):

```dart
class NotificationItem {
  final String id;
  final String type;
  final String title;
  final String body;
  final Map<String, String>? data;
  final bool read;
  final DateTime createdAt;

  NotificationItem({
    required this.id,
    required this.type,
    required this.title,
    required this.body,
    required this.data,
    required this.read,
    required this.createdAt,
  });

  factory NotificationItem.fromJson(Map<String, dynamic> json) => NotificationItem(
        id: json['id'] as String,
        type: json['type'] as String,
        title: json['title'] as String,
        body: json['body'] as String,
        data: (json['data'] as Map<String, dynamic>?)?.map((k, v) => MapEntry(k, v.toString())),
        read: json['read'] as bool,
        createdAt: DateTime.parse(json['createdAt'] as String),
      );
}
```

- [ ] **Step 2: Add the API client methods**

In `app/lib/core/peer_api.dart`, following the existing named-method-wrapping-`ApiClient`
pattern (e.g. how the avatar methods wrap `_api.getBytes`/`_api.post`):

```dart
Future<Map<String, dynamic>> listNotifications({int page = 1}) async {
  final res = await _api.get('/me/notifications?page=$page');
  return res as Map<String, dynamic>;
}

Future<int> unreadNotificationCount() async {
  final res = await _api.get('/me/notifications/unread-count');
  return (res as Map<String, dynamic>)['count'] as int;
}

Future<void> markNotificationRead(String id) => _api.post('/me/notifications/$id/read');

Future<void> markAllNotificationsRead() => _api.post('/me/notifications/read-all');

Future<void> registerDeviceToken(String token, String platform) =>
    _api.post('/me/device-tokens', {'token': token, 'platform': platform});

Future<void> unregisterDeviceToken(String token) => _api.delete('/me/device-tokens/$token');
```

(Adjust the exact `ApiClient.get`/`.post`/`.delete` call shapes — return types, whether they
already JSON-decode — to match what's actually there; read `api_client.dart` first if the
signatures above don't compile as written. `listNotifications`'s raw map is intentional for
this task — Step 3 below is where callers parse `items`/`unreadCount` out of it.)

- [ ] **Step 3: Verify**

```bash
cd app && flutter analyze
```
Expected: no new errors (this task adds unused-but-compiling code; Task 8 consumes it).

- [ ] **Step 4: Commit**

```bash
git add app/lib/core/models.dart app/lib/core/peer_api.dart
git commit -m "feat(app): add notifications API client methods and model"
```

---

### Task 8: Flutter — bell/badge in AppShell + NotificationsScreen

**Files:**
- Modify: `app/lib/features/shell/app_shell.dart`
- Create: `app/lib/features/notifications/notifications_screen.dart`

**Interfaces:**
- Consumes: `PeerApi` methods from Task 7.

- [ ] **Step 1: The notifications screen**

`app/lib/features/notifications/notifications_screen.dart` — a simple list screen following
the existing screen conventions (`_api`, `build`, `createState`, `RefreshIndicator`-driven
list, matching e.g. `messages_screen.dart`'s structure): fetches `listNotifications()`, renders
each row (title, body, relative time, unread rows visually distinct e.g. bold/dot), tapping a
row calls `markNotificationRead(id)` then navigates using `data` (a `switch` on `type`/`data`
keys — `bookingId` → session detail route, `groupSessionId` → group session detail route,
`requestId`/`interestId` → request chat route — reuse whatever `go_router` route names those
screens already use elsewhere in the app, e.g. from `search_screen.dart`'s or
`messages_screen.dart`'s existing navigation calls to the same destinations). Include a
"mark all read" action in the `AppBar`.

- [ ] **Step 2: Bell + badge in `AppShell`**

In `app_shell.dart`'s `AppBar.actions` (alongside the existing role-switch widget), add a bell
`IconButton` with a small badge (a `Stack` + positioned dot/count, or a package already in
`pubspec.yaml` if one provides a badge widget — check `pubspec.yaml` first rather than adding a
new dependency for this). Add a 30-second `Timer.periodic` in `_AppShellState` (matching the
`Timer.periodic`/`dispose()` pattern already used in `session_chat_screen.dart`) that calls
`unreadNotificationCount()` and updates the badge; also refresh it in
`didChangeAppLifecycleState` when the app resumes (requires mixing in
`WidgetsBindingObserver` — not currently used at this level, so this is new plumbing, called
out explicitly per the design doc). Tapping the bell pushes `NotificationsScreen` and refreshes
the badge on return.

- [ ] **Step 3: Verify**

```bash
cd app && flutter analyze
```
Expected: no new errors.

- [ ] **Step 4: Manual pixel-verification**

Run the app (`flutter run`), confirm in both light and dark mode: the bell/badge renders and
updates, the notifications list renders, tapping a row marks it read and navigates correctly
for at least one of each destination type (booking, group session, request thread), and "mark
all read" clears the badge.

- [ ] **Step 5: Commit**

```bash
git add app/lib/features/notifications app/lib/features/shell/app_shell.dart
git commit -m "feat(app): add notifications screen and AppShell bell/badge"
```

---

### Task 9: Flutter — FCM integration (real push)

**Files:**
- Modify: `app/pubspec.yaml`
- Modify: `app/lib/auth/auth_service.dart` (register/unregister device token on login/logout)
- Create: `app/lib/core/push_service.dart`

**Interfaces:**
- Consumes: `PeerApi.registerDeviceToken`/`.unregisterDeviceToken` (Task 7).

**This task requires, before push actually delivers anything on a real device:** a Firebase
project created by the project owner, `google-services.json` placed at
`app/android/app/google-services.json`, and `FIREBASE_SERVICE_ACCOUNT_JSON` set in the API's
environment (Task 3). The code in this task compiles and runs without any of that — it just
won't receive real pushes until they're supplied.

- [ ] **Step 1: Add dependencies**

```bash
cd app && flutter pub add firebase_core firebase_messaging flutter_local_notifications
```

- [ ] **Step 2: `PushService`**

`app/lib/core/push_service.dart` — initializes `Firebase.initializeApp()`, requests
notification permission (`FirebaseMessaging.instance.requestPermission()`), exposes:
- `Future<void> registerForCurrentUser(PeerApi api)`: fetches the FCM token
  (`FirebaseMessaging.instance.getToken()`), calls `api.registerDeviceToken(token, platformString)`
  (platform via `Platform.isAndroid`/`Platform.isIOS`), and subscribes to
  `FirebaseMessaging.instance.onTokenRefresh` to re-register on change.
- `Future<void> unregister(PeerApi api)`: fetches the current token and calls
  `api.unregisterDeviceToken(token)`.
- Sets up `FirebaseMessaging.onMessage` to show a local notification via
  `flutter_local_notifications` (Android suppresses the system banner for foreground FCM
  messages by default — this is what makes them visible while the app is open) and
  `FirebaseMessaging.onMessageOpenedApp`/`getInitialMessage()` to deep-link using the
  message's `data` payload the same way a tapped row in `NotificationsScreen` does (Task 8) —
  factor the "given this `data` map, navigate somewhere" logic into one shared function both
  call, rather than duplicating the `switch`.

- [ ] **Step 3: Wire into auth lifecycle**

In `app/lib/auth/auth_service.dart`, call `PushService.registerForCurrentUser(api)` wherever
login/signup/session-restore currently completes successfully, and
`PushService.unregister(api)` wherever logout currently runs (read the existing login/logout
methods first to find the right insertion points — mirror how `avatar` or other post-login
setup, if any, is already sequenced there).

- [ ] **Step 4: Android manifest / initialization**

Confirm `app/android/app/build.gradle` has the Google Services plugin applied (required by
`firebase_core`) — if `google-services.json` isn't present yet (it won't be, until the owner
supplies one), the build will fail at Android build time; note this clearly if it happens
rather than trying to work around it by disabling the plugin, since the goal is for this to
"just work" the moment the file is dropped in.

- [ ] **Step 5: Verify**

```bash
cd app && flutter analyze
```
Expected: no new errors. A full `flutter build apk`/device run may fail without
`google-services.json` — that's expected and acceptable for this task; note it rather than
working around it.

- [ ] **Step 6: Commit**

```bash
git add app/pubspec.yaml app/pubspec.lock app/lib/core/push_service.dart app/lib/auth/auth_service.dart
git commit -m "feat(app): wire FCM device-token registration and foreground/background push handling"
```

---

### Task 10: Final whole-branch review

Per this project's established workflow lesson (`peertute-workflow` memory: per-task review
alone has twice missed real bugs — an async-map bug and a tutor-identity privacy leak — that
only surfaced in a final manual pass): don't consider this feature done when Task 9's commit
lands.

- [ ] **Step 1:** Full backend regression: `cd api && npx jest --config ./test/jest-e2e.json`
  — expect PASS across the whole suite, not just `notifications.e2e-spec.ts`.
- [ ] **Step 2:** Re-read the privacy-sensitive path (row 10, tutoring-request interest) end to
  end across Tasks 2 and 6 together — confirm no code path notifies a tutor about another
  tutor's interest, and no notification body for this event type includes another tutor's name
  or a count of competing interest.
- [ ] **Step 3:** Manual pixel-verification pass (light + dark mode) across the full flow: bell
  badge appearing/updating, opening the list, mark-read, mark-all-read, and deep-link
  navigation from at least one notification of each major category (booking, message, group
  session, review, subscription/verification if triggerable in dev).
- [ ] **Step 4:** Confirm the server boots cleanly with no `FIREBASE_SERVICE_ACCOUNT_JSON` set
  (falls back to `NoopPushProvider`) — this is the state the feature ships in until the owner
  supplies Firebase credentials.
- [ ] **Step 5:** Update `documentation/PROJECT_STATUS_2026-07-18.md` (or its current
  successor) to record notifications as shipped, and note the Firebase credential dependency
  as the one remaining manual step for live push.
