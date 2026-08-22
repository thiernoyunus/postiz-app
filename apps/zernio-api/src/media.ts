import type { Env } from './env';
import { SLICE1_USER } from './env';
import { zernioFetch, ZernioHttpError } from './zernio';

/** Content types Zernio accepts on POST /media (verified live). */
export const ACCEPTED_CONTENT_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/mpeg',
  'video/quicktime',
  'video/avi',
  'video/x-msvideo',
  'video/webm',
  'video/x-m4v',
  'application/pdf',
]);

const PAGE_SIZE = 18;

/**
 * Cloudflare caps a Worker's request body at 100MB on Free/Pro, 200MB on
 * Business, 500MB on Enterprise. Zernio accepts 5GB, but every upload passes
 * through this Worker, so the Cloudflare cap is the real ceiling.
 */
const MAX_UPLOAD_MB = 100;
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

export const mbLabel = (bytes: number) =>
  Math.round((bytes / (1024 * 1024)) * 10) / 10;

export type MediaRow = {
  id: string;
  name: string;
  path: string;
  created_at: number;
};

export type MediaPublic = {
  id: string;
  path: string;
  name: string;
  /** Picker UI reads this label (`media.component.tsx`). */
  originalName: string;
};

type PresignResponse = {
  uploadUrl: string;
  publicUrl: string;
  key: string;
  type: 'image' | 'video' | string;
};

function orgId(): string {
  return SLICE1_USER.orgId;
}

function toPublic(row: MediaRow): MediaPublic {
  return {
    id: row.id,
    path: row.path,
    name: row.name,
    originalName: row.name,
  };
}

function guessContentType(filename: string, fallback?: string): string {
  if (fallback && ACCEPTED_CONTENT_TYPES.has(fallback)) return fallback;
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.mpeg') || lower.endsWith('.mpg')) return 'video/mpeg';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.avi')) return 'video/x-msvideo';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.m4v')) return 'video/x-m4v';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  return fallback || 'application/octet-stream';
}

async function insertMedia(
  env: Env,
  name: string,
  path: string
): Promise<MediaPublic> {
  const id = crypto.randomUUID();
  const createdAt = Date.now();
  await env.DB.prepare(
    `INSERT INTO media (id, org_id, name, path, created_at) VALUES (?, ?, ?, ?, ?)`
  )
    .bind(id, orgId(), name, path, createdAt)
    .run();
  return { id, path, name, originalName: name };
}

export async function listMedia(env: Env, pageRaw: string | undefined) {
  const page = Math.max(1, Number(pageRaw) || 1);
  const offset = (page - 1) * PAGE_SIZE;
  const oid = orgId();

  const countRow = await env.DB.prepare(
    `SELECT COUNT(*) AS c FROM media WHERE org_id = ?`
  )
    .bind(oid)
    .first<{ c: number }>();
  const total = Number(countRow?.c || 0);
  const pages = total === 0 ? 0 : Math.ceil(total / PAGE_SIZE);

  const { results } = await env.DB.prepare(
    `SELECT id, name, path, created_at FROM media
     WHERE org_id = ?
     ORDER BY created_at DESC
     LIMIT ? OFFSET ?`
  )
    .bind(oid, PAGE_SIZE, offset)
    .all<MediaRow>();

  return {
    pages,
    results: (results || []).map(toPublic),
  };
}

export async function deleteMedia(env: Env, id: string) {
  await env.DB.prepare(`DELETE FROM media WHERE id = ? AND org_id = ?`)
    .bind(id, orgId())
    .run();
  return { ok: true };
}

/**
 * Save an already-public URL into the library.
 * Accepts `{ path }` / `{ url }`, or Nest-shaped `{ name, originalName }` when
 * `name` is already a full URL (local storage never needs the bucket prefix).
 */
export async function saveMediaFromUrl(
  env: Env,
  body: {
    path?: string;
    url?: string;
    name?: string;
    originalName?: string;
  }
): Promise<MediaPublic | false> {
  const path =
    (body.path || body.url || '').trim() ||
    (body.name && /^https?:\/\//i.test(body.name) ? body.name.trim() : '');
  if (!path) return false;
  const name =
    (body.originalName || body.name || path.split('/').pop() || 'media').trim() ||
    'media';
  return insertMedia(env, name, path);
}

/** Look up media by id; ignore alt/thumbnail (not in D1 schema this slice). */
export async function mediaInformation(
  env: Env,
  body: { id?: string }
): Promise<MediaPublic | null> {
  const id = (body.id || '').trim();
  if (!id) return null;
  const row = await env.DB.prepare(
    `SELECT id, name, path, created_at FROM media WHERE id = ? AND org_id = ?`
  )
    .bind(id, orgId())
    .first<MediaRow>();
  return row ? toPublic(row) : null;
}

export async function uploadServer(
  env: Env,
  file: File
): Promise<MediaPublic> {
  const filename = file.name || 'upload.bin';
  const contentType = guessContentType(filename, file.type || undefined);

  if (!ACCEPTED_CONTENT_TYPES.has(contentType)) {
    throw Object.assign(
      new Error(
        `Unsupported content type "${contentType}". Accepted: ${[
          ...ACCEPTED_CONTENT_TYPES,
        ].join(', ')}`
      ),
      { status: 400 }
    );
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    // The file is relayed browser -> Worker -> Zernio, so Cloudflare's per-request
    // body cap applies even though Zernio itself accepts up to 5GB. Without this
    // check the platform returns a bare 413 and the composer shows nothing useful.
    // ponytail: raise MAX_UPLOAD_MB if on a Business/Enterprise plan; lifting the
    // cap entirely means uploading straight from the browser to Zernio's presigned
    // URL, which needs a frontend change.
    throw Object.assign(
      new Error(
        `File is ${mbLabel(file.size)}MB. The maximum upload size is ${mbLabel(
          MAX_UPLOAD_BYTES
        )}MB.`
      ),
      { status: 413 }
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength === 0) {
    throw Object.assign(new Error('Empty file'), { status: 400 });
  }

  let presign: PresignResponse;
  try {
    // Spec field names: filename, contentType → uploadUrl, publicUrl, key, type
    presign = await zernioFetch<PresignResponse>(env, '/media', {
      method: 'POST',
      body: JSON.stringify({ filename, contentType }),
    });
  } catch (err) {
    if (err instanceof ZernioHttpError) {
      throw Object.assign(
        new Error(`Zernio presign failed (${err.status}): ${err.body.slice(0, 200)}`),
        { status: err.status >= 400 && err.status < 600 ? err.status : 502 }
      );
    }
    throw err;
  }

  if (!presign?.uploadUrl || !presign?.publicUrl) {
    throw Object.assign(
      new Error('Zernio presign response missing uploadUrl/publicUrl'),
      { status: 502 }
    );
  }

  // Presigned PUT — no Authorization header (verified live).
  const putRes = await fetch(presign.uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: bytes,
  });
  if (!putRes.ok) {
    const text = await putRes.text().catch(() => '');
    throw Object.assign(
      new Error(
        `Zernio upload PUT failed (${putRes.status}): ${text.slice(0, 200)}`
      ),
      { status: 502 }
    );
  }

  return insertMedia(env, filename, presign.publicUrl);
}
