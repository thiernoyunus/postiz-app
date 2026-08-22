# Slice 5 notes

**Status:** done — four YouTube analytics panels on the per-channel analytics
page, backed by live Zernio reads. Frontend edits are additive. No publish /
create / delete. Account still at exactly **2** posts.

## What the user gets

Below the existing YouTube metric cards, four new panels appear:

| Panel | Chart | Why this chart |
|---|---|---|
| Audience age | Horizontal bar | 5 ordered buckets with room for labels |
| Audience gender | Single 100% stacked horizontal bar | Two values that sum to ~100% |
| Top countries | Horizontal bar, top 10 desc | Ranking of absolute viewer counts |
| Posting frequency vs engagement | Vertical bar | Discrete categories (1/wk, 2/wk, 3/wk) — not a continuum |
| Content decay | Line / area (`ChartSocial`) | Cumulative % of final views over 7 time buckets |
| Audience retention | Line (`ChartSocial` with `raw`) | Full 100-point curve — **not** bucketed down to 7 |

Instagram is unchanged: these panels only render when
`integration.identifier === 'youtube'`, and the worker helpers refuse
non-YouTube account ids (empty arrays).

## Worker routes added

All under `apps/zernio-api` (specific paths registered **before**
`GET /analytics/:integration`):

| Route | Returns |
|---|---|
| `GET /analytics/:integration/demographics?date=N` | `{ age:[], gender:[], country:[] }` |
| `GET /analytics/:integration/frequency?date=N` | `{ frequency:[] }` |
| `GET /analytics/:integration/decay?date=N` | `{ buckets:[] }` |
| `GET /analytics/:integration/videos` | `{ videos:[{ videoId, title }] }` |
| `GET /analytics/:integration/retention?videoId=` | `{ title, durationSeconds, hasAnalyticsScope, curve:[] }` |

Every list field is **always an array**. Empty / wrong platform / missing
`videoId` → well-formed empties, never a scalar where the UI calls `.map()`.

Helpers live in `apps/zernio-api/src/analytics.ts` (slice-5 block at bottom),
following the same `zernioFetch` + `ZernioHttpError → empty` pattern as slice 4.

## Frontend files (additive)

| File | Role |
|---|---|
| `apps/frontend/src/components/analytics/chart-bar.tsx` | **One** new chart.js bar component (horizontal / vertical / stacked) |
| `apps/frontend/src/components/analytics/chart-social.tsx` | Added optional `raw` prop to skip the 7-bucket merge |
| `apps/frontend/src/components/platform-analytics/youtube-analytics-panels.tsx` | Panels + separate SWR hooks per endpoint |
| `apps/frontend/src/components/platform-analytics/render.analytics.tsx` | Renders `YoutubeAnalyticsPanels` under existing cards |

No new charting library. `chart.js/auto` was already a dependency.

### Correctness details that matter on screen

- **`weeks_count` is on the posting-frequency bar labels** (`1/wk · 7 weeks`,
  `2/wk · 1 week`, …). Two of the three categories rest on a single week; a bare
  bar would overstate them.
- Engagement rate is shown as Zernio returned it — never averaged again.
- Country list is sorted descending and capped at 10 in the worker.
- Decay buckets are sorted by `bucketOrder`. Y values are `% of final views`.
- Retention maps `audienceWatchRatio` → percent and passes `raw` so all
  **100** points stay intact.
- Video picker uses `GET …/videos` (external YouTube posts), because those
  videos never appear on the calendar.

## Real values verified (live YouTube `6a3098985f7d1751abcc0470`, 2026-08-22)

Via worker with auth header (read-only):

**Demographics** `?date=90`

- Age: 13-17 **2.8** / 18-24 **11.7** / 25-34 **59.5** / 35-44 **23.5** / 45-54 **2.6**
- Gender: male **93.3** / female **6.8**
- Country top 5: US **1619**, GB **731**, IN **342**, EG **310**, SA **99**
  (then IQ 82, UZ 70, NG 62, RU 62, MA 57 — 10 total)

**Posting frequency** `?date=90`

| posts/wk | avg engagement rate | weeks_count |
|---|---|---|
| 1 | **7.71%** | **7** |
| 2 | **7.90%** | **1** |
| 3 | **4.83%** | **1** |

**Content decay** `?date=90`

| bucket | avg % of final | post_count |
|---|---|---|
| 0-6h | 33.1 | 8 |
| 6-12h | 35.8 | 8 |
| 12-24h | 46.4 | 7 |
| 1-2d | 54.1 | 8 |
| 2-7d | 74.8 | 8 |
| 7-30d | 91.7 | 8 |
| 30d+ | 100 | 4 |

**Videos:** 16 YouTube options from `/posts?source=external&limit=50`.

**Retention** `videoId=iQRtV5y75hg` (“Stop Asking AI Islamic Questions…”, 453s)

- 100 points, `hasAnalyticsScope: true`
- ~1% elapsed → **95.2%** still watching
- ~50% elapsed → **13.8%**
- 100% elapsed → **6.4%**

## Panels Zernio could not fill

None for this YouTube account on a 90-day window — every panel returned real
series. Guard paths verified empty:

| Call | Result |
|---|---|
| Instagram id → `/demographics` | `{ age:[], gender:[], country:[] }` |
| Instagram id → `/frequency` | `{ frequency:[] }` |
| YouTube `/retention` with no `videoId` | `{ curve:[], title:"", … }` |

## Safety / baseline

- Read-only analytics GETs only. No publish, no create, no delete, no media writes.
- Calendar posts after work: **exactly 2**  
  `6a8a268924b6938f28df289c`, `6a401859dd8a69d2e70ca852`.
- Media library not touched.

## How verified (curl — no screenshots)

Worker `:3000` and frontend `:4200` were already running under the preview
manager; **not** killed. Hot-reload picked up the new routes.

```bash
# login → auth header (credentials from .dev.vars, not printed)
curl -sS -D - -X POST http://127.0.0.1:3000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"<AUTH_EMAIL>","password":"<AUTH_PASSWORD>","provider":"LOCAL"}'

YT=6a3098985f7d1751abcc0470
curl -sS -H "auth: <token>" \
  "http://127.0.0.1:3000/analytics/$YT/demographics?date=90"
curl -sS -H "auth: <token>" \
  "http://127.0.0.1:3000/analytics/$YT/frequency?date=90"
curl -sS -H "auth: <token>" \
  "http://127.0.0.1:3000/analytics/$YT/decay?date=90"
curl -sS -H "auth: <token>" \
  "http://127.0.0.1:3000/analytics/$YT/videos"
curl -sS -H "auth: <token>" \
  "http://127.0.0.1:3000/analytics/$YT/retention?videoId=iQRtV5y75hg"
curl -sS -H "auth: <token>" http://127.0.0.1:3000/posts
# → published_count 2
```

`pnpm --filter zernio-api run typecheck` passes. Worker health `200`,
frontend `:4200` still `307`.

## Env

Same as slices 1–4: `ZERNIO_API_KEY` / `ZERNIO_BASE_URL` in root `.env` and
`apps/zernio-api/.dev.vars`. Never committed or printed.

## Out of scope / not done

- No git commit / push (left in worktree as requested).
- No worker/frontend process kill.
- No new npm charting dependency.
- Instagram UI panels intentionally absent.
