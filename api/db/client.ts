import { neon } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-http';
import * as schema from './schema.js';

/**
 * Drizzle client backed by the Neon serverless HTTP driver.
 *
 * The HTTP driver issues one-shot queries over `fetch`, so there is no
 * long-lived connection pool to leak between serverless invocations — the
 * right fit for Vercel functions.
 */
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error(
    'DATABASE_URL is not set. Provide the Neon connection string via the environment.',
  );
}

const sql = neon(databaseUrl);

export const db = drizzle(sql, { schema });
