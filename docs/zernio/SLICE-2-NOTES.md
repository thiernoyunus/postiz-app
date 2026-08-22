# Slice 2 notes

**Status:** done — create / validate / list / reschedule / delete posts go through
`apps/zernio-api` → live Zernio. No frontend changes.

## What was broken (user-facing)

Saving a post from the composer looked like it succeeded, but the worker answered
`POST /posts` with an empty array and threw the body away. The calendar stayed
empty (aside from anything already in Zernio). Nothing was scheduled.

## What changed

Real Zernio wiring in `apps/zernio-api` for the post routes that matter for
scheduling:

| Route | Behavior |
|---|---|
| `POST /posts` | Map CreatePostDto → Zernio create/update. HTML → plain text. |
| `POST /posts/valid` | Per-channel `{emptyContent, valid, errors, tooLong, identifier, name}` |
| `GET /posts` | Live Zernio posts → shared `minifyPosts` calendar shape |
| `GET /posts/list` | Same source, paginated + state filter → `minifyPostsList` |
| `GET /posts/group/:group` | Load one Zernio post (group = `_id`) for the editor |
| `DELETE /posts/:group` | `DELETE` that Zernio post |
| `PUT /posts/:id/date` | Reschedule via `PUT` Zernio post. **Default `action` = `update`** (no republish) |

New files:

- `apps/zernio-api/src/posts.ts` — mapping, validation, calendar expansion
- `apps/zernio-api/src/html.ts` — Tiptap HTML → plain text (Workers-safe)
- `apps/zernio-api/src/zernio.ts` — extended with post CRUD + `ZernioHttpError`

## Multi-channel decision

**One Zernio post per Postiz channel** (not one Zernio post with many
`platforms[]`).

Why:

1. Matches Nest/Postiz edit + delete: each channel has its own `group`, so
   `GET /posts/group/:group` returns a **single-channel thread** (not one slide
   per platform). The composer filters integrations to `data.integration`.
2. Calendar round-trip is 1:1 (`group` / primary id = Zernio `_id`). Listing
   still expands any legacy multi-platform Zernio rows into one card per
   `platforms[]` entry so older data stays visible.
3. `DELETE /posts/:group` deletes that channel’s Zernio post only (same as Nest).
4. Verified after the switch: IG+YT draft create returns **two different**
   `postId`s; calendar shows two DRAFT cards with different groups.

Trade-off: you lose Zernio’s single-crosspost document; content is duplicated
per channel on multi-submit (same as upstream Postiz).

## Date-format finding

From `apps/frontend/src/components/new-launch/manage.modal.tsx` (and calendar
drag-drop):

```ts
date: date.utc().format('YYYY-MM-DDTHH:mm:ss')
```

- UTC wall time, **no `Z` suffix**, no milliseconds.
- Worker treats that as UTC and converts with `postizDateToIso` → ISO8601
  (`…000Z`) for Zernio `scheduledFor`.

## Mapping summary (Postiz → Zernio)

| Postiz | Zernio |
|---|---|
| `posts[].integration.id` | `platforms[].accountId` (slice 1 set id = account `_id`) |
| provider via account / `POSTIZ_TO_ZERNIO` | `platforms[].platform` slug |
| `value[].content` (HTML) | `content` plain text (`htmlToPlainText`) |
| `value[].image[].path` | `mediaItems[{type,url}]` |
| `type: 'draft'` | `isDraft:true`, `status:'draft'` (+ `scheduledFor` for calendar pin) |
| `type: 'schedule'` | `status:'scheduled'`, `scheduledFor` |
| `type: 'now'` | `publishNow:true` (**implemented, never used in tests**) |
| `type: 'update'` | `PUT /posts/:id` content/date only |
| Success body | `[{ postId, integration }]` per channel (`postId` = Zernio `_id`) |

Status → Postiz `state`: `draft→DRAFT`, `scheduled/pending→QUEUE`,
`published→PUBLISHED`, `failed/error→ERROR`.

## What is still stubbed

Everything from slice 1 that is not posts create/list/validate/delete/date, plus:

- Media upload (`/media/*`) — composer attachments need a later slice; IG/YT
  **schedule** will fail without media (Zernio enforces this; we mirror it in
  `/posts/valid`).
- Tags persistence, sets, signatures, OAuth connect, analytics, Copilot, billing…
- `POST /posts/should-shortlink` still `{ ask: false }`
- Social comments on published posts, statistics, missing-release

## Safety / testing rules followed

- **Never** called `publishNow:true` / `type:'now'` against real accounts.
- Tests used **drafts** and **far-future dates** only (`2030` / `2031`).
- Did **not** delete the pre-existing published Instagram post
  (`6a401859dd8a69d2e70ca852`).
- Every test post was deleted; Zernio post list count and ids matched baseline
  after cleanup.

## How verified

Against worker `:3000` (started for this slice; frontend `:4200` was already up):

1. Baseline Zernio `GET /posts` → **1** published post.
2. `POST /posts/valid` empty → `emptyContent: true`.
3. `POST /posts/valid` schedule IG text-only → errors string about media.
4. `POST /posts` draft (HTML) → `200` `[{postId, integration}]`; plain text on
   group load (`Slice2 draft probe\nline2`).
5. Multi-channel draft IG+YT → **two distinct** Zernio `postId`s; calendar shows
   two DRAFT rows with different groups; each `/posts/group/:id` returns one
   channel thread.
6. `PUT /posts/:id/date` → `scheduledFor` `2030-08-20T09:30:00.000Z`.
7. `type:'update'` + re-save `type:'draft'` → content updated in place.
8. `type:'schedule'` without media → `400` (no publish).
9. `DELETE` every test post → Zernio count **1**, same published id as baseline
   (`cleaned True`).

`pnpm --filter zernio-api run typecheck` passes.

Browser: agent-browser could open `/launches` after setting the `auth` cookie, but that session’s `fetch('/posts')` went to `:4200` (404) instead of the worker — so the calendar card was not visually confirmed in that session. The already-running frontend was successfully hitting the worker (`GET /posts` 200 in wrangler logs). End-to-end contract proof is the curl suite above (create → minified calendar → group → date → update → delete → baseline match).

## Env

Same as slice 1: `ZERNIO_API_KEY` / `ZERNIO_BASE_URL` in root `.env` and
`apps/zernio-api/.dev.vars`. Never committed or printed.

## Out of scope

- `apps/frontend/**` — zero edits.
- No git commit / push.
- Worker on `:3000` was stuck (`SQLITE_BUSY` after hot reload) and had to be
  restarted with `pnpm --filter zernio-api run dev`. Frontend `:4200` left alone.
