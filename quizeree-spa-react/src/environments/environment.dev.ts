// API base URL.
//
// Defaults to a same-origin relative "/api/" path. In production the Node API
// is served same-origin under /api (on Vercel); in local dev the Vite dev
// server proxies /api to the local functions server (see vite.config.ts).
//
// Override via the VITE_API_URL env var (see .env.example). Keep the trailing
// slash so callers like `${config.apiUrl}quizrooms` resolve correctly.
export const config = {
    apiUrl: (import.meta.env.VITE_API_URL ?? '/api/'),
    questionTime: Number(import.meta.env.VITE_QUESTION_TIME ?? 15),
}
