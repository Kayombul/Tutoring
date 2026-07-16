import { NestFactory } from '@nestjs/core';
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
  // Allow browser clients (admin app via Vite proxy, Flutter web dev server) to call the
  // API cross-origin outside production. Lock this to known origins for a real deployment.
  if (config.get<string>('NODE_ENV') !== 'production') {
    app.enableCors({ origin: true, credentials: true });
  }

  const port = config.get<number>('PORT') ?? 3000;
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`PeerTute API listening on http://localhost:${port}/api`);
}
void bootstrap();
