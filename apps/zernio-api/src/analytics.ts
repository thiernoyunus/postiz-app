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
