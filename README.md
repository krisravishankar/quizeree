# Quizeree

An online collaborative quiz game — create a quiz room, share the room code with friends, and play together in real time.

> Quizeree is the revival and rebrand of the original **Quizzo** project.

## Project structure

| Folder | Description |
|---|---|
| `api` | Serverless API — Node + TypeScript on Vercel (`@vercel/node`), Neon Postgres via Drizzle ORM. A catch-all function (`api/[[...route]].ts`) ports the original .NET controllers, plus `api/health.ts` and `api/db-check.ts`. |
| `quizeree-spa-react` | Single-page app — Vite + React 18 + TypeScript 5. Calls the API same-origin under `/api/`. |

Both packages deploy together as a **single Vercel project** (see [Deploying to Vercel](#deploying-to-vercel)).

## Running locally

You need a Neon Postgres database. Create one at [neon.tech](https://neon.tech), then
copy its **pooled** connection string.

**API** (serverless functions)

```bash
cd api
npm install
cp .env.example .env   # then set DATABASE_URL to your Neon pooled connection string
npx vercel dev         # serves the functions locally (default: http://localhost:3000)
```

`DATABASE_URL` is read by `api/db/client.ts`. Never commit it — `.env` is gitignored.

The Drizzle schema lives in `api/db/schema.ts`; apply migrations with
`npm run db:generate` + `npm run db:migrate` (config in `api/drizzle.config.ts`).

**Frontend**

```bash
cd quizeree-spa-react
npm install
cp .env.example .env    # optional overrides; all values have defaults
npm run dev             # Vite dev server (default: http://localhost:5173)
```

The frontend calls the API through a relative `/api/` base, so no API URL needs
to be configured. In development, Vite proxies `/api` to the local functions
server (`VITE_API_PROXY_TARGET`, default `http://localhost:3000`); to point at a
different API base entirely, set `VITE_API_URL` (keep the trailing slash). See
`quizeree-spa-react/README.md` for the full list of env vars.

## Tests

The API ships Neon-backed tests that drive the real serverless handler end to
end (scoring, leaderboard, timer mode, and a full-lifecycle E2E for both timer
modes). With `DATABASE_URL` set in `api/.env`:

```bash
cd api
npm test
```

## Deploying to Vercel

The Vite SPA (`quizeree-spa-react/`) and the serverless API (`api/`) deploy together as a **single Vercel project** served from one origin, so the frontend can call the API with a relative `/api/` base in both dev and production.

### How it's wired (`vercel.json`)

The repo has two independent packages (the SPA in a subfolder, the API at the root — each with its own `package.json`), so the project uses Vercel's explicit `builds` configuration rather than zero-config:

- `@vercel/static-build` on `quizeree-spa-react/package.json` — runs the SPA's own `npm install` + `npm run build` and serves the `build/` output as static assets.
- `@vercel/node` on `api/*.ts` — bundles each top-level `api/*.ts` file (`[[...route]].ts`, `health.ts`, `db-check.ts`) as a serverless function, installing dependencies from `api/package.json`. Shared code under `api/db/` is imported and bundled automatically.

Routing:

```jsonc
"routes": [
  { "handle": "filesystem" },          // static assets + /api/* functions
  { "src": "/(.*)", "dest": "/index.html" }  // SPA fallback for client routes
]
```

`{ "handle": "filesystem" }` serves the built static files and the `/api/*` functions first; anything else falls through to `index.html`, so client-side routes (e.g. `/game/:id/:username`) survive a hard refresh. `/api/*` never hits the SPA fallback because the optional catch-all function `api/[[...route]].ts` matches all `/api/*` paths.

`.vercelignore` keeps the API test files (`api/*.test.ts`) and local-only tooling config (`api/drizzle.config.ts`) out of the deployment.

### Environment variables

Set these on the Vercel project (Settings → Environment Variables), for Production (and Preview/Development as needed):

| Variable | Value | Notes |
|---|---|---|
| `DATABASE_URL` | Neon **pooled** connection string | Required by the API (`api/db/client.ts`). Never commit it — it lives in `.env.local`, which is gitignored. |

### First-time setup

1. At [vercel.com/new](https://vercel.com/new), import the GitHub repo `krisravishankar/quizeree` and authorize the GitHub connection (one-time OAuth, repo owner only).
2. Leave the **Root Directory** as the repo root (`./`) — `vercel.json` drives the build; do not point it at `quizeree-spa-react/`.
3. Add the `DATABASE_URL` environment variable.
4. Deploy. Subsequent pushes to `master` deploy automatically; `npx vercel --prod` deploys from the CLI.
