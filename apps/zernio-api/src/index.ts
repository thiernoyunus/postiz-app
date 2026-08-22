import { Hono } from 'hono';
import { cors } from 'hono/cors';
import {
  minifyPosts,
  minifyPostsList,
} from '@gitroom/helpers/utils/posts.list.minify';
import type { Env } from './env';
import { SLICE1_USER } from './env';
import {
  authCookie,
  readAuthToken,
  signAuthToken,
  verifyAuthToken,
} from './auth';
import { getProviderCatalog } from './catalog';
import { accountToIntegration, listZernioAccounts } from './zernio';
import {
  buildCalendarPosts,
  buildPostsList,
  changePostDate,
  createOrUpdateFromPostiz,
  deleteByGroup,
  getGroupPayload,
  validateCreatePosts,
  type CreatePostBody,
} from './posts';
import {
  getIntegrationAnalytics,
  getPostAnalytics,
  getYoutubeDecay,
  getYoutubeDemographics,
  getYoutubeFrequency,
  getYoutubeRetention,
  listYoutubeVideos,
} from './analytics';
import {
  deleteMedia,
  listMedia,
  mbLabel,
  mediaInformation,
  saveMediaFromUrl,
  uploadServer,
  MAX_UPLOAD_BYTES,
} from './media';

type AppEnv = { Bindings: Env };

const app = new Hono<AppEnv>();

app.use('*', async (c, next) => {
  const origin = c.env.FRONTEND_URL || 'http://localhost:4200';
  const corsMiddleware = cors({
    origin,
    credentials: true,
    allowHeaders: [
      'Content-Type',
      'Authorization',
      'auth',
      'showorg',
      'impersonate',
      'x-copilotkit-runtime-client-gql-version',
    ],
    exposeHeaders: [
      'reload',
      'onboarding',
      'activate',
      'auth',
      'showorg',
      'impersonate',
      'logout',
    ],
  });
  return corsMiddleware(c, next);
});

app.get('/', (c) => c.text('App is running!'));

/** Public auth routes (no cookie required). */
app.get('/auth/can-register', (c) => c.json({ register: false }));

app.post('/auth/login', async (c) => {
  let body: { email?: string; password?: string; provider?: string } = {};
  try {
    body = await c.req.json();
  } catch {
    return c.text('Invalid body', 400);
  }

  const email = (body.email || '').trim().toLowerCase();
  const password = body.password || '';
  const expectedEmail = (c.env.AUTH_EMAIL || '').trim().toLowerCase();
  const expectedPassword = c.env.AUTH_PASSWORD || '';

  if (!email || !password || email !== expectedEmail || password !== expectedPassword) {
    return c.text('Invalid credentials', 400);
  }

  const token = await signAuthToken(c.env, email);
  c.header('auth', token);
  c.header('reload', 'true');
  c.header('Set-Cookie', authCookie(token, c.env.FRONTEND_URL));
  return c.json({ login: true });
});

app.post('/auth/register', (c) =>
  // ponytail: registration disabled for slice 1 single-user auth
  c.text('Registration is disabled', 400)
);

app.post('/auth/forgot', (c) =>
  // ponytail: no email stack in slice 1
  c.json({ forgot: false })
);

app.post('/auth/forgot-return', (c) =>
  // ponytail: no password reset in slice 1
  c.json({ reset: false })
);

app.post('/auth/activate', (c) =>
  // ponytail: no activation flow in slice 1
  c.json({ can: false })
);

app.post('/auth/resend-activation', (c) =>
  // ponytail: no activation emails in slice 1
  c.json({ success: false, message: 'Not available' })
);

app.get('/auth/oauth/:provider', (c) =>
  // ponytail: OAuth login not wired; local email/password only
  c.text('OAuth not configured', 400)
);

/** Require auth for everything below except already-handled public routes. */
app.use('*', async (c, next) => {
  const path = new URL(c.req.url).pathname;
  if (
    path === '/' ||
    path.startsWith('/auth/') ||
    path.startsWith('/public/')
  ) {
    return next();
  }

  const payload = await verifyAuthToken(c.env, readAuthToken(c));
  if (!payload) {
    c.header('logout', 'true');
    return c.json({ message: 'Unauthorized' }, 401);
  }
  c.set('auth' as never, payload as never);
  return next();
});

app.get('/user/self', async (c) => {
  const email = (c.env.AUTH_EMAIL || SLICE1_USER.email).toLowerCase();
  return c.json({
    id: SLICE1_USER.id,
    email,
    name: SLICE1_USER.name,
    picture: null,
    orgId: SLICE1_USER.orgId,
    totalChannels: 10000,
    tier: 'ULTIMATE',
    role: 'SUPERADMIN',
    isLifetime: true,
    admin: true,
    impersonate: false,
    allowTrial: false,
    isTrailing: false,
    streakSince: null,
    publicApi: '',
  });
});

app.get('/user/organizations', (c) =>
  c.json([
    {
      id: SLICE1_USER.orgId,
      name: SLICE1_USER.orgName,
    },
  ])
);

app.post('/user/change-org', (c) => {
  // ponytail: single org only
  c.header('showorg', SLICE1_USER.orgId);
  return c.json({ ok: true });
});

app.post('/user/logout', (c) => {
  c.header('logout', 'true');
  c.header('Set-Cookie', 'auth=; Path=/; Max-Age=0');
  return c.json({ ok: true });
});

app.get('/user/personal', (c) =>
  // ponytail: settings page personal info stub
  c.json({
    id: SLICE1_USER.id,
    name: SLICE1_USER.name,
    bio: '',
    picture: { id: '', path: '' },
  })
);

app.post('/user/personal', (c) => c.json({ ok: true }));

app.get('/user/email-notifications', (c) =>
  // ponytail: no notification prefs persistence yet
  c.json({
    sendSuccessEmails: false,
    sendFailureEmails: false,
    sendStreakEmails: false,
  })
);

app.post('/user/email-notifications', (c) => c.json({ ok: true }));

app.post('/user/t', (c) =>
  // ponytail: drop analytics pixel
  c.json({ track: 'slice1' })
);

app.post('/user/api-key/rotate', (c) =>
  // ponytail: no public API key store yet
  c.json({ apiKey: '' })
);

app.post('/user/delete-account', (c) => {
  c.header('logout', 'true');
  return c.json({ ok: true });
});

app.get('/user/subscription', (c) =>
  // ponytail: DROP billing — empty subscription
  c.json({ subscription: null })
);

app.get('/user/subscription/tiers', (c) =>
  // ponytail: DROP billing
  c.json([])
);

app.get('/user/oauth-app', (c) =>
  // ponytail: no OAuth app yet
  c.json(false)
);

app.get('/user/approved-apps', (c) =>
  // ponytail: DROP
  c.json([])
);

app.get('/user/chatbase-token', (c) =>
  // ponytail: DROP chatbase
  c.json({ token: '' })
);

app.get('/user/agent-media-sso', (c) =>
  // ponytail: DROP agent-media
  c.json({ url: '' })
);

app.get('/user/impersonate', (c) =>
  // ponytail: DROP impersonation
  c.json([])
);

app.post('/user/impersonate', (c) => c.json({ ok: true }));
app.post('/user/switch', (c) => c.json({ success: true }));

/** Integrations — live from Zernio accounts. */
app.get('/integrations', (c) => c.json(getProviderCatalog()));

app.get('/integrations/list', async (c) => {
  const accounts = await listZernioAccounts(c.env);
  const integrations = accounts
    .map(accountToIntegration)
    .filter((x): x is NonNullable<typeof x> => !!x);
  return c.json({ integrations });
});

app.get('/integrations/customers', (c) =>
  // ponytail: no customer grouping yet
  c.json([])
);

app.get('/integrations/plug/list', (c) =>
  // ponytail: plugs not implemented
  c.json({ plugs: [] })
);

app.get('/integrations/:id/plugs', (c) =>
  // ponytail: plugs not implemented
  c.json([])
);

app.post('/integrations/:id/plugs', (c) => c.json({ ok: true }));
app.put('/integrations/plugs/:id/activate', (c) => c.json({ ok: true }));

app.get('/integrations/:identifier/internal-plugs', (c) =>
  // ponytail: no internal plugs
  c.json({ internalPlugs: [] })
);

app.get('/integrations/social/:integration', (c) =>
  // ponytail: OAuth connect not wired in slice 1 — channels come from Zernio already
  c.json({ err: true })
);

app.post('/integrations/social-connect/:integration', (c) =>
  c.json({ err: true }, 400)
);

app.post('/integrations/provider/:id/connect', (c) => c.json({ ok: true }));
app.post('/integrations/disable', (c) => c.json({ ok: true }));
app.post('/integrations/enable', (c) => c.json({ ok: true }));
app.delete('/integrations', (c) => c.json({ ok: true }));
app.put('/integrations/:id/group', (c) => c.json({ ok: true }));
app.put('/integrations/:id/customer-name', (c) => c.json({ ok: true }));
app.post('/integrations/:id/settings', (c) => c.json({ ok: true }));
app.post('/integrations/:id/nickname', (c) => c.json({ name: '', url: '' }));
app.post('/integrations/:id/time', (c) => c.json({ ok: true }));
app.post('/integrations/function', (c) => c.json(false));
app.post('/integrations/mentions', (c) => c.json({ none: true }));

/** Posts — live Zernio (slice 2). */
app.get('/posts', async (c) => {
  const startDate = c.req.query('startDate') || undefined;
  const endDate = c.req.query('endDate') || undefined;
  const posts = await buildCalendarPosts(c.env, { startDate, endDate });
  return c.json(minifyPosts({ posts }));
});

app.get('/posts/list', async (c) => {
  const page = Number(c.req.query('page') || 0);
  const limit = Number(c.req.query('limit') || 100);
  const state = c.req.query('state') || 'all';
  const data = await buildPostsList(c.env, { page, limit, state });
  return c.json(minifyPostsList(data));
});

app.get('/posts/old', (c) => c.json([]));
app.get('/posts/tags', (c) => c.json({ tags: [] }));
app.post('/posts/tags', (c) => c.json({ id: 'stub-tag' }));
app.put('/posts/tags/:id', (c) => c.json({ id: c.req.param('id') }));
app.delete('/posts/tags/:id', (c) => c.json({ ok: true }));

app.get('/posts/find-slot', (c) =>
  c.json({ date: new Date(Date.now() + 3600_000).toISOString() })
);
app.get('/posts/find-slot/:id', (c) =>
  c.json({ date: new Date(Date.now() + 3600_000).toISOString() })
);

app.get('/posts/group/:group', async (c) => {
  const payload = await getGroupPayload(c.env, c.req.param('group'));
  if (!payload) return c.json(null);
  return c.json(payload);
});

app.get('/posts/:id', async (c) => {
  const payload = await getGroupPayload(c.env, c.req.param('id'));
  if (!payload) return c.json(null);
  return c.json(payload.posts?.[0] || null);
});

// ponytail: shortlink click tracking is not wired up. `clicks` must stay an
// ARRAY — statistics.tsx maps over it, so a number crashes the modal.
app.get('/posts/:id/statistics', (c) => c.json({ clicks: [] }));
app.get('/posts/:id/missing', (c) => c.json([]));

app.post('/posts', async (c) => {
  let body: CreatePostBody;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ message: 'Invalid body' }, 400);
  }
  try {
    const result = await createOrUpdateFromPostiz(c.env, body);
    return c.json(result);
  } catch (err: any) {
    const status = (err?.status as number) || 500;
    return c.json(
      {
        message: err?.message || 'Failed to create post',
        provider: err?.provider,
        name: err?.name,
      },
      status as 400
    );
  }
});

app.post('/posts/valid', async (c) => {
  let body: CreatePostBody;
  try {
    body = await c.req.json();
  } catch {
    return c.json([], 400);
  }
  const results = await validateCreatePosts(c.env, body);
  return c.json(results);
});

app.post('/posts/should-shortlink', (c) => c.json({ ask: false }));
app.post('/posts/separate-posts', async (c) => {
  // ponytail: naive split stub
  const body = await c.req.json().catch(() => ({ content: '' }));
  return c.json({ posts: [body.content || ''] });
});

app.delete('/posts/:group', async (c) => {
  await deleteByGroup(c.env, c.req.param('group'));
  return c.json({ ok: true });
});

app.put('/posts/:id/date', async (c) => {
  let body: { date?: string; action?: string; republish?: boolean } = {};
  try {
    body = await c.req.json();
  } catch {
    return c.json({ message: 'Invalid body' }, 400);
  }
  try {
    // Default action must be 'update' (must NOT republish).
    if (!body.action) body.action = 'update';
    return c.json(await changePostDate(c.env, c.req.param('id'), body));
  } catch (err: any) {
    const status = (err?.status as number) || 500;
    // Frontend treats HTTP 500 as drag-drop failure.
    return c.json({ message: err?.message || 'Failed to change date' }, status as 500);
  }
});

app.put('/posts/:id/release-id', (c) => c.json({ ok: true }));
app.post('/posts/:id/comments', (c) => c.json({ id: 'stub' }));

/** LOCAL stubs the launches shell hits. */
app.get('/sets', (c) => c.json([]));
app.post('/sets', (c) => c.json({ id: 'stub-set' }));
app.delete('/sets/:id', (c) => c.json({ ok: true }));

app.get('/signatures', (c) => c.json([]));
app.get('/signatures/default', (c) => c.json({}));
app.post('/signatures', (c) => c.json({ id: 'stub-sig' }));
app.put('/signatures/:id', (c) => c.json({ id: c.req.param('id') }));
app.delete('/signatures/:id', (c) => c.json({ ok: true }));

// ponytail: no notification store. The bell panel reads `notifications` and
// `lastReadNotifications` from THIS route (not /notifications/list), so all
// three fields have to be here or the dropdown throws on .map().
app.get('/notifications', (c) =>
  c.json({
    total: 0,
    lastReadNotifications: new Date().toISOString(),
    notifications: [],
  })
);
app.get('/notifications/list', (c) =>
  c.json({ lastReadNotifications: new Date().toISOString(), notifications: [] })
);

app.get('/settings/team', (c) =>
  c.json({
    users: [
      {
        role: 'SUPERADMIN',
        user: {
          id: SLICE1_USER.id,
          email: c.env.AUTH_EMAIL,
        },
      },
    ],
  })
);
app.post('/settings/team', (c) => c.json({ url: '' }));
app.delete('/settings/team/:id', (c) => c.json({ ok: true }));
app.get('/settings/shortlink', (c) => c.json({ shortlink: 'NO' }));
app.post('/settings/shortlink', (c) => c.json({ shortlink: 'NO' }));

/** Media library (D1 metadata + Zernio R2 bytes). */
app.get('/media', async (c) => {
  try {
    return c.json(await listMedia(c.env, c.req.query('page')));
  } catch (err: any) {
    return c.json({ message: err?.message || 'Failed to list media' }, 500);
  }
});

app.post('/media/upload-server', async (c) => {
  try {
    // Reject on Content-Length BEFORE parsing. parseBody buffers the whole
    // upload, and a Worker only has ~128MB of memory, so an oversized file
    // killed the isolate before it could answer — the browser saw a network
    // error instead of a size message.
    const declared = Number(c.req.header('content-length') || 0);
    if (declared > MAX_UPLOAD_BYTES) {
      return c.json(
        {
          message: `File is ${mbLabel(declared)}MB. The maximum upload size is ${mbLabel(
            MAX_UPLOAD_BYTES
          )}MB.`,
        },
        413
      );
    }

    const body = await c.req.parseBody({ all: true });
    const raw = body['file'];
    const file = Array.isArray(raw) ? raw[0] : raw;
    if (!(file instanceof File)) {
      return c.json({ message: 'multipart field "file" is required' }, 400);
    }
    return c.json(await uploadServer(c.env, file));
  } catch (err: any) {
    const status = Number(err?.status);
    // Pass through any status we deliberately set (4xx client errors, plus 502
    // for a failed Zernio call). Anything else is a genuine bug -> 500.
    const code =
      (status >= 400 && status < 500) || status === 502 ? status : 500;
    return c.json({ message: err?.message || 'Upload failed' }, code as 500);
  }
});

app.post('/media/save-media', async (c) => {
  let body: {
    path?: string;
    url?: string;
    name?: string;
    originalName?: string;
  } = {};
  try {
    body = await c.req.json();
  } catch {
    return c.json(false);
  }
  try {
    const saved = await saveMediaFromUrl(c.env, body);
    return c.json(saved);
  } catch (err: any) {
    return c.json({ message: err?.message || 'save-media failed' }, 500);
  }
});

app.post('/media/information', async (c) => {
  let body: { id?: string } = {};
  try {
    body = await c.req.json();
  } catch {
    return c.json({ message: 'Invalid body' }, 400);
  }
  try {
    const row = await mediaInformation(c.env, body);
    if (!row) return c.json({ message: 'Not found' }, 404);
    return c.json(row);
  } catch (err: any) {
    return c.json({ message: err?.message || 'information failed' }, 500);
  }
});

app.delete('/media/:id', async (c) => {
  try {
    return c.json(await deleteMedia(c.env, c.req.param('id')));
  } catch (err: any) {
    return c.json({ message: err?.message || 'Delete failed' }, 500);
  }
});

app.get('/media/video-options', (c) => c.json([]));

app.get('/webhooks', (c) => c.json([]));
app.get('/autopost', (c) => c.json([]));

app.get('/announcements', (c) =>
  // ponytail: DROP announcements
  c.json([])
);

// Orphaned GitHub-product analytics (no Nest routes) — keep empty stubs.
app.get('/analytics', (c) => c.json([]));
app.get('/analytics/trending', (c) => c.json([]));
app.post('/analytics/stars', (c) => c.json({ list: [], total: 0 }));

// Per-post before /:integration so "post" is never treated as an integration id.
app.get('/analytics/post/:postId', async (c) => {
  try {
    const body = await getPostAnalytics(
      c.env,
      c.req.param('postId'),
      c.req.query('date')
    );
    return c.json(body);
  } catch (e) {
    console.error('analytics/post failed', e);
    return c.json([]);
  }
});

// Slice 5 — YouTube panels (specific paths before /:integration).
app.get('/analytics/:integration/demographics', async (c) => {
  try {
    return c.json(
      await getYoutubeDemographics(
        c.env,
        c.req.param('integration'),
        c.req.query('date')
      )
    );
  } catch (e) {
    console.error('analytics/demographics failed', e);
    return c.json({ age: [], gender: [], country: [] });
  }
});

app.get('/analytics/:integration/frequency', async (c) => {
  try {
    return c.json(
      await getYoutubeFrequency(
        c.env,
        c.req.param('integration'),
        c.req.query('date')
      )
    );
  } catch (e) {
    console.error('analytics/frequency failed', e);
    return c.json({ frequency: [] });
  }
});

app.get('/analytics/:integration/decay', async (c) => {
  try {
    return c.json(
      await getYoutubeDecay(
        c.env,
        c.req.param('integration'),
        c.req.query('date')
      )
    );
  } catch (e) {
    console.error('analytics/decay failed', e);
    return c.json({ buckets: [] });
  }
});

app.get('/analytics/:integration/videos', async (c) => {
  try {
    return c.json(await listYoutubeVideos(c.env, c.req.param('integration')));
  } catch (e) {
    console.error('analytics/videos failed', e);
    return c.json({ videos: [] });
  }
});

app.get('/analytics/:integration/retention', async (c) => {
  try {
    return c.json(
      await getYoutubeRetention(
        c.env,
        c.req.param('integration'),
        c.req.query('videoId')
      )
    );
  } catch (e) {
    console.error('analytics/retention failed', e);
    return c.json({
      title: '',
      durationSeconds: 0,
      hasAnalyticsScope: false,
      curve: [],
    });
  }
});

app.get('/analytics/:integration', async (c) => {
  try {
    const body = await getIntegrationAnalytics(
      c.env,
      c.req.param('integration'),
      c.req.query('date')
    );
    // Always an array — RenderAnalytics does data.map / data.length.
    return c.json(Array.isArray(body) ? body : []);
  } catch (e) {
    console.error('analytics/:integration failed', e);
    return c.json([]);
  }
});

app.get('/billing/portal', (c) =>
  // ponytail: DROP billing
  c.json({ portal: '' })
);
app.get('/billing/check-discount', (c) => c.json({ offerCoupon: false }));
app.get('/billing/is-trial-finished', (c) => c.json({ finished: true }));
app.get('/billing/check/:id', (c) => c.json({ status: 1 }));
app.post('/billing/embedded', (c) => c.json({ blocked: true }));
app.post('/billing/subscribe', (c) => c.json({ blocked: true }));
app.post('/billing/prorate', (c) => c.json({ price: 0 }));
app.post('/billing/cancel', (c) => c.json({ id: '' }));
app.post('/billing/finish-trial', (c) => c.json({ finish: true }));

app.get('/third-party/list', (c) => c.json([]));
app.get('/third-party', (c) => c.json([]));

app.get('/copilot/list', (c) => c.json({ threads: [] }));
app.get('/copilot/:thread/list', (c) =>
  // ponytail: no copilot memory yet
  c.json({ messages: [] })
);
app.get('/copilot/credits', (c) => c.json({ credits: 0 }));
app.post('/copilot/chat', (c) =>
  // ponytail: CopilotKit stream not wired — empty 200 so the shell does not retry-spam
  c.body(null, 200)
);
app.post('/copilot/agent', (c) => c.body(null, 200));

app.get('/comments/:isoDate', (c) =>
  // ponytail: calendar sticky notes not persisted yet
  c.json([])
);
app.post('/comments', (c) => c.json({ id: 'stub-comment' }));
app.put('/comments/:id', (c) => c.json({ ok: true }));
app.post('/comments/:id', (c) => c.json({ id: 'stub-reply' }));
app.delete('/comments/:id', (c) => c.json({ ok: true }));

app.get('/public/t', (c) => c.json({ track: 'slice1' }));

app.notFound((c) => {
  console.log(`[404] ${c.req.method} ${new URL(c.req.url).pathname}`);
  return c.json({ message: 'Not Found', path: new URL(c.req.url).pathname }, 404);
});

app.onError((err, c) => {
  console.error('[error]', err);
  return c.json({ message: err.message || 'Internal Error' }, 500);
});

export default app;
