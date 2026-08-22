# Slice 3 notes

**Status:** done — media upload goes through `apps/zernio-api` → Zernio
presign + PUT, with a local Cloudflare D1 table for the media picker. No
frontend changes.

## What was broken (user-facing)

You could write a post, but attaching a picture did nothing useful. The
composer’s uploader posts to `/media/upload-server`, and that route was a
stub. Instagram also refuses to schedule without media, so IG scheduling was
blocked even after slice 2.

## What changed

| Route | Behavior |
|---|---|
| `POST /media/upload-server` | Multipart `file` → Zernio `POST /media` (presign) → `PUT` bytes to `uploadUrl` → insert D1 row → `{ id, path, name, originalName }` (`path` = Zernio `publicUrl`) |
| `GET /media?page=N` | D1, newest first, page size 18 → `{ pages, results:[{id,path,name,originalName}] }` |
| `DELETE /media/:id` | Delete the D1 row only (Zernio blob left in place) |
| `POST /media/save-media` | Save an already-public URL as a D1 row → `{ id, path, name, originalName }` (or `false`) |
| `POST /media/information` | Look up by id → `{ id, path, name, originalName }` (alt/thumbnail not stored this slice) |

New / touched files:

- `apps/zernio-api/src/media.ts` — upload + D1 helpers
- `apps/zernio-api/src/index.ts` — wired the routes above (replacing stubs)
- `apps/zernio-api/src/env.ts` — `DB: D1Database` binding
- `apps/zernio-api/wrangler.toml` — `[[d1_databases]]` local binding
- `apps/zernio-api/migrations/0001_create_media.sql` — one `media` table

`collectMedia()` in `posts.ts` was left alone. Once uploads return real
`{id, path}`, drafts/schedules with images already flow into Zernio
`mediaItems`.

## D1 setup (fully offline — no Cloudflare account)

`wrangler.toml` uses a **placeholder** `database_id` and a
`preview_database_id` so local D1 never needs login:

```toml
[[d1_databases]]
binding = "DB"
database_name = "zernio-local"
database_id = "00000000-0000-0000-0000-000000000001"
preview_database_id = "local-zernio-db"
migrations_dir = "migrations"
```

One table only:

```sql
CREATE TABLE media (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
```

### Commands used

From `apps/zernio-api` (or via pnpm filter):

```bash
# Create a new migration file (only needed when adding another migration later)
pnpm exec wrangler d1 migrations create zernio-local <name>

# Apply pending migrations to the local DB (no cloud account)
pnpm --filter zernio-api run db:migrate:local
# same as: pnpm exec wrangler d1 migrations apply zernio-local --local

# Inspect local rows
pnpm exec wrangler d1 execute zernio-local --local --command "SELECT id, name, path FROM media"
```

First-time on this machine: the migration `0001_create_media.sql` was applied
with `wrangler d1 migrations apply zernio-local --local` (✅).

## Worker restart note

D1 was added to `wrangler.toml` while `pnpm --filter zernio-api run dev` was
already listening on `:3000`. In this session wrangler hot-reloaded and the
binding worked **without** killing the process (upload + D1 insert succeeded
immediately after the code landed).

If a future binding change leaves `env.DB` undefined, restart the worker
**without** touching the frontend:

```bash
# stop the existing wrangler/workerd on :3000, then:
pnpm --filter zernio-api run dev
```

Do **not** leave `:3000` dead — the app breaks. Frontend `:4200` was left
alone the whole time.

## What is still stubbed

Everything from earlier slices that is not channels / posts / media, plus:

- Media alt / thumbnail persistence (`POST /media/information` only looks up
  `{id,path,name}` — no extra D1 columns yet)
- `/media/upload-simple`, R2 multipart `/media/:endpoint`, AI generate-*
- Tags, sets, signatures, OAuth connect, analytics, Copilot, billing…
- Blob GC for deleted D1 rows (orphaned Zernio R2 objects left on purpose)

## Safety / testing rules followed

- **Never** called `publishNow` / `type:'now'`.
- Tests used a **draft** only (`2031-06-15`).
- Did **not** delete the pre-existing published Instagram post
  (`group` `6a401859dd8a69d2e70ca852`).
- Deleted every test post and every test media row; Zernio ended at **1** post.

## How verified (curl / API — no screenshots)

Against worker `:3000` (already running) + live Zernio:

1. Baseline calendar `GET /posts` → **1** PUBLISHED card
   (`g=6a401859dd8a69d2e70ca852`).
2. Uploaded a real 67-byte PNG via `POST /media/upload-server`.
3. `GET` on returned `publicUrl` → **67 bytes**, `content-type: image/png`,
   SHA-256 matched the local file (`bytes_identical True`).
4. `GET /media?page=1` listed the D1 row(s).
5. Unsupported `text/plain` upload → **400** with accepted content-type list.
6. `POST /posts/valid` schedule IG **without** media → `errors` string about
   media required.
7. `POST /posts/valid` schedule IG **with** media → `errors: true` (Nest-style
   “no errors”).
8. `POST /posts` draft with that `{id,path}` → `200`
   `[{postId, integration}]`; `GET /posts/group/:id` showed
   `image[0].path` on `media.zernio.com`.
9. Deleted draft post + all D1 media rows (including a save-media smoke row).
10. After cleanup: calendar count **1**, same published group id
    (`cleaned True`); `GET /media` → `{ pages: 0, results: [] }`.
11. Worker `:3000` still **200**; frontend `:4200` still up (**307**).

`pnpm --filter zernio-api run typecheck` passes.

## Env

Same as slices 1–2: `ZERNIO_API_KEY` / `ZERNIO_BASE_URL` in root `.env` and
`apps/zernio-api/.dev.vars`. Never committed or printed.

## Out of scope

- `apps/frontend/**` — zero edits.
- No git commit / push.
- No remote D1 / Cloudflare account / deploy.
