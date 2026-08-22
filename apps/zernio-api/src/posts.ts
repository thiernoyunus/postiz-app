import {
  POSTIZ_TO_ZERNIO,
  SCHEDULE_REQUIRES_MEDIA,
  ZERNIO_TO_POSTIZ,
} from '@gitroom/helpers/zernio/platform.map';
import { htmlToPlainText } from './html';
import type { Env } from './env';
import {
  accountIdOf,
  accountToIntegration,
  createZernioPost,
  deleteZernioPost,
  getZernioPost,
  listZernioAccounts,
  listZernioPosts,
  updateZernioPost,
  type ZernioAccount,
  type ZernioHttpError,
  type ZernioMediaItem,
  type ZernioPlatformEntry,
  type ZernioPost,
} from './zernio';

/** Soft per-channel caps for `/posts/valid` (Zernio still enforces hard rules). */
const MAX_CHARS: Record<string, number> = {
  x: 280,
  threads: 500,
  bluesky: 300,
  instagram: 2200,
  facebook: 63206,
  linkedin: 3000,
  tiktok: 2200,
  youtube: 5000,
  pinterest: 500,
  reddit: 40000,
  telegram: 4096,
  discord: 2000,
  slack: 4000,
  gmb: 1500,
};
export type CreatePostBody = {
  type: 'draft' | 'schedule' | 'now' | 'update';
  date?: string;
  tags?: Array<{ value?: string; label?: string }>;
  shortLink?: boolean;
  inter?: number;
  republish?: boolean;
  posts?: Array<{
    integration?: { id?: string };
    group?: string;
    settings?: Record<string, unknown>;
    value?: Array<{
      id?: string;
      content?: string;
      delay?: number;
      image?: Array<{
        id?: string;
        path?: string;
        alt?: string;
        thumbnail?: string;
      }>;
    }>;
  }>;
};

export type ValidationResult = {
  id: string;
  identifier: string;
  name: string;
  valid: boolean;
  settingsError: string;
  errors: string | true;
  emptyContent: boolean;
  tooLong: boolean;
  maximumCharacters: number;
};

function isVideoUrl(url: string) {
  return /\.(mp4|mov|webm|m4v)(\?|$)/i.test(url);
}

/** Frontend sends `date.utc().format('YYYY-MM-DDTHH:mm:ss')` (no Z). Treat as UTC. */
export function postizDateToIso(date: string | undefined): string {
  if (!date) return new Date().toISOString();
  const trimmed = date.trim();
  if (/Z$/i.test(trimmed) || /[+-]\d{2}:\d{2}$/.test(trimmed)) {
    return new Date(trimmed).toISOString();
  }
  // YYYY-MM-DDTHH:mm:ss or with ms
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
    const withMs = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(trimmed)
      ? `${trimmed}.000Z`
      : `${trimmed}Z`;
    return new Date(withMs).toISOString();
  }
  return new Date(trimmed).toISOString();
}

export function zernioStatusToState(status: string | undefined): string {
  switch ((status || '').toLowerCase()) {
    case 'draft':
      return 'DRAFT';
    case 'published':
      return 'PUBLISHED';
    case 'failed':
    case 'error':
      return 'ERROR';
    case 'scheduled':
    case 'pending':
    case 'queued':
    default:
      return 'QUEUE';
  }
}

type PostValue = NonNullable<
  NonNullable<CreatePostBody['posts']>[number]['value']
>;

function collectPlainContent(values: PostValue | undefined): string {
  const parts = (values || [])
    .map((v) => htmlToPlainText(v?.content || ''))
    .filter((t) => t.length > 0);
  return parts.join('\n\n');
}

function collectMedia(values: PostValue | undefined): ZernioMediaItem[] {
  const items: ZernioMediaItem[] = [];
  const seen = new Set<string>();
  for (const v of values || []) {
    for (const img of v.image || []) {
      const url = img.path || '';
      if (!url || seen.has(url)) continue;
      seen.add(url);
      items.push({
        type: isVideoUrl(url) ? 'video' : 'image',
        url,
      });
    }
  }
  return items;
}

/**
 * Postiz keeps per-channel choices in `settings`; Zernio expects them on the
 * platform entry as `platformSpecificData`. Without this an Instagram Story is
 * sent as a feed post, and Zernio rejects the 9:16 image for being outside the
 * feed aspect-ratio range.
 *
 * ponytail: only the settings that change what gets published are mapped.
 * Collaborators, audio, user tags and the like are still dropped.
 */
function platformDataFor(
  slug: string,
  settings: Record<string, any> | undefined
): Record<string, unknown> | null {
  if (!settings) return null;

  if (slug === 'instagram') {
    // Postiz offers 'post' | 'story' (instagram.dto.ts). Anything else is a
    // feed post, which is Zernio's default, so only 'story' needs sending.
    return settings.post_type === 'story' ? { contentType: 'story' } : null;
  }

  return null;
}

function platformSlugForAccount(
  accountId: string,
  accounts: ZernioAccount[]
): string | null {
  const account = accounts.find((a) => a._id === accountId);
  if (account?.platform) return account.platform;
  return null;
}

function integrationPicture(entry: ZernioPlatformEntry): string {
  if (typeof entry.accountId === 'object' && entry.accountId?.profilePicture) {
    return entry.accountId.profilePicture;
  }
  return '/no-picture.jpg';
}

function integrationName(entry: ZernioPlatformEntry, fallback: string): string {
  if (typeof entry.accountId === 'object') {
    return (
      entry.accountId.displayName ||
      entry.accountId.username ||
      fallback
    );
  }
  return fallback;
}

/**
 * Expand one Zernio post into Postiz calendar rows (one per platforms[] entry).
 * group = Zernio post _id so DELETE /posts/:group and GET /posts/group/:group work.
 * id = platform entry _id when present (unique React key); else `${postId}_${accountId}`.
 */
export function zernioPostToCalendarItems(post: ZernioPost) {
  const platforms = post.platforms || [];
  if (!platforms.length) return [];

  const state = zernioStatusToState(post.status);
  const publishDate = post.scheduledFor || post.createdAt || new Date().toISOString();
  const content = post.content || '';
  const tags = (post.tags || []).map((t) => ({
    tag: {
      id: t,
      name: t,
      color: '#000000',
      orgId: '',
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    },
  }));

  return platforms
    .map((plat) => {
      const accountId = accountIdOf(plat);
      if (!accountId) return null;
      const postizId = ZERNIO_TO_POSTIZ[plat.platform];
      if (!postizId) return null;

      const id = plat._id || `${post._id}_${accountId}`;
      return {
        id,
        content,
        publishDate,
        releaseURL: plat.platformPostUrl || '',
        releaseId: plat.platformPostId || '',
        state,
        group: post._id,
        tags,
        integration: {
          id: accountId,
          providerIdentifier: postizId,
          name: integrationName(plat, postizId),
          picture: integrationPicture(plat),
        },
        intervalInDays: null,
        actualDate: undefined as string | undefined,
        creationMethod: 'STANDARD',
      };
    })
    .filter((x): x is NonNullable<typeof x> => !!x);
}

export async function buildCalendarPosts(
  env: Env,
  opts: { startDate?: string; endDate?: string } = {}
) {
  const posts = await listZernioPosts(env);
  let items = posts.flatMap(zernioPostToCalendarItems);

  if (opts.startDate && opts.endDate) {
    const start = new Date(postizDateToIso(opts.startDate)).getTime();
    const end = new Date(postizDateToIso(opts.endDate)).getTime();
    items = items.filter((p) => {
      const t = new Date(p.publishDate).getTime();
      // Drafts without a meaningful schedule still show if created in range,
      // or if status is draft — include drafts always within a wide window.
      if (Number.isNaN(t)) return true;
      return t >= start && t <= end;
    });
  }

  return items;
}

export async function buildPostsList(
  env: Env,
  opts: {
    page?: number;
    limit?: number;
    state?: string;
  } = {}
) {
  const page = opts.page || 0;
  const limit = opts.limit || 100;
  const posts = await listZernioPosts(env);
  let items = posts.flatMap(zernioPostToCalendarItems);

  const stateFilter = (opts.state || 'all').toLowerCase();
  if (stateFilter === 'scheduled') {
    items = items.filter((p) => p.state === 'QUEUE');
  } else if (stateFilter === 'draft') {
    items = items.filter((p) => p.state === 'DRAFT');
  } else if (stateFilter === 'published') {
    items = items.filter((p) => p.state === 'PUBLISHED');
  }

  // Newest first
  items.sort(
    (a, b) =>
      new Date(b.publishDate).getTime() - new Date(a.publishDate).getTime()
  );

  const total = items.length;
  const slice = items.slice(page * limit, page * limit + limit);
  return {
    posts: slice,
    total,
    page,
    limit,
    hasMore: (page + 1) * limit < total,
  };
}

export async function getGroupPayload(env: Env, group: string) {
  const all = await listZernioPosts(env);
  let post = all.find((p) => p._id === group) || null;
  let focusPlat: ZernioPlatformEntry | undefined;

  if (!post) {
    for (const p of all) {
      const hit = (p.platforms || []).find((plat) => plat._id === group);
      if (hit) {
        post = p;
        focusPlat = hit;
        break;
      }
    }
  }

  if (!post) return null;

  // Editor expects a thread for ONE channel (parent + comment slides), not one
  // row per platforms[] entry. Prefer the platform entry that matched `group`.
  const plat = focusPlat || (post.platforms || [])[0];
  if (!plat) return null;
  const accountId = accountIdOf(plat);
  if (!accountId) return null;
  const postizId = ZERNIO_TO_POSTIZ[plat.platform];
  if (!postizId) return null;

  const state = zernioStatusToState(post.status);
  const rootId = plat._id || post._id;
  const editorPost = {
    id: rootId,
    content: post.content || '',
    publishDate: post.scheduledFor || post.createdAt,
    state,
    group: post._id,
    delay: 0,
    image: (post.mediaItems || []).map((m) => ({
      id: m._id || m.url,
      path: m.url,
      alt: '',
      thumbnail: m.url,
    })),
    settings: {},
    integration: {
      id: accountId,
      providerIdentifier: postizId,
      name: integrationName(plat, postizId),
      picture: integrationPicture(plat),
    },
    integrationId: accountId,
  };

  return {
    group: post._id,
    posts: [editorPost],
    integrationPicture: editorPost.integration.picture,
    integration: accountId,
    settings: {},
  };
}

export async function validateCreatePosts(
  env: Env,
  body: CreatePostBody
): Promise<ValidationResult[]> {
  const accounts = await listZernioAccounts(env);
  const byId = new Map(accounts.map((a) => [a._id, a]));
  const type = body.type || 'draft';

  return (body.posts || []).map((post) => {
    const accountId = post.integration?.id || '';
    const account = byId.get(accountId);
    const integration = account ? accountToIntegration(account) : null;
    const identifier = integration?.identifier || 'unknown';
    const name = integration?.name || 'Unknown';
    const plain = collectPlainContent(post.value);
    const media = collectMedia(post.value);
    const max = MAX_CHARS[identifier] || 1000000;
    const emptyContent = plain.length === 0 && media.length === 0;
    const tooLong = plain.length > max;

    let errors: string | true = true;
    // Media gates only apply when actually scheduling/publishing — not draft/update.
    const mediaNeed =
      type === 'schedule' || type === 'now'
        ? SCHEDULE_REQUIRES_MEDIA[identifier]
        : undefined;
    if (mediaNeed) {
      const hasVideo = media.some((m) => m.type === 'video');
      const hasImage = media.some((m) => m.type === 'image');
      if (mediaNeed === 'video' && !hasVideo) {
        errors = `${name} posts require video content`;
      } else if (mediaNeed === 'image' && !hasImage) {
        errors = `${name} posts require image content`;
      } else if (mediaNeed === 'any' && !hasImage && !hasVideo) {
        errors = `${name} posts require media content (images or videos)`;
      }
    }

    return {
      id: accountId,
      identifier,
      name,
      valid: true,
      settingsError: '',
      errors,
      emptyContent,
      tooLong,
      maximumCharacters: max,
    };
  });
}

function zernioErrorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'body' in err) {
    const httpErr = err as ZernioHttpError;
    const body = httpErr.body || '';
    try {
      const parsed = JSON.parse(body);
      if (parsed?.error) return String(parsed.error);
      if (parsed?.message) return String(parsed.message);
    } catch {
      /* raw */
    }
    if (body) return body.slice(0, 300);
    if (httpErr.message) return httpErr.message;
  }
  return err instanceof Error ? err.message : 'Unknown error';
}

function resolveExistingId(
  all: ZernioPost[],
  channel: NonNullable<CreatePostBody['posts']>[number]
): string | undefined {
  const group = channel.group;
  const valueIds = (channel.value || []).map((v) => v.id).filter(Boolean) as string[];
  if (group) {
    const byId = all.find((p) => p._id === group);
    if (byId) return byId._id;
  }
  for (const p of all) {
    for (const plat of p.platforms || []) {
      if (plat._id && (plat._id === group || valueIds.includes(plat._id))) {
        return p._id;
      }
    }
  }
  // Same account + matching frontend group stored in metadata (rare)
  const accountId = channel.integration?.id;
  if (group && accountId) {
    const byMeta = all.find(
      (p) =>
        p.metadata?.postizGroup === group &&
        (p.platforms || []).some((plat) => accountIdOf(plat) === accountId)
    );
    if (byMeta) return byMeta._id;
  }
  return undefined;
}

/**
 * Multi-channel decision: ONE Zernio post PER Postiz channel (not one post with
 * many platforms). Matches Nest/Postiz edit+delete (one group per channel) so
 * GET /posts/group/:group opens a single-channel thread. Calendar is 1:1.
 * See SLICE-2-NOTES.md.
 *
 * Safety: never auto-fire publishNow unless the client explicitly sent type=now.
 * Tests must not use type=now.
 */
export async function createOrUpdateFromPostiz(env: Env, body: CreatePostBody) {
  const type = body.type;
  if (!type || !['draft', 'schedule', 'now', 'update'].includes(type)) {
    throw new Error('Invalid post type');
  }

  const postsIn = body.posts || [];
  if (!postsIn.length) {
    throw new Error('No posts provided');
  }

  // Validate before calling Zernio (empty POST body creates an empty draft).
  const validation = await validateCreatePosts(env, body);
  for (const item of validation) {
    if (item.emptyContent) {
      const err = new Error(
        `${item.name}: Your post should have at least one character or one image.`
      );
      (err as any).status = 400;
      (err as any).provider = item.identifier;
      (err as any).name = item.name;
      throw err;
    }
  }
  if (type === 'schedule' || type === 'now') {
    for (const item of validation) {
      if (item.errors !== true) {
        const err = new Error(`${item.name}: ${item.errors}`);
        (err as any).status = 400;
        (err as any).provider = item.identifier;
        (err as any).name = item.name;
        throw err;
      }
      if (item.tooLong) {
        const err = new Error(`${item.name}: post is too long, please fix it`);
        (err as any).status = 400;
        throw err;
      }
    }
  } else if (type === 'update') {
    for (const item of validation) {
      if (item.tooLong) {
        const err = new Error(`${item.name}: post is too long, please fix it`);
        (err as any).status = 400;
        throw err;
      }
    }
  }

  const accounts = await listZernioAccounts(env);
  const allExisting = await listZernioPosts(env);
  const tags = (body.tags || [])
    .map((t) => t.label || t.value || '')
    .filter(Boolean);
  const scheduledFor = postizDateToIso(body.date);
  const results: Array<{ postId: string; integration: string }> = [];

  for (const channel of postsIn) {
    const accountId = channel.integration?.id;
    if (!accountId) continue;

    const slug =
      platformSlugForAccount(accountId, accounts) ||
      POSTIZ_TO_ZERNIO[
        (channel.settings as any)?.__type?.split('-')?.[0] || ''
      ] ||
      null;
    if (!slug) {
      const err = new Error(`Unsupported channel for account ${accountId}`);
      (err as any).status = 400;
      throw err;
    }

    const content = collectPlainContent(channel.value);
    const media = collectMedia(channel.value);
    if (!content && media.length === 0 && type !== 'draft') {
      throw new Error('Post needs content or media');
    }

    const existingId = resolveExistingId(allExisting, channel);
    const existing = existingId
      ? allExisting.find((p) => p._id === existingId) ||
        (await getZernioPost(env, existingId))
      : null;

    // Nest-style guard: schedule/now on a published post requires republish.
    if (
      existing?.status === 'published' &&
      (type === 'schedule' || type === 'now') &&
      !body.republish
    ) {
      const err = new Error(
        `This post was already published. To edit without republishing, use type "update". To intentionally publish again, pass republish: true.`
      );
      (err as any).status = 400;
      throw err;
    }

    const platformSpecificData = platformDataFor(slug, channel.settings);

    const payload: Record<string, unknown> = {
      title: '',
      content,
      mediaItems: media,
      platforms: [
        {
          platform: slug,
          accountId,
          ...(platformSpecificData ? { platformSpecificData } : {}),
        },
      ],
      timezone: 'UTC',
      tags,
      hashtags: [],
      mentions: [],
      visibility: 'public',
      crosspostingEnabled: false,
      metadata: {
        postizType: type,
        postizGroup: channel.group || null,
      },
    };

    if (type === 'draft') {
      payload.status = 'draft';
      payload.isDraft = true;
      payload.scheduledFor = scheduledFor;
    } else if (type === 'now') {
      // Implemented for contract completeness — do not use in automated tests.
      payload.publishNow = true;
      payload.isDraft = false;
      payload.status = 'published';
    } else if (type === 'schedule') {
      payload.status = 'scheduled';
      payload.isDraft = false;
      payload.scheduledFor = scheduledFor;
    } else if (type === 'update') {
      payload.scheduledFor = scheduledFor;
      if (existing?.status === 'draft') {
        payload.status = 'draft';
        payload.isDraft = true;
      } else if (existing?.status === 'scheduled') {
        payload.status = 'scheduled';
        payload.isDraft = false;
      } else if (existing?.status === 'published') {
        // Content-only update — do not send publishNow.
        payload.status = 'published';
      }
    }

    try {
      let saved: ZernioPost;
      if (
        existingId &&
        (type === 'update' || type === 'draft' || type === 'schedule')
      ) {
        const res = await updateZernioPost(env, existingId, payload);
        saved = res.post;
      } else {
        const res = await createZernioPost(env, payload);
        saved = res.post;
      }
      results.push({ postId: saved._id, integration: accountId });
    } catch (err) {
      const e = new Error(zernioErrorMessage(err));
      (e as any).status = (err as ZernioHttpError)?.status || 500;
      throw e;
    }
  }

  return results;
}

export async function deleteByGroup(env: Env, group: string) {
  const posts = await listZernioPosts(env);
  const match =
    posts.find((p) => p._id === group) ||
    posts.find((p) => (p.platforms || []).some((plat) => plat._id === group));

  if (!match) {
    // Idempotent — already gone
    return { ok: true };
  }

  await deleteZernioPost(env, match._id);
  return { ok: true };
}

export async function changePostDate(
  env: Env,
  id: string,
  body: { date?: string; action?: string; republish?: boolean }
) {
  const action = body.action || 'update';
  const posts = await listZernioPosts(env);
  const match =
    posts.find((p) => p._id === id) ||
    posts.find((p) => (p.platforms || []).some((plat) => plat._id === id));

  if (!match) {
    const err = new Error('Post not found');
    (err as any).status = 404;
    throw err;
  }

  // Default action is update — never republish unless explicitly asked.
  if (
    match.status === 'published' &&
    action === 'schedule' &&
    !body.republish
  ) {
    const err = new Error(
      'This post was already published. To edit without republishing, use action "update". To intentionally publish again, pass republish: true.'
    );
    (err as any).status = 400;
    throw err;
  }

  const scheduledFor = postizDateToIso(body.date);
  const payload: Record<string, unknown> = {
    scheduledFor,
  };

  if (match.status === 'draft') {
    payload.status = 'draft';
    payload.isDraft = true;
  } else if (match.status !== 'published' || action === 'update') {
    // Stay scheduled / draft — do not flip to publishNow
    if (match.status === 'scheduled' || match.status === 'pending') {
      payload.status = 'scheduled';
    }
  }

  // Never send publishNow here.
  const res = await updateZernioPost(env, match._id, payload);
  return { ok: true, post: res.post };
}
