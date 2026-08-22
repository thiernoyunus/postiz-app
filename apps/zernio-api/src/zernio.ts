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
    throw new Error(`Zernio ${res.status} ${path}: ${text.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

export async function listZernioAccounts(env: Env) {
  const data = await zernioFetch<{ accounts: ZernioAccount[] }>(env, '/accounts');
  return data.accounts || [];
}

/** Map a Zernio account into the Postiz `/integrations/list` entry shape. */
export function accountToIntegration(account: ZernioAccount) {
  const identifier = ZERNIO_TO_POSTIZ[account.platform];
  if (!identifier) return null;

  const profile = account.metadata?.profileData || {};
  const username = profile.username || account.displayName || identifier;
  const picture =
    profile.profilePicture || '/no-picture.jpg';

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
