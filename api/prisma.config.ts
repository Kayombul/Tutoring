import path from 'node:path';
import { defineConfig, env } from 'prisma/config';

// Load the repo-root .env into process.env (Node 22 built-in; zero-dependency) so the
// CLI picks up DATABASE_URL without a manual export. Ignored if the file is absent.
try {
  process.loadEnvFile(path.join(__dirname, '..', '.env'));
} catch {
  // .env optional (e.g. CI provides DATABASE_URL directly)
}

/**
 * Prisma 7 config. Connection URL lives here (not in schema.prisma) and is used by
 * the CLI for introspection (`prisma db pull`). We do NOT use Prisma Migrate — the
 * raw SQL migrations in ../db/migrations own the schema. DATABASE_URL comes from the
 * repo-root .env (exported into the shell, or set by the npm scripts).
 */
export default defineConfig({
  schema: path.join('prisma', 'schema.prisma'),
  datasource: {
    url: env('DATABASE_URL'),
  },
});
