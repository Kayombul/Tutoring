import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

/**
 * Thin wrapper around the generated Prisma client. Prisma is queries-only here —
 * the schema is owned by the raw SQL migrations in db/migrations.
 *
 * Prisma 7 connects through a driver adapter rather than a bundled engine: we build
 * a pg (node-postgres) adapter from the DATABASE_URL in ConfigService (the repo-root
 * .env), so the app has no dependency on a Prisma-specific env file at runtime.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor(config: ConfigService) {
    const connectionString = config.get<string>('DATABASE_URL');
    // Pin the session timezone to UTC. The DB cluster may default to a local zone
    // (e.g. Africa/Johannesburg); without this the pg driver adapter parses timestamptz
    // values as if the local rendering were UTC, skewing every read by the offset.
    const adapter = new PrismaPg({ connectionString, options: '-c timezone=UTC' });
    super({ adapter });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
