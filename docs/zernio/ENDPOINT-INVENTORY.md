# Frontend → Backend Endpoint Inventory

> Spec for the Cloudflare Workers replacement backend that keeps the **unchanged** Next.js frontend (`apps/frontend`) working while NestJS (`apps/backend`) and Temporal (`apps/orchestrator`) are removed.
>
> Branch analyzed: `zernio-backend`
> Generated from frontend `useFetch` / `internalFetch` call sites + matching NestJS controllers under `apps/backend/src/api/routes/`.

## How the frontend talks to the backend

| Mechanism | Base URL | Used for |
|---|---|---|
| `useFetch()` (`@gitroom/helpers/utils/custom.fetch`) | `NEXT_PUBLIC_BACKEND_URL` | Almost all client calls |
| `internalFetch` (server / proxy) | `BACKEND_INTERNAL_URL` | Auth page gate, public preview, invite `join-org` |
| CopilotKit | `backendUrl + '/copilot/chat'` or `'/copilot/agent'` | AI chat streams (not `useFetch`) |
| Uppy XHR | `backendUrl + '/media/upload-server'` and `/media/:endpoint` | Multipart uploads |

**No global `/api` prefix.** Controllers mount at the Nest root (`/posts`, `/user`, …).

**Auth transport:** cookie `auth` (and/or header `auth`), org cookie/header `showorg`, optional `impersonate`. `credentials: 'include'` when secured.

**Response headers the frontend specially handles** (`layout.context.tsx` `afterRequest`):

| Header / status | Frontend behavior |
|---|---|
| `reload` | Full page reload (after login / org switch) |
| `onboarding` | Redirect to `/launches?onboarding=true` (or `/analytics` if non-general) |
| `activate` | After register → `/auth/activate` |
| `auth` / `showorg` / `impersonate` | Set cookies when `NOT_SECURED` |
| `logout` or HTTP 401 | Clear cookies, go `/` |
| HTTP 402 | Payment-required dialog → `/billing` |
| HTTP 406 | Trial-finish dialog → `/billing?finishTrial=true` |

---

## Critical non-obvious response contracts

These will break the UI if the Workers backend returns a “reasonable” but different shape.

1. **`GET /user/self`** — App shell blocks render until this returns. Frontend wraps it in `ContextWrapper` and maps `tier` string → `pricing[tier]` object. Required fields: `id`, `email`, `orgId`, `tier` (`FREE`\|`STANDARD`\|`PRO`\|`ULTIMATE`\|`TEAM`), `role` (`USER`\|`ADMIN`\|`SUPERADMIN`), `totalChannels`, `publicApi`, `admin`, `impersonate`, `allowTrial`, `isTrailing`, `isLifetime`, `streakSince`. `tier === 'FREE'` gates billing CTAs and menu items.

2. **`GET /posts` and `GET /posts/list`** — Responses are **minified** (`libraries/helpers/src/utils/posts.list.minify.ts`). Frontend expands via `expandPosts` / `expandPostsList`. Calendar expects `{ p: [...] }` (not `{ posts }`). List expects `{ p, t, pg, l, hm }`. Post keys: `i,c,d,u,ri,s,g,tg,n,iv,ad,cm`. Integration nested: `i,pi,n,p`. Tags: `t` → `{i,n,c,...}`.

3. **`GET /integrations/list`** — Must return `{ integrations: [...] }` (not a bare array). Fields driving UI: `disabled`, `inBetweenSteps`, `refreshNeeded`, `editor`, `stripLinks`, `isCustomFields`/`customFields`, `changeProfilePicture`, `changeNickName`, `time` (parsed posting times), `customer`, `additionalSettings` (JSON string), `picture`, `identifier`, `display`.

4. **`POST /posts/valid`** — Array of per-channel results; frontend shows errors from `emptyContent`, `valid`, `settingsError`, `errors`, `tooLong`, plus `identifier`/`name` for labels.

5. **`POST /posts` body** — `CreatePostDto`-shaped: `{ type: 'draft'|'schedule'|'now'|'update', date, tags, shortLink, inter?, republish?, posts: [{ integration:{id}, value:[{content,id?,delay?,image:MediaDto[]}], group?, settings }] }`. Server fills `settings.__type` from provider. Success returns `[{ postId, integration }]`. Validation failures throw `PostValidationException` with `{ provider, name, error }`.

6. **`GET /integrations/social/:integration`** — `{ url }` to open OAuth; `{ err: true }` on failure.

7. **`POST /auth/login`** — 400 body text `"User is not activated"` triggers resend-activation UI (not JSON).

8. **`PUT /posts/:id/date`** — Body `{ date, action?: 'schedule'|'update', republish? }`. Default `action` must be `'update'` (must not republish by accident). Frontend treats HTTP 500 as drag-drop failure.

9. **Shortlink preference** — `GET /settings/shortlink` → `{ shortlink: 'ASK'|'YES'|'NO' }` controls whether `POST /posts/should-shortlink` prompt appears in the composer.

10. **Orphaned frontend routes** (called by UI, **no matching Nest controller on this branch**): `/comments/*`, `/settings/github*`, `/settings/organizations/:id`, `/settings/repository/:id`, `/billing/lifetime`, `/analytics` (root), `/analytics/trending`, `/analytics/stars`. Listed under DROP with notes.

---

## Bucket definitions

| Bucket | Meaning for Workers backend |
|---|---|
| **ZERNIO** | Proxy / adapt to the hosted Zernio API (channels, publish/schedule, social analytics, social comments/DMs-style interactions) |
| **LOCAL** | Needs our own persistence (auth, users/orgs/teams, drafts/tags/sets, settings, notifications, media metadata/storage, webhooks/autopost config, signatures) |
| **DROP** | Not required for an OSS/self-host Zernio fork (billing/Stripe, admin/impersonation, announcements, enterprise, monitor, approved-apps, third-party media vendors, Chatbase, GitHub-stars product analytics, orphaned routes) |

> **Draft nuance:** Today drafts and schedules share `POST /posts`. User intent says drafts are LOCAL and scheduling is ZERNIO — implement as one URL that branches internally (`type === 'draft'` → local DB; otherwise → Zernio), unless you later split the contract.

---

# ZERNIO

| Method | Path | Request | Response | Frontend call sites | Notes |
|---|---|---|---|---|---|
| GET | `/integrations` | — | Catalog of available social providers (identifier, name, toolTip, …) | `launches/add.provider.component.tsx`, `onboarding/onboarding.modal.tsx`, `new-layout/mobile.integration.tsx` | From `NoAuthIntegrationsController`. Drives “Add channel” grid. |
| GET | `/integrations/list` | — | `{ integrations: [{ name, id, internalId, disabled, editor, stripLinks, picture, identifier, inBetweenSteps, refreshNeeded, isCustomFields, customFields?, display, type, time, changeProfilePicture, changeNickName, customer, additionalSettings }] }` | Many: `agent.tsx`, `autopost.tsx`, `plugs.tsx`, `webhooks.tsx`, `platform.analytics.tsx`, `use.integration.list`, `continue.provider`, onboarding, sets | **Non-obvious:** wrap in `integrations`; `inBetweenSteps` / `refreshNeeded` drive continue-connect / refresh UX. |
| GET | `/integrations/social/:integration` | Query: `refresh?`, `externalUrl?`, `redirectUrl?`, `onboarding?` | `{ url: string }` or `{ err: true }` | `add.provider.component.tsx`, `launches.component.tsx`, `render.analytics.tsx` | Starts OAuth; opens `url`. Policy: CHANNEL. |
| POST | `/integrations/social-connect/:integration` | **`ConnectIntegrationDto`**: `state`, `code`, `timezone`, `refresh?` | Safe integration fields + `onboarding`, `pages[]`, optional `returnURL`, optional `extensionToken`. 412 on trailing duplicate | `launches/continue.integration.tsx` | Completes OAuth callback. |
| POST | `/integrations/provider/:id/connect` | Body: provider page-selection form (`any`) | Saved page / continue result | `layout/continue.provider.tsx` | Multi-step providers (FB pages, etc.). |
| POST | `/integrations/disable` | `{ id }` | disable result | `launches/menu/menu.tsx` | |
| POST | `/integrations/enable` | `{ id }` | enable result | `launches/menu/menu.tsx` | Enforces channel quota from subscription today — Workers must decide quota policy. |
| DELETE | `/integrations` | `{ id }` | delete result; frontend treats **406** specially via global handler | `launches/menu/menu.tsx` | Also deletes posts for channel server-side today. |
| PUT | `/integrations/:id/group` | `{ group }` | update result | `launches/launches.component.tsx` | Channel grouping UI. |
| PUT | `/integrations/:id/customer-name` | `{ name }` (`''` clears) | update result | `launches/customer.modal.tsx` | |
| GET | `/integrations/customers` | — | customer list | `launches/customer.modal.tsx` | |
| POST | `/integrations/:id/settings` | `{ additionalSettings: string }` (JSON string) | void | `launches/settings.modal.tsx` | |
| POST | `/integrations/:id/nickname` | `{ name, picture }` | updated name/url | `launches/bot.picture.tsx` | Calls provider changeNickname / changeProfilePicture. |
| POST | `/integrations/:id/time` | **`IntegrationTimeDto`**: `{ time: [{ time: number }] }` | set times result | `launches/time.table.tsx` | Posting-time slots. |
| POST | `/integrations/function` | **`IntegrationFunctionDto`**: `{ name, id, data }` | Provider-specific result or `false` | `use.custom.provider.function.ts`, `linkedin.component.tsx` | Generic provider method bridge — **must stay generic** (no facebook-ifs in core). |
| POST | `/integrations/mentions` | Same DTO; typically `{ name:'mention', id, data:{ query } }` | `[{ id, image, label }]` or `{ none: true }` | `new-launch/editor.tsx` | Autocomplete in composer. |
| GET | `/integrations/:identifier/internal-plugs` | — | Internal plug definitions for provider | `new-launch/providers/high.order.provider.tsx` | Settings UI for internal plugs. |
| GET | `/integrations/plug/list` | — | `{ plugs }` | `plugs/plugs.tsx` | Plug catalog. |
| GET | `/integrations/:id/plugs` | — | plugs for channel | `plugs/plug.tsx` | |
| POST | `/integrations/:id/plugs` | **`PlugDto`**: `{ func, fields: [{ name, value }] }` | create/update plug | `plugs/plug.tsx` | Config may be LOCAL storage; execution was Temporal — classify runtime later. Listed ZERNIO because plugs act on live social posts. |
| PUT | `/integrations/plugs/:id/activate` | `{ status: boolean }` | activation result | `plugs/plug.tsx` | |
| GET | `/integrations/telegram/updates` | Query: `word`, `id?` | Telegram bot id helper | `launches/web3/providers/telegram.provider.tsx` | Connect helper. |
| POST | `/integrations/moltbook/register` | `{ name, description }` | `{ apiKey, claimUrl, verificationCode }` or `{ error }` | `moltbook.provider.tsx` | |
| GET | `/integrations/moltbook/status` | Query: `apiKey` | `{ claimed: boolean }` | `moltbook.provider.tsx` | |
| GET | `/posts` | Query **`GetPostsDto`**: `startDate`, `endDate`, `customer?` | **Minified** `{ p: PostItem[] }` | `launches/calendar.context.tsx` | Calendar. Must minify or frontend expand breaks. |
| GET | `/posts/list` | Query **`GetPostsListDto`**: `page?`, `limit?`, `customer?`, `state?`=`all\|scheduled\|draft\|published` | **Minified** `{ p, t, pg, l, hm }` | `calendar.context.tsx` | List view. |
| GET | `/posts/old` | Query: `date` | Old posts for mention/`(post:id)` picker | `post-url-selector/post.url.selector.tsx` | |
| GET | `/posts/group/:group` | — | Posts in group (edit/duplicate) | `launches/calendar.tsx` | |
| GET | `/posts/:id` | — | Single post | (group path used more often) | |
| POST | `/posts` | Raw → mapped **`CreatePostDto`** (see above). Also debug import payload | `[{ postId, integration }]` or validation exception | `new-launch/manage.modal.tsx`, `import-debug-post.modal.tsx` | **Core schedule/publish.** Drafts: prefer local branch. Policy: POSTS_PER_MONTH today. |
| DELETE | `/posts/:group` | — | delete group | `manage.modal.tsx`, `calendar.tsx` | |
| PUT | `/posts/:id/date` | `{ date, action?: 'schedule'|'update', republish? }` | change-date result | `calendar.tsx` | Drag-drop reschedule. Default action `update`. |
| POST | `/posts/valid` | `{ posts: [...] }` (same shape as create) | Per-item validation array | `manage.modal.tsx` | Pre-submit gate. |
| GET | `/posts/find-slot` | — | `{ date: ISO string }` | `new.post.tsx`, `calendar.tsx`, `standalone.modal.tsx` | Next free slot. |
| GET | `/posts/find-slot/:id` | — | `{ date }` for integration | `menu/menu.tsx` | |
| GET | `/posts/:id/statistics` | — | `{ clicks }` (and related) | `launches/statistics.tsx` | |
| GET | `/posts/:id/missing` | — | Missing release options | `missing-release.modal.tsx` | |
| PUT | `/posts/:id/release-id` | `{ releaseId }` | update result | `missing-release.modal.tsx` | Ties post to platform release id for stats. |
| POST | `/posts/:id/comments` | `{ comment }` | created comment | `preview/comments.components.tsx` | **Social** comment on published post (not calendar sticky notes). |
| GET | `/analytics/:integration` | Query: `date` | Provider analytics series | `platform-analytics/render.analytics.tsx` | Charts. |
| GET | `/analytics/post/:postId` | Query: `date` (days, numeric) | Post analytics | `launches/statistics.tsx` | |
| GET | `/public/posts/:id` | — | Post tree; integration trimmed to `{ id, name, picture, providerIdentifier, profile }` | `app/(app)/(preview)/p/[id]/page.tsx` (`internalFetch`) | Public preview. |
| GET | `/public/posts/:id/comments` | — | `{ comments }` | `preview/comments.components.tsx` | Public comments list. |

---

# LOCAL

| Method | Path | Request | Response | Frontend call sites | Notes |
|---|---|---|---|---|---|
| GET | `/auth/can-register` | — | `{ register: boolean }` | `app/(app)/auth/page.tsx` (`internalFetch`) | Gates signup UI. |
| POST | `/auth/register` | **`CreateOrgUserDto`**: `email?`, `password?`, `company`, `provider`, `providerToken?`, `datafast_visitor_id?` | `{ activate:true }` + `activate` header, or `{ register:true }` + `auth` cookie + `onboarding` | `auth/register.tsx` | |
| POST | `/auth/login` | **`LoginUserDto`**: `email`, `password?`, `provider`, `providerToken?` | `{ login:true }` + `auth` cookie + `reload` header; 400 text errors | `auth/login.tsx` | Special-case `"User is not activated"`. |
| POST | `/auth/forgot` | **`ForgotPasswordDto`**: `email` (+ frontend sends `provider:'LOCAL'`) | `{ forgot: true\|false }` | `auth/forgot.tsx` | |
| POST | `/auth/forgot-return` | **`ForgotReturnPasswordDto`**: `password`, `repeatPassword`, `token` | `{ reset: boolean }` | `auth/forgot-return.tsx` | |
| POST | `/auth/activate` | `{ code, datafast_visitor_id? }` | `{ can: true\|false }` + cookie on success | `auth/after.activate.tsx` | |
| POST | `/auth/resend-activation` | **`ResendActivationDto`**: `email` | `{ success, message? }` | `auth/activate.tsx` | |
| GET | `/auth/oauth/:provider` | Query passthrough | Plain-text OAuth URL string | `providers/github|google|apple|oauth.provider.tsx`; wallet uses `?publicKey=` | Providers: `GITHUB`, `GOOGLE`, `APPLE`, `GENERIC`, `WALLET`. |
| POST | `/auth/oauth/:provider/exists` | `{ code, state, redirect_uri? }` | `{ token }` or `{ login:true }` + cookie | `auth/register.tsx` | Continues OAuth registration. |
| GET | `/user/self` | — | User + `{ orgId, totalChannels, tier, role, isLifetime, admin, impersonate, isTrailing, allowTrial, streakSince, publicApi }` | `new-layout/layout.component.tsx`, `preview/preview.wrapper.tsx` | **Required for app shell.** See critical contracts. |
| GET | `/user/personal` | — | `{ id, name, bio, picture:{id,path} }` | `layout/settings.component.tsx` | |
| POST | `/user/personal` | **`UserDetailDto`**: `fullname`, `bio?`, `picture?: MediaDto` | void | `layout/settings.component.tsx` | |
| GET | `/user/email-notifications` | — | `{ sendSuccessEmails, sendFailureEmails, sendStreakEmails }` | `settings/email-notifications.component.tsx` | |
| POST | `/user/email-notifications` | **`EmailNotificationsDto`** (same three booleans) | update result | same | |
| GET | `/user/organizations` | — | Orgs for user | `organization.selector.tsx`, `public-api/public.component.tsx` | Hide selector if length===1. |
| POST | `/user/change-org` | `{ id }` | 200 + `showorg` cookie | `organization.selector.tsx` | |
| POST | `/user/join-org` | `{ org }` (invite JWT) | `{ id }` | `proxy.ts` (`internalFetch`) | Invite accept. |
| POST | `/user/api-key/rotate` | — | new API key (also mutates `/user/self`) | `public-api/public.component.tsx` | Public API key for org. |
| POST | `/user/logout` | — | clears cookies | `layout/logout.component.tsx` | |
| POST | `/user/delete-account` | — | logout / redirect | `settings/delete-account.component.tsx` | |
| POST | `/user/t` | `{ tt: TrackEnum, additional?, fbclid? }` | `{ track }` | `libraries/react-shared-libraries/.../use.track.tsx` | Logged-in analytics pixel id. |
| GET | `/oauth/authorize` | Query **`AuthorizeOAuthQueryDto`**: `client_id`, `response_type`, `state?`, `redirect_uri?`, `code_challenge?`, `code_challenge_method?`, `scope?` | `{ app:{ name, description, picture, clientId, redirectUrl }, state }` | `app/(app)/oauth/authorize/page.tsx` | Consent screen. |
| POST | `/oauth/authorize` | **`ApproveOAuthDto`**: `client_id`, `action`=`approve\|deny`, `state?`, … | `{ redirect }` | same | Authenticated approve/deny. |
| GET | `/user/oauth-app` | — | app without secret, or `false` | `developer/developer.component.tsx` | Self-host public API apps. |
| POST | `/user/oauth-app` | **`CreateOAuthAppDto`**: `name`, `description?`, `pictureId?`, `redirectUrl` | app + plaintext `clientSecret` once | same | |
| PUT | `/user/oauth-app` | **`UpdateOAuthAppDto`** (optional fields) | updated app | same | |
| DELETE | `/user/oauth-app` | — | `{ success: true }` | same | |
| POST | `/user/oauth-app/rotate-secret` | — | `{ clientSecret }` | same | |
| GET | `/settings/team` | — | `{ users: [{ role, user:{ email, id, … } }] }` | `settings/teams.component.tsx` | Policies TEAM_MEMBERS/ADMIN. |
| POST | `/settings/team` | **`AddTeamMemberDto`**: `email?`, `role`=`USER\|ADMIN`, `sendEmail` | `{ url }` invite link | same | |
| DELETE | `/settings/team/:id` | — | deleted membership | same | |
| GET | `/settings/shortlink` | — | `{ shortlink: 'ASK'\|'YES'\|'NO' }` | `settings/shortlink-preference.component.tsx` | Drives composer shortlink prompt. |
| POST | `/settings/shortlink` | **`ShortlinkPreferenceDto`**: `{ shortlink }` | updated org | same | |
| POST | `/posts/should-shortlink` | `{ messages: string[] }` | `{ ask: boolean }` | `manage.modal.tsx` | Content heuristic; preference is LOCAL. |
| POST | `/posts/separate-posts` | `{ content, len }` | split chunks `{ posts }` | `launches/separate.post.tsx` | Local text utility. |
| GET | `/posts/tags` | — | `{ tags }` | `launches/tags.component.tsx` | |
| POST | `/posts/tags` | **`CreateTagDto`**: `name`, `color` | created tag | same | |
| PUT | `/posts/tags/:id` | `CreateTagDto` | updated tag | same | |
| DELETE | `/posts/tags/:id` | — | delete result | same | |
| GET | `/sets` | — | `Sets[]` `{ id, name, content, … }` | `sets/sets.tsx`, `calendar.context.tsx` | Saved post templates. |
| POST | `/sets` | **`SetsDto`**: `id?`, `name`, `content` | `{ id }` | `sets/sets.tsx` | |
| DELETE | `/sets/:id` | — | delete | same | (PUT `/sets` exists in Nest; frontend uses POST upsert) |
| GET | `/signatures` | — | signatures list | `settings/signatures.component.tsx` | |
| GET | `/signatures/default` | — | default signature or `{}` | `calendar.context.tsx` | Auto-append in composer. |
| POST | `/signatures` | **`SignatureDto`**: `content`, `autoAdd` | `{ id }` | `signatures.component.tsx` | |
| PUT | `/signatures/:id` | `SignatureDto` | `{ id }` | same | |
| DELETE | `/signatures/:id` | — | soft-delete | same | |
| GET | `/notifications` | — | `{ total }` unread | `notifications/notification.component.tsx` | Badge; UI optimistically zeros on open. |
| GET | `/notifications/list` | — | `{ lastReadNotifications, notifications:[{ createdAt, content }] }` | same | Marks read. |
| GET | `/media` | Query: `page`, `search?` | `{ pages, results:[{ id, name, originalName, path, thumbnail, alt, thumbnailTimestamp }] }` | `media/media.component.tsx` | Media library. |
| DELETE | `/media/:id` | — | delete | same | |
| POST | `/media/save-media` | `{ name, originalName }` | saved media or `false` | `media/new.uploader.tsx` | After cloud upload. |
| POST | `/media/upload-simple` | multipart `file`, optional `preventSave` | media or `{ path }` | `launches/polonto.tsx`, media settings | |
| POST | `/media/upload-server` | multipart `file` | saved media | Uppy XHR (not useFetch) | |
| POST | `/media/information` | **`SaveMediaInformationDto`**: `id`, `alt`, `thumbnail`, `thumbnailTimestamp` | updated media | media settings | |
| POST | `/media/:endpoint` | R2 multipart passthrough (`create-multipart-upload`, `list-parts`, `sign-part`, `abort-multipart-upload`, `complete-multipart-upload`) | uploader response; complete may include `saved` | `libraries/react-shared-libraries/.../uppy.upload.ts` | |
| GET | `/media/video-options` | — | video option list | `launches/ai.video.tsx` | Filter `placement==='text-to-image'` client-side. |
| GET | `/webhooks` | — | webhooks + nested integrations | `webhooks/webhooks.tsx` | |
| POST | `/webhooks` | **`WebhooksDto`**: `id?`, `name`, `url`, `integrations:[{id}]` | `{ id }` | same | |
| PUT | `/webhooks` | **`UpdateDto`**: `id`, `name`, `url`, `integrations` | `{ id }` | same | |
| DELETE | `/webhooks/:id` | — | soft-delete | same | |
| POST | `/webhooks/send` | Query `url`; body sample payload | `{ send: true }` | same | Test ping. |
| GET | `/autopost` | — | autopost rules | `autopost/autopost.tsx` | RSS→post rules (config LOCAL; publish via Zernio). |
| POST | `/autopost` | **`AutopostDto`**: `title`, `content?`, `lastUrl?`, `onSlot`, `syncLast`, `url`, `active`, `addPicture`, `generateContent`, `integrations:[{id}]` | `{ id, active }` | same | |
| PUT | `/autopost/:id` | `AutopostDto` | `{ id, active }` | same | |
| DELETE | `/autopost/:id` | — | soft-delete | same | |
| POST | `/autopost/:id/active` | `{ active: boolean }` | updated row | same | |
| POST | `/autopost/send` | Query `url` | `{ success, date?, url?, description? }` or `{ success:false }` | same | RSS validation. |
| GET | `/comments/:isoDate` | — | `Comments[]` (expected) | `launches/comments/comment.component.tsx` | **Calendar sticky notes.** Backend controller **missing** on this branch — reimplement locally (`AddCommentDto`: `content`, `date`). |
| POST | `/comments` | `{ content, date }` | `{ id }` | same | Orphaned; LOCAL. |
| PUT | `/comments/:id` | `{ content, date }` | — | same | Orphaned; LOCAL. |
| POST | `/comments/:id` | `{ content, date }` | `{ id }` (reply) | same | Orphaned; LOCAL. |
| DELETE | `/comments/:id` | — | — | same | Orphaned; LOCAL. |
| POST | `/posts/generator` | **`GeneratorDto`**: `research`, `isPicture`, `format`, `tone` | **NDJSON stream** of agent events; errors `{ name:'error', error:true, message }` | `launches/generator/generator.tsx` | Optional AI; keep if self-host wants generator. |
| POST | `/posts/generator/draft` | **`CreateGeneratedPostsDto`** | draft create | (backend exists; confirm FE if used) | Optional. |
| GET | `/copilot/list` | — | `{ threads:[{ id, title }] }` | `agents/agent.tsx` | Optional AI. |
| GET | `/copilot/:thread/list` | — | `{ messages:[{ role, content }] }` or memory payload | `agents/agent.chat.tsx` | |
| GET | `/copilot/credits` | Query `type?`=`ai_images\|ai_videos` | `{ credits: number }` | `polonto.picture.generation.tsx`, `ai.video.tsx` | FREE→0 today. |
| POST | `/copilot/chat` | CopilotKit stream body | streamed HTTP | CopilotKit `runtimeUrl` | Not useFetch. |
| POST | `/copilot/agent` | CopilotKit + `variables.properties.integrations` | streamed | CopilotKit agent | Policy AI. |
| POST | `/media/generate-image` | `{ prompt }` | `{ output: 'data:image/png;base64,...' }` or `false` | `polonto.picture.generation.tsx` | Optional AI. |
| POST | `/media/generate-image-with-prompt` | `{ prompt }` | saved media or `false` | `launches/ai.image.tsx` | |
| POST | `/media/generate-video` | **`VideoDto`**: `type`, `output`=`vertical\|horizontal`, `customParams` | generated media | `ai.video.tsx` | |
| GET | `/media/generate-video/:type/allowed` | — | allowed boolean / gate | `ai.video.tsx` | |
| POST | `/media/video/function` | **`VideoFunctionDto`**: `identifier`, `functionName`, `params` | provider function result | `videos/video.render.component.tsx` | |
| POST | `/public/t` | `{ tt, additional?, fbclid? }` | `{ track }` | `use.track.tsx` (logged-out) | |
| GET | `/` | — | `"App is running!"` | health checks | RootController. |

---

# DROP

| Method | Path | Request | Response | Frontend call sites | Notes |
|---|---|---|---|---|---|
| GET | `/user/subscription` | — | `{ subscription }` | `billing/billing.component.tsx` | Stripe plan display. |
| GET | `/user/subscription/tiers` | — | Stripe packages by interval | same | |
| POST | `/billing/embedded` | **`BillingSubscribeDto`**: `period`, `billing`, `utm`, `dub`, `datafast_*` | `{ client_secret, auto_apply_coupon? }` or `{ blocked:true }` | `first.billing.component.tsx` | |
| POST | `/billing/subscribe` | `BillingSubscribeDto` | `{ url }` / `{ id }` / `{ portal }` / `{ blocked:true }` | `main.billing.component.tsx` | |
| POST | `/billing/prorate` | `BillingSubscribeDto` | `{ price }` | same | |
| POST | `/billing/cancel` | `{ feedback }` | `{ id, cancel_at? }` | same | |
| GET | `/billing/portal` | — | `{ portal }` | same | |
| GET | `/billing/check-discount` | — | `{ offerCoupon: false\|JWT }` | same | |
| POST | `/billing/apply-discount` | — | void | same | |
| POST | `/billing/finish-trial` | — | `{ finish:true }` | `finish.trial.tsx` | |
| GET | `/billing/is-trial-finished` | — | `{ finished }` | same | Polled. |
| GET | `/billing/check/:id` | — | `{ status: 0\|1\|2 }` | `layout/check.payment.tsx` | |
| GET | `/billing/charges` | — | Stripe charges[] | `layout/impersonate.tsx` | Super-admin. |
| POST | `/billing/refund-charges` | `{ chargeIds }` | `{ refunded, failed }` | same | |
| POST | `/billing/cancel-subscription` | — | `{ cancelled:true }` | same | |
| GET | `/billing/coupon-info` | — | coupon breakdown | same | |
| POST | `/billing/apply-coupon` | **`AdminApplyCouponDto`**: `type`, `value`, `months` | `{ applied, reason? }` | same | |
| POST | `/billing/cancel-coupon` | — | `{ cancelled, reason? }` | same | |
| POST | `/billing/add-subscription` | `{ subscription }` | void | same | Manual tier grant. |
| GET | `/billing/chatbase-refund/preview` | — | eligibility preview | `layout/chatbase.component.tsx` | |
| POST | `/billing/chatbase-refund` | — | refund result | same | |
| POST | `/billing/lifetime` | `{ code }` | `{ success }` (expected) | `billing/lifetime.deal.tsx` | **Orphaned** — no Nest route on this branch. |
| POST | `/stripe` | Raw body + `stripe-signature` | webhook handlers | Stripe (not FE) | DROP with billing. |
| GET | `/user/chatbase-token` | — | `{ token }` | `chatbase.component.tsx` | Third-party chat widget. |
| GET | `/user/agent-media-sso` | — | `{ url }` | `layout/agent.media.modal.tsx` | External AgentMedia SSO. |
| GET | `/user/impersonate` | Query `name` | candidate users | `impersonate.tsx` | Super-admin. |
| POST | `/user/impersonate` | `{ id }` (empty to stop) | sets impersonate cookie | same | |
| POST | `/user/switch` | `{ id }` | `{ success:true }` | same | |
| POST | `/settings/team/add` | **`AdminAddTeamMemberDto`**: `email`, `role` | `{ added:true }` | `impersonate.tsx` | Super-admin force-add. |
| GET | `/admin/stats` | Query `from`, `to`, `unknownOnly?` | dashboard aggregates | `admin/admin-stats.component.tsx` | |
| GET | `/admin/errors` | Query `page`, `limit`, `platform?`, `email?`, `unknownFirst?` | `{ items, total, page, limit, hasMore }` | `admin/admin-errors.component.tsx` | |
| GET | `/admin/errors/platforms` | — | `string[]` | same | |
| GET | `/announcements` | — | `Announcement[]` | `layout/announcement.banner.tsx` | |
| POST | `/announcements` | **`AnnouncementDto`**: `title`, `description`, `color?` | created | `impersonate.tsx` | Super-admin. |
| DELETE | `/announcements/:id` | — | deleted | `announcement.banner.tsx` | |
| GET | `/user/approved-apps` | — | OAuth authorizations | `approved-apps/approved-apps.component.tsx` | |
| DELETE | `/user/approved-apps/:id` | — | `{ success:true }` | same | |
| GET | `/third-party/list` | — | catalog definitions | `third-party.list.component.tsx` | |
| GET | `/third-party` | — | org third parties + fields | `third-party.component.tsx`, media filters | |
| POST | `/third-party/:identifier` | `{ api }` | `{ id }` | `third-party.list.component.tsx` | |
| DELETE | `/third-party/:id` | — | soft-delete | `third-party.component.tsx` | |
| POST | `/third-party/:id/submit` | `any` | saved media | `third-party.function.tsx` | |
| POST | `/third-party/function/:id/:functionName` | `any` | provider result | `third-party.function.tsx`, media-library | |
| POST | `/third-party/:id/import` | **`ImportMediaDto`**: `{ items:[{ url, name }] }` | `Media[]` | `third-party.media-library.tsx` | |
| POST | `/enterprise/create-user` | `{ params: JWT }` | `{ id, apiKey }` / failures | external SaaS | Not called by this FE. |
| POST | `/enterprise/url` | `{ params: JWT }` | OAuth URL | external | |
| POST | `/enterprise/delete-channel` | `{ params: JWT }` | `{ success }` | external | |
| GET | `/monitor/queue/:name` | — | `{ status, message }` | ops | Stub health. |
| GET | `/posts/group/:group/debug-export` | — | debug JSON | `calendar.tsx` | Super-admin only. |
| GET | `/analytics` | — | stars/forks list (expected) | `analytics/analytics.component.tsx` | **Orphaned** GitHub-product analytics; Nest only has `/:integration` + `/post/:postId`. |
| GET | `/analytics/trending` | — | trending (expected) | same | Orphaned. |
| POST | `/analytics/stars` | `{ page, key?, state? }` | paginated stars table | `stars.table.component.tsx` | Orphaned. |
| GET | `/settings/github` | — | `{ github }` (expected) | `onboarding/github.onboarding.tsx` | **Orphaned** — removed from `SettingsController`. |
| GET | `/settings/github/url` | — | `{ url }` | `settings/github.component.tsx` | Orphaned. |
| GET/POST | `/settings/organizations/:id` | POST `{ login }` | org/repos | github onboarding/component | Orphaned. |
| DELETE | `/settings/repository/:id` | — | — | `github.component.tsx` | Orphaned. |
| POST | `/public/modify-subscription` | `{ params: JWT }` | `{ success }` | billing automation | DROP. |
| POST | `/public/agent` | `{ text, apiKey }` | agent result | external AGENT_API_KEY | DROP unless needed. |
| GET | `/public/stream` | Query `url` (mp4) | proxied stream | media preview helper | Optional; can DROP if unused in FE paths. |
| POST | `/oauth/register` | **`RegisterClientDto`** | RFC7591 client | Dynamic client registration | Usually unused by FE; DROP or LOCAL if you keep public API. |
| POST | `/oauth/token` | **`TokenExchangeDto`** | bearer token | OAuth clients | Public API token; if keeping public API → LOCAL. Listed DROP relative to core scheduler UI. |
| GET/POST | `/oauth/userinfo` | Bearer token | `{ sub, email, email_verified }` | OIDC | DROP for core UI. |
| POST | `/integrations/public/provider/:id/connect` | `any` + `state` | save page | extension / public connect | No FE useFetch site found. |
| POST | `/integrations/extension-refresh` | `{ jwt, cookies }` | `{ success, reason? }` | browser extension | No FE site. |
| GET | `/integrations/:id` | Query `order` | integration for order | marketplace/order flows | No FE useFetch site found. |
| GET | `/billing` | — | subscription row | Nest only; FE uses `/user/subscription` | DROP. |
| GET | `/auth/oauth-mobile-callback` | Query `code`, `state` | 302 mobile | mobile apps | DROP for web FE. |
| POST | `/auth/oauth/:provider/redirect` | `{ code, state }` | 303 to frontend | OAuth providers | Server redirect; keep if auth LOCAL, else N/A. |

---

## Frontend call-site coverage checklist (prefixes)

All `apps/frontend/src` `useFetch`/`fetchData`/`internalFetch` backend paths fall under:

`/admin`, `/analytics`, `/announcements`, `/auth`, `/autopost`, `/billing`, `/comments`, `/copilot`, `/integrations`, `/media`, `/notifications`, `/oauth`, `/posts`, `/public`, `/sets`, `/settings`, `/signatures`, `/third-party`, `/user`, `/webhooks`

Plus non-useFetch: `/copilot/chat`, `/copilot/agent`, `/media/upload-server`, `/media/:endpoint`.

---

## Suggested Workers implementation order

1. **LOCAL auth + `GET /user/self`** — app must boot.
2. **LOCAL org switching / teams / settings** — shell chrome.
3. **ZERNIO integrations list + connect** — channels.
4. **ZERNIO posts calendar minify + create/update/delete/date** — core product.
5. **LOCAL media upload + metadata** — composer attachments.
6. **LOCAL tags/sets/signatures/notifications**.
7. **ZERNIO analytics**.
8. Stub or no-op **DROP** routes the UI still hits (billing pages, announcements) so SWR does not throw — return empty/`{ tier: 'ULTIMATE' }` style self-host defaults where `/user/self` already implies no Stripe.

---

## Source references

- Fetch helper: `libraries/helpers/src/utils/custom.fetch.func.ts`, `custom.fetch.tsx`
- Minify/expand: `libraries/helpers/src/utils/posts.list.minify.ts`
- Controllers: `apps/backend/src/api/routes/*.controller.ts`
- Module registration / AuthMiddleware list: `apps/backend/src/api/api.module.ts`
- Global header handling: `apps/frontend/src/components/layout/layout.context.tsx`
- User context mapping: `apps/frontend/src/components/layout/user.context.tsx`
