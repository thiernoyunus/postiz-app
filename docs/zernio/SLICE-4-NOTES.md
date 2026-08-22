# Slice 4 notes

**Status:** done — `GET /analytics/:integration` and `GET /analytics/post/:postId`
return live Zernio data shaped for the existing frontend charts. No frontend
changes. Orphaned `/analytics` and `/analytics/trending` stay empty stubs.

## What was broken (user-facing)

The Analytics page and the post Statistics modal always looked empty. The
worker answered both routes with `[]`, so channel charts never drew and post
stats never appeared — even though Zernio already had follower history and
post metrics for the connected Instagram and YouTube accounts.

## What changed

| Route | Behavior |
|---|---|
| `GET /analytics/:integration?date=N` | Live channel metrics for that Zernio account id (N = days, capped at 89) |
| `GET /analytics/post/:postId?date=N` | Live per-post metrics (calendar post id **or** Zernio post `_id`) |
| `GET /analytics` | Still `[]` (orphaned GitHub stars UI) |
| `GET /analytics/trending` | Still `[]` (orphaned) |

New file:

- `apps/zernio-api/src/analytics.ts` — Zernio fetch + mapping to the Postiz chart shape
- `apps/zernio-api/src/index.ts` — wired the two live routes (orphaned stubs kept first)

## Frontend shape matched (do not invent)

Both consumers expect an **array** of:

```ts
{
  label: string;
  data: Array<{ total: number; date: string }>; // MUST be an array
  percentageChange?: number;
  average?: boolean;
}
```

| Consumer | Calls | Reads |
|---|---|---|
| `platform-analytics/render.analytics.tsx` | `GET /analytics/${integration.id}?date=${date}` | `data.map`, `data.length === 0`, `item.data.length`, `item.data.reduce`, `item.average`, `item.percentageChange`, `item.label` |
| `launches/statistics.tsx` | `GET /analytics/post/${postId}?date=${dateRange}` | `Array.isArray`, `analyticsData.missing`, `analyticsData.map`, `p.data.reduce`, `p.average`, `p.label` |
| `analytics/chart-social.tsx` | (via parents) | `data.length`, `data.map` → `row.date` / `row.total` |

Post-only special case from Nest: `{ missing: true }` when `releaseId === 'missing'`
(opens the “connect post” UI). Empty data is always `[]`, never a scalar.

Calendar `post.id` is the Zernio **platform entry** `_id` (minified as `i`);
`group` is the Zernio post `_id`. Resolver accepts platform `_id`, post `_id`,
or `${postId}_${accountId}`.

## Zernio analytics contract discovered

Docs index: https://docs.zernio.com/llms.txt  
Base URL: `ZERNIO_BASE_URL` (`https://zernio.com/api/v1`). Auth: Bearer API key
from `.dev.vars` (never committed/printed).

Discovery method: call with missing/invalid fields and read the error
(`missing_required_field`, `invalid_field_value`, valid-enum messages).

### Channel (account) endpoints used

| Platform | Path | Params | Notes |
|---|---|---|---|
| Instagram | `GET /analytics/instagram/follower-history` | `accountId`, `since`, `until`, `metricType=time_series` | Daily `follower_count` / gained / lost |
| Instagram | `GET /analytics/instagram/account-insights` | `accountId`, `since`, `until`, optional `metricType`, `metrics` | Default `total_value`: reach, views, accounts_engaged, total_interactions. `reach` also supports `metricType=time_series`. `views` / `accounts_engaged` / `total_interactions` **reject** `time_series`. |
| YouTube | `GET /analytics/youtube/channel-insights` | `accountId`, `since`, `until`, `metricType=time_series` | Daily views, estimatedMinutesWatched, subscribersGained, subscribersLost |
| Any | `GET /accounts/follower-stats?accountId=` | optional filter | Absolute follower history + `currentFollowers` (used as generic fallback) |

Date params that work: **`since` / `until`** (`YYYY-MM-DD`).  
`startDate` / `endDate` / `days` / `period` are ignored or unused on these routes.  
Invalid `since`/`until` → `400 Invalid ISO date`.

### Post endpoints used

| Path | Behavior |
|---|---|
| `GET /analytics?postId=<zernioPostId>` | Lifetime metrics object. May return **202** while `syncStatus: pending` (body still JSON; `fetch` treats 202 as ok). |
| `GET /analytics/post-timeline?postId=` | Daily cumulative timeline (available; Nest-style UI wants single points, so not used for the card totals) |
| `GET /analytics?accountId=` | Paginated post list with overview (used only for discovery) |

Sample post analytics fields: `impressions`, `reach`, `likes`, `comments`,
`shares`, `saves`, `clicks`, `views`, `follows`, `engagementRate`,
`igReelsAvgWatchTime`, `lastUpdated`, …

### Mapping we ship

**Instagram channel → chart series**

| Label | Source |
|---|---|
| Follower Count | follower-history `follower_count.values[]` |
| Reach | account-insights `metrics=reach&metricType=time_series` |
| Views | account-insights total_value (single point) |
| Accounts Engaged | account-insights total_value (single point) |
| Total Interactions | account-insights total_value (single point) |

**YouTube channel → chart series**

| Label | Source |
|---|---|
| Views | channel-insights time_series |
| Estimated Minutes Watched | channel-insights time_series |
| Subscribers Gained | channel-insights time_series |
| Subscribers Lost | channel-insights time_series |

**Post → chart series** (single-point per metric, date = `publishedAt` day)

Views, Reach, Likes, Comments, Shares, Saves, Impressions — zeros skipped for
secondary metrics (impressions/reach/shares/saves) so YouTube does not show
empty Reach cards. Views/Likes/Comments kept even at 0.

## Not available (honest empty / omitted)

| Metric Nest had | Why missing here |
|---|---|
| IG channel Likes / Comments / Shares / Saves / Replies (daily or total from Graph) | Zernio account-insights does not return these keys |
| YT Average View Duration / Average View Percentage (`average: true`) | Not on `/analytics/youtube/channel-insights` |
| YT channel Likes | Not on channel-insights (post-level likes exist) |
| YT Favorites | Not in Zernio post analytics object |
| Story post metrics for the two calendar posts | `GET /analytics?postId=` returns 202 + all zeros, `syncStatus: pending`, empty timeline — Instagram story insights not populated yet |
| Demographics / retention / best-times / content-decay | Exist in Zernio docs; frontend has no fields for them on these routes |

When Zernio cannot supply a series, we return `[]` or omit that card — never a
number where an array is expected, never fabricated counts.

## Real sample values (live accounts, 2026-08-22)

Follower totals from `GET /accounts/follower-stats`:

| Account | Platform | `currentFollowers` | growth | growth % |
|---|---|---|---|---|
| `6a30a0325f7d1751abcc40a2` | instagram (`yunusdiallo_`) | **3252** | 74 | 2.33 |
| `6a3098985f7d1751abcc0470` | youtube (`aiwithyunus`) | **645** | 399 | 162.2 |

Worker `GET /analytics/:id?date=30` (via auth cookie):

**Instagram**

- Follower Count: 31 points, `2026-07-23` **3185** → `2026-08-22` **3252**
- Reach (sum of daily): **14255**
- Views (period total): **20621**
- Accounts Engaged: **1046**
- Total Interactions: **2547**

**YouTube**

- Views (sum): **6175**
- Estimated Minutes Watched (sum): **10103**
- Subscribers Gained (sum): **189**
- Subscribers Lost (sum): **16**

Worker `GET /analytics/post/6a77aa46d0fe733d1a5b8ca4` (external IG reel, real numbers):

- Views **898**, Reach **631**, Likes **27**, Comments **14**, Shares **4**, Saves **10**, Impressions **898**

Worker `GET /analytics/post/6a77922fd0fe733d1a576f2e` (external YT video):

- Views **621**, Likes **31**, Comments **13**

Calendar story posts (`6a8a268924b6938f28df289e` / group `6a8a268924b6938f28df289c`)
→ `[]` while Zernio sync is pending (not fabricated).

## Safety / baseline

- **Read-only** analytics calls only. No publish, no `publishNow`, no creates.
- Zernio `GET /posts` baseline after work: **exactly 2** published posts  
  `6a8a268924b6938f28df289c`, `6a401859dd8a69d2e70ca852` (June + Aug 22).
- Did not touch media library rows (`_.jpeg`, `_.webp`).

## How verified (curl — no screenshots)

Worker `:3000` and frontend `:4200` were already running under the preview
manager; **not** killed. Hot-reload picked up the new module (no restart).

```bash
# login (token from auth response header — not printed here)
curl -sS -D - -X POST http://127.0.0.1:3000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"<AUTH_EMAIL>","password":"<AUTH_PASSWORD>","provider":"LOCAL"}'

curl -sS -H "auth: <token>" \
  "http://127.0.0.1:3000/analytics/6a30a0325f7d1751abcc40a2?date=30"
# → 5 series, Follower Count last total 3252

curl -sS -H "auth: <token>" \
  "http://127.0.0.1:3000/analytics/6a3098985f7d1751abcc0470?date=30"
# → 4 series, Views sum 6175

curl -sS -H "auth: <token>" \
  "http://127.0.0.1:3000/analytics/post/6a77aa46d0fe733d1a5b8ca4?date=7"
# → Views 898, Reach 631, …

curl -sS -H "auth: <token>" \
  "http://127.0.0.1:3000/analytics/post/6a8a268924b6938f28df289e?date=7"
# → []

curl -sS -H "auth: <token>" http://127.0.0.1:3000/analytics          # []
curl -sS -H "auth: <token>" http://127.0.0.1:3000/analytics/trending # []
```

`pnpm --filter zernio-api run typecheck` passes.  
Worker health `200`, frontend `:4200` still `307`.

## Env

Same as slices 1–3: `ZERNIO_API_KEY` / `ZERNIO_BASE_URL` in root `.env` and
`apps/zernio-api/.dev.vars`. Never committed or printed.

## Out of scope

- `apps/frontend/**` — zero edits.
- No git commit / push.
- No worker/frontend process kill.
- Demographics, retention, best-time, inbox analytics — not wired (UI does not
  ask for them on these two routes).
