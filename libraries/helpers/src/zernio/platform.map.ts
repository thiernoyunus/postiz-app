/**
 * Single source of truth for which Postiz channels this fork supports.
 *
 * Postiz ships 36 channel types and talks to each social network itself.
 * This fork deletes all of that and posts through Zernio, so the only
 * channels we can offer are the ones Zernio can publish to.
 *
 * Keys   = Postiz provider identifier (what the UI and DB call it)
 * Values = Zernio platform slug (what the Zernio API calls it)
 *
 * Anything NOT in this map is unsupported and gets hidden from the UI.
 * Add a channel here the moment Zernio supports it — nothing else to change.
 */
export const POSTIZ_TO_ZERNIO: Record<string, string> = {
  x: 'twitter',
  instagram: 'instagram',
  facebook: 'facebook',
  linkedin: 'linkedin',
  tiktok: 'tiktok',
  youtube: 'youtube',
  pinterest: 'pinterest',
  reddit: 'reddit',
  bluesky: 'bluesky',
  threads: 'threads',
  telegram: 'telegram',
  discord: 'discord',
  slack: 'slack',
  gmb: 'googlebusiness',
};

/** Reverse lookup, for turning Zernio's accounts back into Postiz channels. */
export const ZERNIO_TO_POSTIZ: Record<string, string> = Object.fromEntries(
  Object.entries(POSTIZ_TO_ZERNIO).map(([postiz, zernio]) => [zernio, postiz])
);

/**
 * Every provider identifier Postiz ships. Kept as a literal list so that
 * pulling upstream changes shows up here as a conflict instead of silently
 * un-hiding a channel we cannot actually post to.
 * ponytail: hand-maintained; re-run `pnpm zernio:hidden` after an upstream merge.
 */
export const ALL_POSTIZ_PROVIDERS = [
  'bluesky', 'devto', 'discord', 'dribbble', 'facebook', 'gmb', 'hashnode',
  'instagram', 'instagram-standalone', 'kick', 'lemmy', 'linkedin',
  'linkedin-page', 'listmonk', 'mastodon', 'mastodon-custom', 'medium', 'mewe',
  'moltbook', 'nostr', 'pinterest', 'reddit', 'skool', 'slack', 'telegram',
  'threads', 'tiktok', 'tiktok-business', 'tumblr', 'twitch', 'vk', 'whop',
  'wordpress', 'wrapcast', 'x', 'youtube',
];

/** Channels to hide: everything Zernio cannot publish to. */
export const HIDDEN_PROVIDERS = ALL_POSTIZ_PROVIDERS.filter(
  (p) => !(p in POSTIZ_TO_ZERNIO)
);

export const isSupported = (postizIdentifier: string) =>
  postizIdentifier in POSTIZ_TO_ZERNIO;

/**
 * Channels Zernio refuses to schedule/publish without media.
 * Used by `/posts/valid` so the composer fails early with the same rule.
 * Keys are Postiz provider identifiers.
 */
export const SCHEDULE_REQUIRES_MEDIA: Record<
  string,
  'image' | 'video' | 'any'
> = {
  instagram: 'any',
  youtube: 'video',
};
