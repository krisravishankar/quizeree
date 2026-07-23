# Quizeree SPA (React + Vite)

The Quizeree single-page app, built with Vite, React 18 and TypeScript 5.

## Available Scripts

Run these from the `quizeree-spa-react` directory:

### `npm run dev`

Runs the app in development mode (alias: `npm start`). Open the URL Vite prints
(defaults to [http://localhost:5173](http://localhost:5173)) to view it. The
page hot-reloads on edits.

### `npm run build`

Type-checks (`tsc`) and builds the production bundle into the `build` folder.

### `npm run preview`

Serves the production build locally for a final check.

### `npm run lint`

Runs ESLint over the `src` tree.

## API configuration

The app talks to the Node API through a base URL. **You no longer edit
`src/environments/environment.dev.ts` by hand** — the base URL is resolved from
the environment:

```
config.apiUrl = import.meta.env.VITE_API_URL ?? '/api/'
```

By default it uses a **same-origin relative `/api/`** path:

- **Production:** the Node API is served same-origin under `/api` (on Vercel),
  so no configuration is needed.
- **Local development:** the Vite dev server proxies `/api` to a local functions
  dev server. See `vite.config.ts` (`server.proxy`).

To point at a different API base, set `VITE_API_URL` (keep the trailing slash).

### Local dev proxy assumption

`vite.config.ts` assumes the local functions dev server (for example
`vercel dev`) is reachable at **`http://localhost:3000`**. Because that port is
taken by the functions server, the Vite dev server itself defaults to **5173**.

Override either via environment variables if your setup differs:

| Variable                 | Purpose                              | Default                 |
| ------------------------ | ------------------------------------ | ----------------------- |
| `VITE_API_URL`           | API base URL (keep trailing slash)   | `/api/`                 |
| `VITE_QUESTION_TIME`     | Seconds per question                 | `15`                    |
| `VITE_API_PROXY_TARGET`  | Dev proxy target for `/api`          | `http://localhost:3000` |
| `VITE_DEV_PORT`          | Vite dev server port                 | `5173`                  |

Copy `.env.example` to `.env` (or `.env.local`) to set any of these. All are
optional, and real `.env` files are gitignored — never commit them.

## Learn More

- [Vite documentation](https://vitejs.dev/)
- [React documentation](https://react.dev/)
