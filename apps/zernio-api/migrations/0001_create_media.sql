-- Slice 3: media library metadata. Bytes live on Zernio R2; we only store URLs.
CREATE TABLE media (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX idx_media_org_created ON media (org_id, created_at DESC);
