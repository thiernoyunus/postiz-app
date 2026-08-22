import type { Env } from './env';
import {
  accountIdOf,
  listZernioAccounts,
  listZernioPosts,
  zernioFetch,
  ZernioHttpError,
  type ZernioAccount,
  type ZernioPost,
} from './zernio';

/**
 * Exact shape the frontend charts expect
 * (`platform-analytics/render.analytics.tsx`, `launches/statistics.tsx`).
 * `data` MUST always be an array — the UI calls `.map` / `.reduce` / `.length`.
 */
export type AnalyticsDataItem = {
  label: string;
  data: Array<{ total: number; date: string }>;
  percentageChange?: number;
  average?: boolean;
  /** Running total (follower count): the UI shows the latest value, not the sum. */
  cumulative?: boolean;
};

type MetricBucket = {
  total?: number;
  values?: Array<{ date: string; value: number }>;
};

type InsightsResponse = {
  success?: boolean;
  accountId?: string;
  platform?: string;
  dateRange?: { since?: string; until?: string };
  metricType?: string;
  metrics?: Record<string, MetricBucket>;
  dataDelay?: string;
};

type PostAnalyticsPayload = {
  postId?: string;
  status?: string;
  publishedAt?: string;
  analytics?: Record<string, unknown> | null;
  platformAnalytics?: Array<{
    platform?: string;
    platformPostId?: string | null;
    analytics?: Record<string, unknown> | null;
    syncStatus?: string;
  }>;
  message?: string;
};

type FollowerStatsResponse = {
  accounts?: Array<{
    _id: string;
    currentFollowers?: number;
  }>;
  stats?: Record<string, Array<{ date: string; followers: number }>>;
};

const POST_METRIC_LABELS: Array<{ key: string; label: string }> = [
  { key: 'views', label: 'Views' },
  { key: 'reach', label: 'Reach' },
  { key: 'likes', label: 'Likes' },
  { key: 'comments', label: 'Comments' },
  { key: 'shares', label: 'Shares' },
  { key: 'saves', label: 'Saves' },
  { key: 'impressions', label: 'Impressions' },
];

function isoDay(d: Date) {
  return d.toISOString().slice(0, 10);
}

/** Frontend `date` query = number of days. Cap at 89 (Zernio IG/FB limit). */
export function rangeFromDays(dateParam: string | undefined) {
  const raw = Number(dateParam);
  const days = Number.isFinite(raw) && raw > 0 ? Math.min(Math.floor(raw), 89) : 7;
  const until = new Date();
  const since = new Date();
  since.setUTCDate(since.getUTCDate() - days);
  return { since: isoDay(since), until: isoDay(until), days };
}

function pctFromSeries(values: Array<{ total: number }>): number {
  if (values.length < 2) return 0;
  const mid = Math.floor(values.length / 2);
  const first = values.slice(0, mid).reduce((a, b) => a + b.total, 0);
  const second = values.slice(mid).reduce((a, b) => a + b.total, 0);
  if (first === 0) return 0;
  return Number((((second - first) / Math.abs(first)) * 100).toFixed(1));
}

function pctFromEndpoints(values: Array<{ total: number }>): number {
  if (values.length < 2) return 0;
  const first = values[0]!.total;
  const last = values[values.length - 1]!.total;
  if (first === 0) return 0;
  return Number((((last - first) / Math.abs(first)) * 100).toFixed(1));
}

function seriesFromValues(
  values: Array<{ date: string; value: number }> | undefined
): Array<{ total: number; date: string }> {
  if (!values?.length) return [];
  return values.map((v) => ({
    total: Number(v.value) || 0,
    date: v.date,
  }));
}

function singlePoint(total: number, date: string): Array<{ total: number; date: string }> {
  return [{ total: Number(total) || 0, date }];
}

function itemFromBucket(
  label: string,
  bucket: MetricBucket | undefined,
  opts: { stock?: boolean; average?: boolean; fallbackDate: string } = {
    fallbackDate: isoDay(new Date()),
  }
): AnalyticsDataItem | null {
  if (!bucket) return null;
  const series = seriesFromValues(bucket.values);
  if (series.length > 0) {
    return {
      label,
      data: series,
      percentageChange: opts.stock ? pctFromEndpoints(series) : pctFromSeries(series),
      ...(opts.average ? { average: true } : {}),
      // `stock` must reach the UI too, or it adds the daily values together and
      // reports a follower count several times larger than the real one.
      ...(opts.stock ? { cumulative: true } : {}),
    };
  }
  if (typeof bucket.total === 'number') {
    return {
      label,
      data: singlePoint(bucket.total, opts.fallbackDate),
      percentageChange: 0,
      ...(opts.average ? { average: true } : {}),
    };
  }
  return null;
}

async function fetchInsights(
  env: Env,
  path: string
): Promise<InsightsResponse | null> {
  try {
    return await zernioFetch<InsightsResponse>(env, path);
  } catch (e) {
    if (e instanceof ZernioHttpError) return null;
    throw e;
  }
}

async function instagramChannelAnalytics(
  env: Env,
  accountId: string,
  since: string,
  until: string
): Promise<AnalyticsDataItem[]> {
  const qs = `accountId=${encodeURIComponent(accountId)}&since=${since}&until=${until}`;
  const [followers, reachSeries, totals] = await Promise.all([
    fetchInsights(
      env,
      `/analytics/instagram/follower-history?${qs}&metricType=time_series`
    ),
    fetchInsights(
      env,
      `/analytics/instagram/account-insights?${qs}&metricType=time_series&metrics=reach`
    ),
    fetchInsights(env, `/analytics/instagram/account-insights?${qs}`),
  ]);

  const out: AnalyticsDataItem[] = [];
  const push = (item: AnalyticsDataItem | null) => {
    if (item && Array.isArray(item.data)) out.push(item);
  };

  push(
    itemFromBucket('Follower Count', followers?.metrics?.follower_count, {
      stock: true,
      fallbackDate: until,
    })
  );
  push(
    itemFromBucket('Reach', reachSeries?.metrics?.reach, {
      fallbackDate: until,
    })
  );

  // views / accounts_engaged / total_interactions only support total_value
  push(
    itemFromBucket('Views', totals?.metrics?.views, { fallbackDate: until })
  );
  push(
    itemFromBucket('Accounts Engaged', totals?.metrics?.accounts_engaged, {
      fallbackDate: until,
    })
  );
  push(
    itemFromBucket('Total Interactions', totals?.metrics?.total_interactions, {
      fallbackDate: until,
    })
  );

  return out;
}

async function youtubeChannelAnalytics(
  env: Env,
  accountId: string,
  since: string,
  until: string
): Promise<AnalyticsDataItem[]> {
  const qs = `accountId=${encodeURIComponent(accountId)}&since=${since}&until=${until}&metricType=time_series`;
  const insights = await fetchInsights(
    env,
    `/analytics/youtube/channel-insights?${qs}`
  );

  const out: AnalyticsDataItem[] = [];
  const push = (item: AnalyticsDataItem | null) => {
    if (item && Array.isArray(item.data)) out.push(item);
  };

  // channel-insights only reports subscribers gained and lost, never the total.
  // The running count comes from /accounts/follower-stats instead.
  out.push(
    ...(await genericFollowerAnalytics(
      env,
      accountId,
      since,
      until,
      'Subscribers'
    ))
  );

  push(itemFromBucket('Views', insights?.metrics?.views, { fallbackDate: until }));
  push(
    itemFromBucket(
      'Estimated Minutes Watched',
      insights?.metrics?.estimatedMinutesWatched,
      { fallbackDate: until }
    )
  );
  push(
    itemFromBucket(
      'Subscribers Gained',
      insights?.metrics?.subscribersGained,
      { fallbackDate: until }
    )
  );
  push(
    itemFromBucket('Subscribers Lost', insights?.metrics?.subscribersLost, {
      fallbackDate: until,
    })
  );
  // Seconds watched per view. Fetched separately: it is not in the default
  // metric set, and it is requested as a period total on purpose — adding up
  // daily averages would be meaningless, and the UI's average mode renders a
  // percentage, which is the wrong unit for seconds.
  const duration = await fetchInsights(
    env,
    `/analytics/youtube/channel-insights?accountId=${encodeURIComponent(
      accountId
    )}&since=${since}&until=${until}&metrics=averageViewDuration`
  );
  const avgSeconds = duration?.metrics?.averageViewDuration?.total;
  if (typeof avgSeconds === 'number') {
    out.push({
      label: 'Avg View Duration (sec)',
      data: [{ total: Math.round(avgSeconds), date: until }],
      percentageChange: 0,
    });
  }

  return out;
}

/** Generic fallback: follower history from /accounts/follower-stats. */
async function genericFollowerAnalytics(
  env: Env,
  accountId: string,
  since: string,
  until: string,
  label = 'Followers'
): Promise<AnalyticsDataItem[]> {
  try {
    const data = await zernioFetch<FollowerStatsResponse>(
      env,
      `/accounts/follower-stats?accountId=${encodeURIComponent(accountId)}`
    );
    const points = (data.stats?.[accountId] || []).filter(
      (p) => p.date >= since && p.date <= until
    );
    if (!points.length) return [];
    const series = points.map((p) => ({
      total: Number(p.followers) || 0,
      date: p.date,
    }));
    return [
      {
        label,
        data: series,
        percentageChange: pctFromEndpoints(series),
        // Running total — without this the UI adds the daily counts together.
        cumulative: true,
      },
    ];
  } catch {
    return [];
  }
}

export async function getIntegrationAnalytics(
  env: Env,
  integrationId: string,
  dateParam: string | undefined
): Promise<AnalyticsDataItem[]> {
  if (!integrationId || integrationId === 'trending' || integrationId === 'stars') {
    return [];
  }

  const accounts = await listZernioAccounts(env);
  const account = accounts.find((a) => a._id === integrationId);
  if (!account) return [];

  const { since, until } = rangeFromDays(dateParam);

  try {
    switch (account.platform) {
      case 'instagram':
        return await instagramChannelAnalytics(env, account._id, since, until);
      case 'youtube':
        return await youtubeChannelAnalytics(env, account._id, since, until);
      default:
        return await genericFollowerAnalytics(env, account._id, since, until);
    }
  } catch (e) {
    if (e instanceof ZernioHttpError) return [];
    throw e;
  }
}

function findPostForAnalyticsId(
  posts: ZernioPost[],
  postId: string
): { post: ZernioPost; releaseId: string } | null {
  for (const post of posts) {
    if (post._id === postId) {
      const plat = post.platforms?.[0];
      return { post, releaseId: plat?.platformPostId || '' };
    }
    for (const plat of post.platforms || []) {
      if (plat._id === postId) {
        return { post, releaseId: plat.platformPostId || '' };
      }
      const aid = accountIdOf(plat);
      if (aid && `${post._id}_${aid}` === postId) {
        return { post, releaseId: plat.platformPostId || '' };
      }
    }
  }
  return null;
}

function mapPostMetrics(
  analytics: Record<string, unknown> | null | undefined,
  date: string
): AnalyticsDataItem[] {
  if (!analytics || typeof analytics !== 'object') return [];

  const out: AnalyticsDataItem[] = [];
  for (const { key, label } of POST_METRIC_LABELS) {
    const raw = analytics[key];
    if (typeof raw !== 'number') continue;
    // Skip empty secondary metrics (YouTube never exposes impressions/reach/shares).
    // Always keep views / likes / comments even when zero so the cards stay stable.
    if (
      raw === 0 &&
      (key === 'impressions' ||
        key === 'reach' ||
        key === 'shares' ||
        key === 'saves' ||
        key === 'clicks')
    ) {
      continue;
    }
    out.push({
      label,
      percentageChange: 0,
      data: singlePoint(raw, date),
    });
  }
  return out;
}

function analyticsAllZero(analytics: Record<string, unknown> | null | undefined) {
  if (!analytics) return true;
  return POST_METRIC_LABELS.every(({ key }) => {
    const v = analytics[key];
    return typeof v !== 'number' || v === 0;
  });
}

export async function getPostAnalytics(
  env: Env,
  postId: string,
  _dateParam: string | undefined
): Promise<AnalyticsDataItem[] | { missing: true }> {
  if (!postId) return [];

  const posts = await listZernioPosts(env);
  const matched = findPostForAnalyticsId(posts, postId);

  // Nest: no releaseId → []; releaseId === 'missing' → { missing: true }
  if (matched && matched.releaseId === 'missing') {
    return { missing: true };
  }
  if (matched && !matched.releaseId) {
    return [];
  }

  const zernioId = matched?.post._id || postId;

  let payload: PostAnalyticsPayload;
  try {
    payload = await zernioFetch<PostAnalyticsPayload>(
      env,
      `/analytics?postId=${encodeURIComponent(zernioId)}`
    );
  } catch (e) {
    if (e instanceof ZernioHttpError && (e.status === 404 || e.status === 424)) {
      return [];
    }
    if (e instanceof ZernioHttpError) return [];
    throw e;
  }

  const platformRow = payload.platformAnalytics?.[0];
  const metrics =
    (payload.analytics && typeof payload.analytics === 'object'
      ? payload.analytics
      : null) ||
    (platformRow?.analytics && typeof platformRow.analytics === 'object'
      ? platformRow.analytics
      : null);

  // Sync still pending with no numbers yet — empty array (valid shape, no fake data)
  if (
    analyticsAllZero(metrics) &&
    (platformRow?.syncStatus === 'pending' || !metrics?.lastUpdated)
  ) {
    return [];
  }

  const day =
    (typeof payload.publishedAt === 'string' && payload.publishedAt.slice(0, 10)) ||
    isoDay(new Date());

  return mapPostMetrics(metrics, day);
}

/** Exported for notes / tests — not used by routes directly. */
export function _accountPlatform(account: ZernioAccount | undefined) {
  return account?.platform;
}

// ---------------------------------------------------------------------------
// Slice 5 — YouTube audience & performance panels
// ---------------------------------------------------------------------------

type DemoDimension = { dimension?: string; value?: number };

type DemographicsResponse = {
  demographics?: {
    age?: DemoDimension[];
    gender?: DemoDimension[];
    country?: DemoDimension[];
  };
};

type FrequencyRow = {
  platform?: string;
  posts_per_week?: number;
  avg_engagement_rate?: number;
  avg_engagement?: number;
  weeks_count?: number;
};

type FrequencyResponse = {
  frequency?: FrequencyRow[];
};

type DecayBucket = {
  bucket_order?: number;
  bucket_label?: string;
  avg_pct_of_final?: number;
  post_count?: number;
};

type DecayResponse = {
  buckets?: DecayBucket[];
};

type RetentionPoint = {
  elapsedVideoTimeRatio?: number;
  audienceWatchRatio?: number;
  totalSegmentImpressions?: number;
};

type RetentionResponse = {
  title?: string;
  durationSeconds?: number;
  scopeStatus?: { hasAnalyticsScope?: boolean };
  retentionCurve?: RetentionPoint[];
};

export type DemoBarItem = { label: string; value: number };

export type YoutubeDemographicsPayload = {
  age: DemoBarItem[];
  gender: DemoBarItem[];
  country: DemoBarItem[];
  /**
   * Zernio ignores the requested range here and always returns its own fixed
   * ~90-day window, so the page's date selector does not apply. Passed through
   * so the panel can say which period it is actually showing.
   */
  dateRange?: { startDate?: string; endDate?: string };
};

export type YoutubeFrequencyPayload = {
  frequency: Array<{
    platform: string;
    postsPerWeek: number;
    avgEngagementRate: number;
    avgEngagement: number;
    weeksCount: number;
  }>;
};

export type YoutubeDecayPayload = {
  buckets: Array<{
    bucketOrder: number;
    bucketLabel: string;
    avgPctOfFinal: number;
    postCount: number;
  }>;
};

export type YoutubeVideoOption = {
  videoId: string;
  title: string;
};

export type YoutubeVideosPayload = {
  videos: YoutubeVideoOption[];
};

export type YoutubeRetentionPayload = {
  title: string;
  durationSeconds: number;
  hasAnalyticsScope: boolean;
  /** Always an array — UI iterates. Empty when Zernio has nothing. */
  curve: Array<{ elapsedRatio: number; watchRatio: number }>;
};

async function resolveYoutubeAccount(
  env: Env,
  integrationId: string
): Promise<ZernioAccount | null> {
  if (!integrationId || integrationId === 'trending' || integrationId === 'stars') {
    return null;
  }
  const accounts = await listZernioAccounts(env);
  const account = accounts.find((a) => a._id === integrationId);
  if (!account || account.platform !== 'youtube') return null;
  return account;
}

function mapDemoBars(
  rows: DemoDimension[] | undefined,
  opts: { sortDesc?: boolean; topN?: number } = {}
): DemoBarItem[] {
  if (!Array.isArray(rows)) return [];
  let items = rows
    .filter((r) => typeof r?.dimension === 'string' && typeof r?.value === 'number')
    .map((r) => ({
      label: String(r.dimension),
      value: Number(r.value) || 0,
    }));
  if (opts.sortDesc) {
    items = items.slice().sort((a, b) => b.value - a.value);
  }
  if (typeof opts.topN === 'number' && opts.topN > 0) {
    items = items.slice(0, opts.topN);
  }
  return items;
}

export async function getYoutubeDemographics(
  env: Env,
  integrationId: string,
  dateParam: string | undefined
): Promise<YoutubeDemographicsPayload> {
  const empty: YoutubeDemographicsPayload = { age: [], gender: [], country: [] };
  const account = await resolveYoutubeAccount(env, integrationId);
  if (!account) return empty;

  const { since, until } = rangeFromDays(dateParam);
  const qs = `accountId=${encodeURIComponent(account._id)}&since=${since}&until=${until}`;

  let payload: (DemographicsResponse & {
    dateRange?: { startDate?: string; endDate?: string };
  }) | null = null;
  try {
    payload = await zernioFetch<DemographicsResponse>(
      env,
      `/analytics/youtube/demographics?${qs}`
    );
  } catch (e) {
    if (e instanceof ZernioHttpError) return empty;
    throw e;
  }

  const demo = payload?.demographics;
  return {
    age: mapDemoBars(demo?.age),
    gender: mapDemoBars(demo?.gender),
    // Absolute counts — ranking is the point; take top 10 descending.
    country: mapDemoBars(demo?.country, { sortDesc: true, topN: 10 }),
    ...(payload?.dateRange ? { dateRange: payload.dateRange } : {}),
  };
}

export async function getYoutubeFrequency(
  env: Env,
  integrationId: string,
  dateParam: string | undefined
): Promise<YoutubeFrequencyPayload> {
  const empty: YoutubeFrequencyPayload = { frequency: [] };
  const account = await resolveYoutubeAccount(env, integrationId);
  if (!account) return empty;

  const { since, until } = rangeFromDays(dateParam);
  const qs = `accountId=${encodeURIComponent(account._id)}&since=${since}&until=${until}`;

  let payload: FrequencyResponse | null = null;
  try {
    payload = await zernioFetch<FrequencyResponse>(
      env,
      `/analytics/posting-frequency?${qs}`
    );
  } catch (e) {
    if (e instanceof ZernioHttpError) return empty;
    throw e;
  }

  const rows = Array.isArray(payload?.frequency) ? payload!.frequency! : [];
  return {
    frequency: rows
      .filter((r) => typeof r?.posts_per_week === 'number')
      .map((r) => ({
        platform: typeof r.platform === 'string' ? r.platform : account.platform,
        postsPerWeek: Number(r.posts_per_week) || 0,
        // Rate is already a percentage (e.g. 7.71). Never average averages further.
        avgEngagementRate: Number(r.avg_engagement_rate) || 0,
        avgEngagement: Number(r.avg_engagement) || 0,
        weeksCount: Number(r.weeks_count) || 0,
      }))
      .sort((a, b) => a.postsPerWeek - b.postsPerWeek),
  };
}

export async function getYoutubeDecay(
  env: Env,
  integrationId: string,
  dateParam: string | undefined
): Promise<YoutubeDecayPayload> {
  const empty: YoutubeDecayPayload = { buckets: [] };
  const account = await resolveYoutubeAccount(env, integrationId);
  if (!account) return empty;

  const { since, until } = rangeFromDays(dateParam);
  const qs = `accountId=${encodeURIComponent(account._id)}&since=${since}&until=${until}`;

  let payload: DecayResponse | null = null;
  try {
    payload = await zernioFetch<DecayResponse>(
      env,
      `/analytics/content-decay?${qs}`
    );
  } catch (e) {
    if (e instanceof ZernioHttpError) return empty;
    throw e;
  }

  const rows = Array.isArray(payload?.buckets) ? payload!.buckets! : [];
  return {
    buckets: rows
      .filter(
        (r) =>
          typeof r?.bucket_label === 'string' &&
          typeof r?.avg_pct_of_final === 'number'
      )
      .map((r) => ({
        bucketOrder: Number(r.bucket_order) || 0,
        bucketLabel: String(r.bucket_label),
        avgPctOfFinal: Number(r.avg_pct_of_final) || 0,
        postCount: Number(r.post_count) || 0,
      }))
      .sort((a, b) => a.bucketOrder - b.bucketOrder),
  };
}

export async function listYoutubeVideos(
  env: Env,
  integrationId: string
): Promise<YoutubeVideosPayload> {
  const empty: YoutubeVideosPayload = { videos: [] };
  const account = await resolveYoutubeAccount(env, integrationId);
  if (!account) return empty;

  let posts: ZernioPost[] = [];
  try {
    const data = await zernioFetch<{ posts?: ZernioPost[] }>(
      env,
      '/posts?source=external&limit=50'
    );
    posts = Array.isArray(data?.posts) ? data.posts! : [];
  } catch (e) {
    if (e instanceof ZernioHttpError) return empty;
    throw e;
  }

  const videos: YoutubeVideoOption[] = [];
  const seen = new Set<string>();
  for (const post of posts) {
    for (const plat of post.platforms || []) {
      if (plat.platform !== 'youtube' || !plat.platformPostId) continue;
      const aid = accountIdOf(plat);
      // Require a matching account id — never leak another channel's videos.
      if (!aid || aid !== account._id) continue;
      const videoId = plat.platformPostId;
      if (seen.has(videoId)) continue;
      seen.add(videoId);
      const rawTitle =
        (typeof post.title === 'string' && post.title.trim()) ||
        (typeof post.content === 'string' && post.content.trim()) ||
        videoId;
      videos.push({
        videoId,
        title: rawTitle.length > 80 ? `${rawTitle.slice(0, 77)}…` : rawTitle,
      });
    }
  }
  return { videos };
}

export async function getYoutubeRetention(
  env: Env,
  integrationId: string,
  videoId: string | undefined
): Promise<YoutubeRetentionPayload> {
  const empty: YoutubeRetentionPayload = {
    title: '',
    durationSeconds: 0,
    hasAnalyticsScope: false,
    curve: [],
  };
  const account = await resolveYoutubeAccount(env, integrationId);
  if (!account || !videoId) return empty;

  let payload: RetentionResponse | null = null;
  try {
    payload = await zernioFetch<RetentionResponse>(
      env,
      `/analytics/youtube/video-retention?accountId=${encodeURIComponent(
        account._id
      )}&videoId=${encodeURIComponent(videoId)}`
    );
  } catch (e) {
    if (e instanceof ZernioHttpError) return empty;
    throw e;
  }

  const points = Array.isArray(payload?.retentionCurve)
    ? payload!.retentionCurve!
    : [];

  return {
    title: typeof payload?.title === 'string' ? payload.title : '',
    durationSeconds:
      typeof payload?.durationSeconds === 'number' ? payload.durationSeconds : 0,
    hasAnalyticsScope: Boolean(payload?.scopeStatus?.hasAnalyticsScope),
    curve: points
      .filter(
        (p) =>
          typeof p?.elapsedVideoTimeRatio === 'number' &&
          typeof p?.audienceWatchRatio === 'number'
      )
      .map((p) => ({
        elapsedRatio: Number(p.elapsedVideoTimeRatio),
        watchRatio: Number(p.audienceWatchRatio),
      }))
      .sort((a, b) => a.elapsedRatio - b.elapsedRatio),
  };
}
