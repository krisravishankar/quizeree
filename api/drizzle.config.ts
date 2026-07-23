import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

/**
 * drizzle-kit configuration.
 *
 * `DATABASE_URL` is loaded from `api/.env` (gitignored) via dotenv so that
 * `db:generate` and `db:migrate` never require the secret to be hardcoded.
 */
const url = process.env.DATABASE_URL;

if (!url) {
  throw new Error(
    'DATABASE_URL is not set. Copy the Neon connection string into api/.env',
  );
}

export default defineConfig({
  schema: './db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: { url },
});
