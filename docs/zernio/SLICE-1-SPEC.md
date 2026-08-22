# Slice 1 — Boot the Postiz UI on a Zernio-backed Cloudflare Worker

**Goal:** run the unmodified Postiz frontend against a new Cloudflare Workers
backend and see the real Instagram account (`yunusdiallo_`) appear as a channel
on the launches page. Nothing else has to work yet.

## Fixed decisions (do not redesign these)

| Decision | Value | Why |
|---|---|---|
| Framework | **Hono** on Cloudflare Workers | Workers-native, tiny, no Node deps |
| Location | `apps/zernio-api/` | new app in the monorepo; frontend untouched |
| Frontend | **Zero changes** to `apps/frontend` | the whole point of the fork |
| Auth (slice 1) | single user from env, HMAC-signed cookie via Web Crypto | no DB needed yet |
| Database | **none in slice 1** | D1 arrives when we need drafts |
| Post minifying | import `minifyPosts`/`minifyPostsList` from `@gitroom/helpers/utils/posts.list.minify` | contract cannot drift |
| Platform mapping | import from `@gitroom/helpers/zernio/platform.map` | single source of truth |
| Zernio key | Worker env `ZERNIO_API_KEY`, server-side only | never reaches the browser |

## Zernio API facts (verified live)

- Base `https://zernio.com/api/v1`, header `Authorization: Bearer <key>`
- `GET /accounts` → `{ accounts: [{ _id, platform, displayName, isActive,
  enabled, followersCount, metadata.profileData.{username,displayName,profilePicture} }] }`
- `GET /profiles` → `{ profiles: [{ _id, name, isDefault, accountUsernames }] }`
- `GET /posts` → `{ posts: [{ _id, content, mediaItems[], platforms[{platform, accountId{...}}], ... }] }`
- Platform slugs differ from Postiz identifiers — always go through the map
  (e.g. Postiz `x` ↔ Zernio `twitter`, Postiz `gmb` ↔ Zernio `googlebusiness`).

## Contracts that MUST be exact

Read `docs/zernio/ENDPOINT-INVENTORY.md` "Critical non-obvious response
contracts" first. The ones slice 1 depends on:

1. `GET /user/self` — app shell will not render without every field:
   `id, email, orgId, tier, role, totalChannels, publicApi, admin,
   impersonate, allowTrial, isTrailing, isLifetime, streakSince`.
   Return `tier: 'ULTIMATE'`, `role: 'SUPERADMIN'`, `isLifetime: true` so all
   billing gates are satisfied on a self-host.
2. `GET /integrations/list` — must be `{ integrations: [...] }`, NOT a bare array.
   Build each entry from a Zernio account:
   `id` = Zernio `_id`, `internalId` = same, `name` = `displayName`,
   `identifier` = ZERNIO_TO_POSTIZ[platform], `picture` = profilePicture,
   `disabled` = `!enabled`, `inBetweenSteps: false`, `refreshNeeded: false`,
   `display` = username, `time: [{time:0}]`, `customer: null`,
   `additionalSettings: '[]'`, `changeProfilePicture/changeNickName: false`.
   **Skip any Zernio account whose platform is not in the map.**
3. `GET /posts` (calendar) — return minified empty `{ p: [] }` via the shared
   minifier. Do not hand-write the short keys.
4. `GET /integrations` — provider catalog, filtered to `POSTIZ_TO_ZERNIO` keys.

## Auth transport

Middleware `apps/frontend/src/proxy.ts` only checks that an `auth` cookie
exists. The backend must validate it. On `POST /auth/login` success set the
`auth` cookie AND return the `auth` response header plus a `reload` header
(see the response-header table in the inventory). `GET /auth/can-register`
returns `{ register: false }`.

## Method

1. Build the Worker with the endpoints above.
2. Run frontend (`:4200`) against the Worker (`:3000`) with
   `NEXT_PUBLIC_BACKEND_URL` / `BACKEND_INTERNAL_URL` pointing at it.
3. **Iterate**: load the app, watch the Worker log for 404s, implement or stub
   each missing route until the launches page renders with the Instagram
   channel. Stub DROP-bucket routes with empty/benign values so SWR does not throw.
4. Every stub gets a `// ponytail:` comment naming what it fakes.

## Done when

`pnpm dev` equivalent runs, `http://localhost:4200/launches` loads without a
crash, and the Instagram channel `yunusdiallo_` (with its avatar) is listed,
sourced live from Zernio.
