# Slice 3 — Media upload

**Goal:** attach an image in the composer, have it reach Zernio, and schedule an
Instagram post with it. Media is the last thing blocking Instagram end to end.

## Zernio media contract — VERIFIED LIVE, trust this

Two steps. Zernio stores on Cloudflare R2 behind `media.zernio.com`.

```
POST {ZERNIO_BASE_URL}/media
  body: { "filename": "dot.png", "contentType": "image/png" }
  ->  { uploadUrl, publicUrl, key, type }        # type: "image" | "video"

PUT <uploadUrl>                                   # NO auth header, presigned
  Content-Type: <same contentType>
  body: raw bytes
  -> 200
```
Then `publicUrl` is the durable URL to put in a post's `mediaItems`.

Accepted `contentType` values (the API rejects anything else):
`image/jpeg image/jpg image/png image/webp image/gif video/mp4 video/mpeg
video/quicktime video/avi video/x-msvideo video/webm video/x-m4v application/pdf`

Verified round trip: presign -> PUT 69-byte PNG -> GET publicUrl returned the
identical 69 bytes with `content-type: image/png`.

**Zernio cannot list past uploads.** `GET /media` is 405; there is no library API.

## Fixed decisions

| Decision | Value | Why |
|---|---|---|
| Upload transport | Browser posts the file to our Worker; Worker relays to Zernio | Uppy is set to `STORAGE_PROVIDER=local` -> `XHRUpload` to `/media/upload-server`. Keeps the Zernio key server-side. |
| Storage | Zernio's R2 via presigned URL | We store no bytes ourselves. |
| Media library | **Cloudflare D1** — first real database in this fork | Zernio has no list API, and the composer's picker needs to show what you uploaded. Not speculative: needed for this slice. |
| D1 schema | ONE table, `media(id TEXT PK, org_id TEXT, name TEXT, path TEXT, created_at INTEGER)` | Nothing more until something needs it. |
| Delete | Remove the D1 row only; leave the Zernio blob | ponytail: orphaned blobs are cheap; blob GC is a problem for later. |

## Endpoints to implement (replace the stubs in index.ts)

| Endpoint | Behavior |
|---|---|
| `POST /media/upload-server` | multipart field `file`. Presign -> PUT bytes -> insert D1 row -> return `{ id, path }` (`path` = Zernio `publicUrl`). Reject content types Zernio does not accept, with a clear message. |
| `GET /media?page=N` | Read D1, newest first. Return `{ pages, results: [{id, path, name}] }`. |
| `DELETE /media/:id` | Delete the D1 row. |
| `POST /media/save-media` | Save an already-public URL as a media row; return `{ id, path }`. |
| `POST /media/information` | Return `{ id, path }` for the given id(s). |

The frontend only needs `{ id, path }` per media object (see
`apps/frontend/src/components/media/media.component.tsx`).

## Already wired — do not rebuild

`apps/zernio-api/src/posts.ts` already has `collectMedia()` on the write path and
maps Zernio `mediaItems` back to Postiz `image[]` on the read path. Once uploads
produce real `{id, path}` objects, scheduling with media should work unchanged.

## Done when

Upload a real PNG through the composer, it appears in the media picker, and a
**draft** Instagram post carrying it round-trips: `POST /posts` -> Zernio stores
`mediaItems[0].url` = the `media.zernio.com` URL -> the calendar shows the post
with its image. Then `/posts/valid` with `type: "schedule"` must return
`errors: true` for that Instagram post (media requirement satisfied).

## Testing rules — real accounts, 3,252 followers

- NEVER `publishNow`. NEVER publish. Drafts and far-future dates only.
- Delete every test post AND every test media row; leave Zernio at its baseline
  of exactly 1 post. Prove it by listing before and after.
