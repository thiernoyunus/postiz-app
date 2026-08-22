'use client';

import {
  ChangeEvent,
  FC,
  ReactNode,
  useCallback,
  useMemo,
  useState,
} from 'react';
import useSWR from 'swr';
import { Integration } from '@prisma/client';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { ChartBar } from '@gitroom/frontend/components/analytics/chart-bar';
import { ChartSocial } from '@gitroom/frontend/components/analytics/chart-social';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { Select } from '@gitroom/react/form/select';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

type DemoBarItem = { label: string; value: number };

type DemographicsPayload = {
  age: DemoBarItem[];
  gender: DemoBarItem[];
  country: DemoBarItem[];
  /** Zernio's own fixed window — it ignores the page's date selector here. */
  dateRange?: { startDate?: string; endDate?: string };
};

type FrequencyPayload = {
  frequency: Array<{
    platform: string;
    postsPerWeek: number;
    avgEngagementRate: number;
    avgEngagement: number;
    weeksCount: number;
  }>;
};

type DecayPayload = {
  buckets: Array<{
    bucketOrder: number;
    bucketLabel: string;
    avgPctOfFinal: number;
    postCount: number;
  }>;
};

type VideosPayload = {
  videos: Array<{ videoId: string; title: string }>;
};

type RetentionPayload = {
  title: string;
  durationSeconds: number;
  hasAnalyticsScope: boolean;
  curve: Array<{ elapsedRatio: number; watchRatio: number }>;
};

const PanelShell: FC<{
  title: string;
  subtitle?: string;
  children: ReactNode;
  wide?: boolean;
}> = ({ title, subtitle, children, wide }) => (
  <div
    className={`
      flex flex-col
      bg-newTableHeader
      border border-newTableBorder
      rounded-[12px]
      overflow-hidden
      ${wide ? 'sm:col-span-2 lg:col-span-3' : ''}
    `}
  >
    <div className="flex flex-col gap-[2px] px-[16px] pt-[14px] pb-[8px]">
      <span className="text-[15px] font-medium text-newTableText">{title}</span>
      {subtitle ? (
        <span className="text-[12px] text-newTableText opacity-70">
          {subtitle}
        </span>
      ) : null}
    </div>
    <div className="px-[12px] pb-[14px]">{children}</div>
  </div>
);

const PanelEmpty: FC<{ message: string }> = ({ message }) => (
  <div className="flex items-center justify-center h-[160px] text-[13px] text-newTableText opacity-70 text-center px-[12px]">
    {message}
  </div>
);

const useYoutubeDemographics = (integrationId: string, date: number) => {
  const fetch = useFetch();
  return useSWR<DemographicsPayload>(
    `/analytics-${integrationId}-demographics-${date}`,
    async () => {
      const res = await fetch(
        `/analytics/${integrationId}/demographics?date=${date}`
      );
      const body = await res.json();
      return {
        age: Array.isArray(body?.age) ? body.age : [],
        gender: Array.isArray(body?.gender) ? body.gender : [],
        country: Array.isArray(body?.country) ? body.country : [],
        // Zernio's own window, which ignores the page's date selector.
        dateRange: body?.dateRange,
      };
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      revalidateOnMount: true,
      refreshWhenHidden: false,
      refreshWhenOffline: false,
    }
  );
};

const useYoutubeFrequency = (integrationId: string, date: number) => {
  const fetch = useFetch();
  return useSWR<FrequencyPayload>(
    `/analytics-${integrationId}-frequency-${date}`,
    async () => {
      const res = await fetch(
        `/analytics/${integrationId}/frequency?date=${date}`
      );
      const body = await res.json();
      return {
        frequency: Array.isArray(body?.frequency) ? body.frequency : [],
      };
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      revalidateOnMount: true,
      refreshWhenHidden: false,
      refreshWhenOffline: false,
    }
  );
};

const useYoutubeDecay = (integrationId: string, date: number) => {
  const fetch = useFetch();
  return useSWR<DecayPayload>(
    `/analytics-${integrationId}-decay-${date}`,
    async () => {
      const res = await fetch(
        `/analytics/${integrationId}/decay?date=${date}`
      );
      const body = await res.json();
      return {
        buckets: Array.isArray(body?.buckets) ? body.buckets : [],
      };
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      revalidateOnMount: true,
      refreshWhenHidden: false,
      refreshWhenOffline: false,
    }
  );
};

const useYoutubeVideos = (integrationId: string) => {
  const fetch = useFetch();
  return useSWR<VideosPayload>(
    `/analytics-${integrationId}-videos`,
    async () => {
      const res = await fetch(`/analytics/${integrationId}/videos`);
      const body = await res.json();
      return {
        videos: Array.isArray(body?.videos) ? body.videos : [],
      };
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      revalidateOnMount: true,
      refreshWhenHidden: false,
      refreshWhenOffline: false,
    }
  );
};

const useYoutubeRetention = (
  integrationId: string,
  videoId: string | undefined
) => {
  const fetch = useFetch();
  return useSWR<RetentionPayload>(
    videoId
      ? `/analytics-${integrationId}-retention-${videoId}`
      : null,
    async () => {
      const res = await fetch(
        `/analytics/${integrationId}/retention?videoId=${encodeURIComponent(
          videoId || ''
        )}`
      );
      const body = await res.json();
      return {
        title: typeof body?.title === 'string' ? body.title : '',
        durationSeconds:
          typeof body?.durationSeconds === 'number' ? body.durationSeconds : 0,
        hasAnalyticsScope: Boolean(body?.hasAnalyticsScope),
        curve: Array.isArray(body?.curve) ? body.curve : [],
      };
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      revalidateOnMount: true,
      refreshWhenHidden: false,
      refreshWhenOffline: false,
    }
  );
};

const AgeGenderCountry: FC<{ integrationId: string; date: number }> = ({
  integrationId,
  date,
}) => {
  const t = useT();
  const { data, isLoading } = useYoutubeDemographics(integrationId, date);

  if (isLoading) {
    return (
      <div className="sm:col-span-2 lg:col-span-3 flex justify-center py-[24px]">
        <LoadingComponent />
      </div>
    );
  }

  const age = data?.age || [];
  const gender = data?.gender || [];
  const country = data?.country || [];
  // Zernio ignores the page's date selector for demographics and always returns
  // its own ~90-day window, from signed-in viewers only. Say so, rather than let
  // the "7 Days" filter above imply these numbers match it.
  const range = data?.dateRange;
  const demoCaption = range?.startDate
    ? `${range.startDate} to ${range.endDate} · signed-in viewers only`
    : t('signed_in_viewers_only', 'Signed-in viewers only');

  return (
    <>
      <PanelShell
        title={t('audience_age', 'Audience age')}
        subtitle={`${t('share_of_viewers_percent', 'Share of viewers (%)')} · ${demoCaption}`}
      >
        {age.length === 0 ? (
          <PanelEmpty
            message={t(
              'no_age_demographics',
              'No age demographics available for this period'
            )}
          />
        ) : (
          <div className="h-[200px]">
            <ChartBar
              xTitle={t('share_of_viewers', 'Share of viewers')}
              yTitle={t('age_bracket', 'Age')}
              key={`age-${date}-${age.map((r) => r.value).join(',')}`}
              horizontal
              valueSuffix="%"
              max={100}
              data={age.map((r) => ({
                label: r.label,
                value: Number(r.value) || 0,
              }))}
            />
          </div>
        )}
      </PanelShell>

      <PanelShell
        title={t('audience_gender', 'Audience gender')}
        subtitle={`${t('share_of_viewers_percent', 'Share of viewers (%)')} · ${demoCaption}`}
      >
        {gender.length === 0 ? (
          <PanelEmpty
            message={t(
              'no_gender_demographics',
              'No gender demographics available for this period'
            )}
          />
        ) : (
          <div className="h-[120px]">
            <ChartBar
              key={`gender-${date}-${gender.map((r) => r.value).join(',')}`}
              horizontal
              max={100}
              valueSuffix="%"
              stacked={gender.map((r) => ({
                label: r.label.charAt(0).toUpperCase() + r.label.slice(1),
                value: Number(r.value) || 0,
              }))}
            />
          </div>
        )}
      </PanelShell>

      <PanelShell
        title={t('top_countries', 'Top countries')}
        subtitle={`${t('views_by_country', 'Views by country')} · ${demoCaption}`}
        wide
      >
        {country.length === 0 ? (
          <PanelEmpty
            message={t(
              'no_country_demographics',
              'No country demographics available for this period'
            )}
          />
        ) : (
          <div className="h-[280px]">
            <ChartBar
              xTitle={t('views', 'Views')}
              yTitle={t('country', 'Country')}
              key={`country-${date}-${country.map((r) => r.value).join(',')}`}
              horizontal
              data={country.map((r) => ({
                label: r.label,
                value: Number(r.value) || 0,
              }))}
            />
          </div>
        )}
      </PanelShell>
    </>
  );
};

const PostingFrequencyPanel: FC<{ integrationId: string; date: number }> = ({
  integrationId,
  date,
}) => {
  const t = useT();
  const { data, isLoading } = useYoutubeFrequency(integrationId, date);

  if (isLoading) {
    return (
      <PanelShell
        title={t('posting_frequency', 'Posting frequency vs engagement')}
        wide
      >
        <div className="flex justify-center py-[24px]">
          <LoadingComponent />
        </div>
      </PanelShell>
    );
  }

  const rows = data?.frequency || [];

  return (
    <PanelShell
      title={t('posting_frequency', 'Posting frequency vs engagement')}
      subtitle={t(
        'avg_engagement_rate_by_posts_per_week',
        'Average engagement rate by posts per week — weeks shown on each bar'
      )}
      wide
    >
      {rows.length === 0 ? (
        <PanelEmpty
          message={t(
            'no_posting_frequency',
            'No posting-frequency data available for this period'
          )}
        />
      ) : (
        <div className="h-[220px]">
          <ChartBar
            key={`freq-${date}-${rows
              .map((r) => `${r.postsPerWeek}:${r.avgEngagementRate}:${r.weeksCount}`)
              .join('|')}`}
            valueSuffix="%"
            data={rows.map((r) => {
              const weeks = Number(r.weeksCount) || 0;
              const weekLabel =
                weeks === 1
                  ? t('1_week', '1 week')
                  : `${weeks} ${t('weeks', 'weeks')}`;
              return {
                // weeks_count on the label — 1-week bars must not look as solid as 7-week ones
                label: `${r.postsPerWeek}/wk · ${weekLabel}`,
                value: Number(r.avgEngagementRate) || 0,
                hint: t('based_on', `based on ${weekLabel}`),
              };
            })}
          />
        </div>
      )}
    </PanelShell>
  );
};

const ContentDecayPanel: FC<{ integrationId: string; date: number }> = ({
  integrationId,
  date,
}) => {
  const t = useT();
  const { data, isLoading } = useYoutubeDecay(integrationId, date);

  const chartData = useMemo(() => {
    const buckets = data?.buckets || [];
    return buckets.map((b) => ({
      date: b.bucketLabel,
      total: Number(b.avgPctOfFinal) || 0,
    }));
  }, [data]);

  return (
    <PanelShell
      title={t('content_decay', 'Content decay')}
      subtitle={t(
        'pct_of_final_views_over_time',
        '% of final views reached over time'
      )}
      wide
    >
      {isLoading ? (
        <div className="flex justify-center py-[24px]">
          <LoadingComponent />
        </div>
      ) : chartData.length === 0 ? (
        <PanelEmpty
          message={t(
            'no_content_decay',
            'No content-decay data available for this period'
          )}
        />
      ) : (
        <div className="h-[200px]">
          <ChartSocial
            data={chartData}
            color="blue"
            // Exactly 7 buckets: merging would pair each with itself and label
            // the axis "0-6h - 0-6h".
            raw
            showAxes
            valueSuffix="%"
            key={`content-decay-${date}-${chartData.length}`}
          />
        </div>
      )}
    </PanelShell>
  );
};

const RetentionPanel: FC<{ integrationId: string }> = ({ integrationId }) => {
  const t = useT();
  const { data: videosData, isLoading: loadingVideos } =
    useYoutubeVideos(integrationId);
  const videos = videosData?.videos || [];
  const [videoId, setVideoId] = useState<string>('');

  const selectedId = videoId || videos[0]?.videoId;
  const { data: retention, isLoading: loadingRetention } = useYoutubeRetention(
    integrationId,
    selectedId
  );

  const onPick = useCallback((e: ChangeEvent<HTMLSelectElement>) => {
    setVideoId(e.target.value);
  }, []);

  const chartData = useMemo(() => {
    const curve = retention?.curve || [];
    return curve.map((p) => ({
      date: `${Math.round((Number(p.elapsedRatio) || 0) * 100)}%`,
      total: Number(((Number(p.watchRatio) || 0) * 100).toFixed(2)),
    }));
  }, [retention]);

  const durationLabel = useMemo(() => {
    const secs = retention?.durationSeconds || 0;
    if (!secs) return '';
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }, [retention]);

  return (
    <PanelShell
      title={t('audience_retention', 'Audience retention')}
      subtitle={t(
        'percent_still_watching',
        '% of viewers still watching across the video'
      )}
      wide
    >
      {loadingVideos ? (
        <div className="flex justify-center py-[24px]">
          <LoadingComponent />
        </div>
      ) : videos.length === 0 ? (
        <PanelEmpty
          message={t(
            'no_youtube_videos',
            'No tracked YouTube videos available for retention'
          )}
        />
      ) : (
        <div className="flex flex-col gap-[12px]">
          <div className="max-w-[420px]">
            <Select
              label=""
              name="video"
              disableForm={true}
              hideErrors={true}
              value={selectedId}
              onChange={onPick}
            >
              {videos.map((v) => (
                <option key={v.videoId} value={v.videoId}>
                  {v.title}
                </option>
              ))}
            </Select>
          </div>

          {loadingRetention ? (
            <div className="flex justify-center py-[24px]">
              <LoadingComponent />
            </div>
          ) : chartData.length === 0 ? (
            <PanelEmpty
              message={t(
                'no_retention_curve',
                'No retention curve available for this video'
              )}
            />
          ) : (
            <>
              {(retention?.title || durationLabel) && (
                <div className="px-[4px] text-[12px] text-newTableText opacity-70">
                  {retention?.title}
                  {durationLabel ? ` · ${durationLabel}` : ''}
                  {` · ${chartData.length} points`}
                </div>
              )}
              <div className="h-[220px]">
                <ChartSocial
                  data={chartData}
                  color="green"
                  raw
                  showAxes
                  valueSuffix="%"
                  xTitle={t(
                    'how_far_through_the_video',
                    'How far through the video'
                  )}
                  yTitle={t(
                    'viewers_still_watching',
                    'Viewers still watching'
                  )}
                  key={`retention-${selectedId}`}
                />
              </div>
            </>
          )}
        </div>
      )}
    </PanelShell>
  );
};

/** YouTube-only panels under the existing metric cards. Instagram untouched. */
export const YoutubeAnalyticsPanels: FC<{
  integration: Integration;
  date: number;
}> = ({ integration, date }) => {
  const identifier = (integration as Integration & { identifier?: string })
    .identifier;
  if (identifier !== 'youtube') return null;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-[16px] mt-[16px]">
      <AgeGenderCountry integrationId={integration.id} date={date} />
      {/* Content decay and posting-frequency panels removed on request. The
          worker routes and their components are still here, so re-adding either
          is a one-line change. */}
      <RetentionPanel integrationId={integration.id} />
    </div>
  );
};
