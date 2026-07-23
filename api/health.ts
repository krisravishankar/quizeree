import type { VercelRequest, VercelResponse } from '@vercel/node';

/**
 * Health check endpoint.
 *
 * Returns a small JSON payload confirming the API is reachable. No database
 * access here — persistence (Neon + Drizzle) arrives in issue #5.
 */
export default function handler(_req: VercelRequest, res: VercelResponse): void {
  res.status(200).json({ status: 'ok', time: new Date().toISOString() });
}
