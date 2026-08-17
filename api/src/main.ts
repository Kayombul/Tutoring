import { NestFactory } from '@nestjs/core';
import { isAutoApproveTutors, isBillingEnabled } from './common/feature-flags';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';

// Every id in the schema is BigInt. Teach JSON to serialise BigInt as a string so
// returning any entity id never throws "Do not know how to serialize a BigInt".
(BigInt.prototype as unknown as { toJSON: () => string }).toJSON = function () {
  return this.toString();
};

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // All routes under /api (the admin web app and Flutter app share this backend).
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  const config = app.get(ConfigService);
  // Outside production: allow any origin (admin app via Vite proxy, Flutter web dev server).
  // In production: the admin console is typically hosted on a different origin than this
  // API (e.g. a separate Vercel/Netlify/Railway static deploy) and needs an explicit
  // allowlist — CORS_ORIGINS is a comma-separated list of exact origins
  // (e.g. "https://console.peertute.app"). Left unset, production has no CORS handling at
  // all, which silently blocks any browser client on a different origin (the Flutter app
  // itself is unaffected either way, since native HTTP requests aren't subject to CORS).
  if (config.get<string>('NODE_ENV') !== 'production') {
    app.enableCors({ origin: true, credentials: true });
  } else {
    const allowedOrigins = (config.get<string>('CORS_ORIGINS') ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean);
    if (allowedOrigins.length > 0) {
      app.enableCors({ origin: allowedOrigins, credentials: true });
    }
  }

  // Shout about the temporary launch-window switches on every boot. They are meant to be
  // reverted in December 2026, and a silent security bypass is exactly the kind of thing that
  // survives a year because nobody was reminded it existed.
  if (isAutoApproveTutors(config)) {
    // eslint-disable-next-line no-console
    console.warn(
      '[PeerTute] AUTO_APPROVE_TUTORS=true — every new tutor is approved WITHOUT REVIEW. ' +
        'The "verified" badge currently means "registered", not "vetted". Revert in December.',
    );
  }
  if (!isBillingEnabled(config)) {
    // eslint-disable-next-line no-console
    console.warn(
      '[PeerTute] BILLING_ENABLED is not true — no trials expire, no subscriptions lapse, ' +
        'nothing is charged, and no plan can be bought. Turn on in December.',
    );
  }

  const port = config.get<number>('PORT') ?? 3000;
  // Bind explicitly to 0.0.0.0. Inside a container the default bind can resolve to loopback,
  // which leaves the process healthy but unreachable from the platform's router — the health
  // check then fails and the deploy rolls back with no error in the app's own logs.
  await app.listen(port, '0.0.0.0');
  // eslint-disable-next-line no-console
  console.log(`PeerTute API listening on http://localhost:${port}/api`);
}
void bootstrap();
