import type { Env } from './env';
import { zernioBase } from './env';
import { ZERNIO_TO_POSTIZ } from '@gitroom/helpers/zernio/platform.map';

export type ZernioAccount = {
  _id: string;
  platform: string;
  displayName?: string;
  isActive?: boolean;
  enabled?: boolean;
  followersCount?: number;
  metadata?: {
    profileData?: {
      username?: string;
      displayName?: string;
      profilePicture?: string;
    };
  };
};

export type ZernioMediaItem = {
  type?: string;
  url: string;
  _id?: string;
};

export type ZernioPlatformEntry = {
  _id?: string;
  platform: string;
  accountId:
    | string
    | {
        _id: string;
        platform?: string;
        displayName?: string;
        profilePicture?: string;
        username?: string;
        isActive?: boolean;
      };
  status?: string;
  scheduledFor?: string;
  platformPostUrl?: string;
  platformPostId?: string;
};

export type ZernioPost = {
  _id: string;
  title?: string;
  content?: string;
  mediaItems?: ZernioMediaItem[];
  platforms?: ZernioPlatformEntry[];
  status?: string;
  scheduledFor?: string;
  timezone?: string;
  tags?: string[];
  hashtags?: string[];
  mentions?: string[];
  visibility?: string;
  crosspostingEnabled?: boolean;
  metadata?: Record<string, unknown>;
  createdAt?: string;
  updatedAt?: string;
};

export class ZernioHttpError extends Error {
  status: number;
  body: string;

  constructor(status: number, path: string, body: string) {
    super(`Zernio ${status} ${path}: ${body.slice(0, 200)}`);
    this.status = status;
    this.body = body;
  }
}

export async function zernioFetch<T>(
  env: Env,
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const url = `${zernioBase(env)}${path.startsWith('/') ? path : `/${path}`}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.ZERNIO_API_KEY}`,
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new ZernioHttpError(res.status, path, text);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export async function listZernioAccounts(env: Env) {
  const data = await zernioFetch<{ accounts: ZernioAccount[] }>(env, '/accounts');
  return data.accounts || [];
}

export async function listZernioPosts(env: Env) {
  const data = await zernioFetch<{ posts: ZernioPost[] }>(env, '/posts');
  return data.posts || [];
}

export async function getZernioPost(env: Env, id: string) {
  // Prefer list lookup — single-get path is not in the verified contract.
  const posts = await listZernioPosts(env);
  return posts.find((p) => p._id === id) || null;
}

export async function createZernioPost(
  env: Env,
  body: Record<string, unknown>
) {
  return zernioFetch<{ post: ZernioPost; message?: string }>(env, '/posts', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function updateZernioPost(
  env: Env,
  id: string,
  body: Record<string, unknown>
) {
  return zernioFetch<{ post: ZernioPost; message?: string }>(
    env,
    `/posts/${id}`,
    {
      method: 'PUT',
      body: JSON.stringify(body),
    }
  );
}

export async function deleteZernioPost(env: Env, id: string) {
  return zernioFetch<{ message?: string }>(env, `/posts/${id}`, {
    method: 'DELETE',
  });
}

/** Map a Zernio account into the Postiz `/integrations/list` entry shape. */
export function accountToIntegration(account: ZernioAccount) {
  const identifier = ZERNIO_TO_POSTIZ[account.platform];
  if (!identifier) return null;

  const profile = account.metadata?.profileData || {};
  const username = profile.username || account.displayName || identifier;
  const picture = profile.profilePicture || '/no-picture.jpg';

  return {
    name: account.displayName || profile.displayName || username,
    id: account._id,
    internalId: account._id,
    disabled: account.enabled === false,
    editor: identifier === 'x' || identifier === 'telegram' ? 'html' : 'normal',
    stripLinks: false,
    picture,
    identifier,
    inBetweenSteps: false,
    refreshNeeded: false,
    isCustomFields: false,
    display: username,
    type: 'social',
    time: [{ time: 0 }],
    changeProfilePicture: false,
    changeNickName: false,
    customer: null,
    additionalSettings: '[]',
  };
}

export function accountIdOf(
  entry: ZernioPlatformEntry | undefined
): string | null {
  if (!entry?.accountId) return null;
  if (typeof entry.accountId === 'string') return entry.accountId;
  return entry.accountId._id || null;
}
