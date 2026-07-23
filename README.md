# Quizeree

An online collaborative quiz game — create a quiz room, share the room code with friends, and play together in real time.

> Quizeree is the revival and rebrand of the original **Quizzo** project.

## Project structure

| Folder | Description |
|---|---|
| `Quizeree.Web.Api` | ASP.NET Core Web API (Entity Framework Core, SQL Server / MySQL / SQLite) |
| `quizeree-spa-react` | React + TypeScript single-page app (Create React App) |

## Running locally

**API**

```bash
cd Quizeree.Web.Api/Quizeree.Api
dotnet ef database update
dotnet run
```

**Frontend**

```bash
cd quizeree-spa-react
npm install
npm start
```

Point the frontend at your local API by switching `apiUrl` in `quizeree-spa-react/src/environments/environment.dev.ts`.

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

`.vercelignore` keeps the `.NET` project, the API test files (`api/*.test.ts`), and local-only tooling config (`api/drizzle.config.ts`) out of the deployment.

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
