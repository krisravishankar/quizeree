# Database (Neon Postgres + Drizzle ORM)

The schema lives in [`schema.ts`](./schema.ts) and the query client in
[`client.ts`](./client.ts). The client uses the Neon serverless **HTTP**
driver (`@neondatabase/serverless` + `drizzle-orm/neon-http`), which issues
one-shot queries over `fetch` — no long-lived pool, safe for Vercel functions.

## Environment

`DATABASE_URL` (the pooled Neon connection string) is read from `api/.env`
(gitignored). Copy your Neon URL there — never commit it:

```
DATABASE_URL=postgres://...
```

## Generating & applying migrations

From the `api/` directory:

```bash
npm run db:generate   # drizzle-kit generate -> writes SQL to ./drizzle
npm run db:migrate    # drizzle-kit migrate  -> applies pending migrations to Neon
```

`db:generate` diffs `schema.ts` against the existing migration history and
emits a new SQL file under [`../drizzle/`](../drizzle). `db:migrate` connects
using `DATABASE_URL` from `drizzle.config.ts` and applies anything pending.

## Health check

`api/db-check.ts` performs a live `select 1` round-trip and returns 200 when
the database is reachable (503 otherwise).

## Tables

`quiz_rooms`, `questions`, `answers`, `participants`, `responses`. Every table
carries audit columns (`created_on_utc`, `last_updated_on_utc`). `quiz_rooms`
also carries timer-mode columns (`timer_mode`, `question_duration_seconds`,
`current_question_index`, `current_question_started_at_utc`) for issue #6.
