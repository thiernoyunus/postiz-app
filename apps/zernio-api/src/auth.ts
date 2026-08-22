import type { Env } from './env';
import { SLICE1_USER } from './env';

const enc = new TextEncoder();

function b64url(bytes: ArrayBuffer | Uint8Array) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]!);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64urlJson(obj: unknown) {
  return b64url(enc.encode(JSON.stringify(obj)));
}

async function hmacKey(secret: string) {
  return crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export type AuthPayload = {
  uid: string;
  email: string;
  orgId: string;
  exp: number;
};

export async function signAuthToken(env: Env, email: string) {
  const payload: AuthPayload = {
    uid: SLICE1_USER.id,
    email,
    orgId: SLICE1_USER.orgId,
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 365,
  };
  const body = b64urlJson(payload);
  const key = await hmacKey(env.JWT_SECRET);
  const sig = b64url(await crypto.subtle.sign('HMAC', key, enc.encode(body)));
  return `${body}.${sig}`;
}

export async function verifyAuthToken(
  env: Env,
  token: string | undefined | null
): Promise<AuthPayload | null> {
  if (!token) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  try {
    const key = await hmacKey(env.JWT_SECRET);
    const expected = b64url(await crypto.subtle.sign('HMAC', key, enc.encode(body)));
    if (expected !== sig) return null;
    const json = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(
          atob(body.replace(/-/g, '+').replace(/_/g, '/')),
          (c) => c.charCodeAt(0)
        )
      )
    ) as AuthPayload;
    if (!json?.exp || json.exp < Math.floor(Date.now() / 1000)) return null;
    return json;
  } catch {
    return null;
  }
}

export function readAuthToken(c: {
  req: { header: (name: string) => string | undefined };
}): string | undefined {
  const header = c.req.header('auth') || c.req.header('Auth');
  if (header) return header;
  const cookie = c.req.header('Cookie') || '';
  const match = cookie.match(/(?:^|;\s*)auth=([^;]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : undefined;
}

export function authCookie(token: string, frontendUrl: string) {
  // Slice 1 local: NOT_SECURED style cookie readable by JS on the frontend origin
  // via the `auth` response header; Set-Cookie helps same-origin callers.
  const maxAge = 60 * 60 * 24 * 365;
  return `auth=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; SameSite=Lax`;
}
