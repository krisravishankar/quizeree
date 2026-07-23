import type { VercelRequest, VercelResponse } from '@vercel/node';
import { sql } from 'drizzle-orm';
import { db } from './db/client.js';

/**
 * Database health check.
 *
 * Performs a real Drizzle round-trip (`select 1`) against Neon and reports
 * reachability. Returns 200 when the database answers, 503 otherwise.
 */
export default async function handler(
  _req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  const time = new Date().toISOString();
  try {
    const result = await db.execute(sql`select 1 as ok`);
    const ok = result.rows[0]?.ok === 1;
    res.status(200).json({ status: 'ok', db: ok ? 'reachable' : 'unexpected', time });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown error';
    res.status(503).json({ status: 'degraded', db: 'unreachable', error: message, time });
  }
}
