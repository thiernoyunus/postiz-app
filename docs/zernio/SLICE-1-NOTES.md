# Slice 1 notes

**Status:** done — `http://localhost:4200/launches` loads with the live Instagram
channel **Thierno Y Diallo** / `yunusdiallo_` (avatar from Zernio), plus the
connected YouTube channel. No frontend changes.

Verification screenshot: `docs/zernio/launches-slice1.png`.

## What was implemented

New app: `apps/zernio-api/` (Hono on Cloudflare Workers via Wrangler).

| Area | Behavior |
|---|---|
| Auth | Single user from env (`AUTH_EMAIL` / `AUTH_PASSWORD`). HMAC-SHA256 cookie via Web Crypto. `POST /auth/login` sets `auth` cookie + `auth` + `reload` response headers. `GET /auth/can-register` → `{ register: false }`. |
| `GET /user/self` | Exact required fields; `tier: 'ULTIMATE'`, `role: 'SUPERADMIN'`, `isLifetime: true`. |
| `GET /integrations/list` | Live `GET https://zernio.com/api/v1/accounts` → `{ integrations: [...] }` using `ZERNIO_TO_POSTIZ`. Skips unmapped platforms. |
| `GET /integrations` | Provider catalog filtered to `POSTIZ_TO_ZERNIO` keys. |
| `GET /posts` / `/posts/list` | Empty minified payloads via `@gitroom/helpers/utils/posts.list.minify`. |
| Platform map | Imports `@gitroom/helpers/zernio/platform.map` (path alias in `tsconfig.json`). |

## What was stubbed (and why)

Everything else the launches **shell** still requests, so SWR / layout does not throw.
Each stub is marked `// ponytail:` in `apps/zernio-api/src/index.ts`.

Notable stubs:

- **OAuth connect** (`/integrations/social/:integration`) → `{ err: true }` — channels already exist in Zernio for slice 1.
- **Post create / schedule / validate** — empty success shapes; real Zernio publish is a later slice.
- **Sets / signatures / tags / notifications / media / team / shortlink** — empty LOCAL defaults (no D1 yet).
- **Billing / announcements / third-party / impersonate / chatbase** — DROP bucket empties.
- **CopilotKit** (`POST /copilot/chat`) — empty 200 body (not a stream). UI chrome still mounts CopilotKit; chat is non-functional.

## Exact commands (frontend + worker)

From repo root, with `.env` containing `ZERNIO_API_KEY` (and the slice-1 local keys
appended on first run — see below):

```bash
# Terminal 1 — Worker on :3000
pnpm --filter zernio-api run dev

# Terminal 2 — Next.js frontend on :4200
pnpm --filter postiz-frontend run dev
```

Then open `http://localhost:4200/auth/login` and sign in with:

- email: `admin@local.test`
- password: `admin`

(override via `AUTH_EMAIL` / `AUTH_PASSWORD` in `.env` and `apps/zernio-api/.dev.vars`).

Live API smoke (no secrets printed):

```bash
curl -sS http://127.0.0.1:3000/auth/can-register
curl -sS -D - -o /dev/null -X POST http://127.0.0.1:3000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@local.test","password":"admin","provider":"LOCAL"}'
# use the `auth` response header:
curl -sS http://127.0.0.1:3000/integrations/list -H "auth: <token>"
```

## Env / secrets

- Root `.env` already had `ZERNIO_API_KEY`, `ZERNIO_BASE_URL`, `HIDDEN_PROVIDERS`.
- Slice 1 appended local-only keys (still gitignored): `FRONTEND_URL`,
  `NEXT_PUBLIC_BACKEND_URL`, `BACKEND_INTERNAL_URL`, `NOT_SECURED`, `IS_GENERAL`,
  `DISABLE_REGISTRATION`, `JWT_SECRET`, `AUTH_EMAIL`, `AUTH_PASSWORD`,
  `STORAGE_PROVIDER`, `NX_ADD_PLUGINS`.
- Worker secrets for `wrangler dev` live in `apps/zernio-api/.dev.vars` (gitignored):
  `ZERNIO_API_KEY`, `ZERNIO_BASE_URL`, `JWT_SECRET`, `AUTH_EMAIL`, `AUTH_PASSWORD`,
  `FRONTEND_URL`. `wrangler.toml` only keeps non-secret `FRONTEND_URL` as a default var.
- **Never commit** `.env` or `.dev.vars`. The API key and login password are only read
  from env / `.dev.vars`.


## Blockers

None for the slice-1 done criteria.

## Out of scope (intentionally untouched)

- `apps/frontend/**` — zero edits.
- `apps/backend` / `apps/orchestrator` — still present; strip in a later commit.
- No git commit / push (per request).
