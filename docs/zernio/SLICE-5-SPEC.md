# Slice 5 — YouTube audience & performance analytics

Adds four things to the analytics page. All four data sources are VERIFIED LIVE
against the real YouTube account `6a3098985f7d1751abcc0470` — the contracts and
sample values below are facts, not guesses. Do not re-derive them.

## Chart type is decided per panel. Do not substitute.

| Panel | Chart | Why this chart |
|---|---|---|
| Age | **Horizontal bar** | 5 ordered buckets with long labels; bars compare magnitude and leave room for labels |
| Gender | **Single 100% stacked bar** | Two values summing to 100. A 2-slice pie wastes space and reads worse |
| Country | **Horizontal bar, top 10 sorted desc** | Long tail of absolute counts; ranking is the point |
| Posting frequency | **Vertical bar** | Discrete categories (1/wk, 2/wk, 3/wk), not a continuum — a line would imply values in between |
| Content decay | **Line / area** | A cumulative curve over ordered time buckets |
| Retention curve | **Line, 100 points, NOT bucketed** | The shape is the whole point; averaging it away destroys the information |

`ChartSocial` (`apps/frontend/src/components/analytics/chart-social.tsx`) already
does line/area with chart.js. **It merges any series of 7+ points down to 7
buckets** — fine for content decay (exactly 7 buckets) but it would ruin the
100-point retention curve. Add an opt-out (e.g. `raw` prop) rather than a new
line component.

There is no bar chart component yet. chart.js is already a dependency
(`chart.js/auto`), so add ONE small bar component and use it for all three bar
panels. Do not add a charting library.

## Verified Zernio contracts

All calls: `GET {ZERNIO_BASE_URL}<path>`, header `Authorization: Bearer <key>`.

**1. Demographics** — `/analytics/youtube/demographics?accountId=&since=&until=`
```
{ demographics: {
    age:     [{dimension:"25-34", value:59.5}, ...],   // percentages
    gender:  [{dimension:"male", value:93.3}, ...],    // percentages
    country: [{dimension:"US", value:1619}, ...]       // absolute counts, unsorted
} }
```
Real values: age 13-17 2.8 / 18-24 11.7 / 25-34 59.5 / 35-44 23.5 / 45-54 2.6;
gender male 93.3 / female 6.8; country US 1619, GB 731, IN 342, EG 310, SA 99.

**2. Posting frequency** — `/analytics/posting-frequency?accountId=&since=&until=`
```
{ frequency: [{platform, posts_per_week, avg_engagement_rate, avg_engagement, weeks_count}] }
```
Real values: 1/wk → 7.71% over 7 weeks; 2/wk → 7.90% over 1 week; 3/wk → 4.83% over 1 week.
**`weeks_count` MUST be shown** (label or tooltip). Two of these rest on a single
week and are not yet trustworthy; a bare bar chart would overstate them.

**3. Content decay** — `/analytics/content-decay?accountId=&since=&until=`
```
{ buckets: [{bucket_order, bucket_label:"0-6h", avg_pct_of_final:33.08, post_count:8}] }
```
Real values: 0-6h 33.1% / 6-12h 35.8% / 12-24h 46.4% / 1-2d 54.1% / 2-7d 74.8% /
7-30d 91.7% / 30d+ 100%. Sort by `bucket_order`. Y axis is % of final views.

**4. Retention curve** — `/analytics/youtube/video-retention?accountId=&videoId=`
```
{ title, durationSeconds, scopeStatus:{hasAnalyticsScope}, retentionCurve:[
    {elapsedVideoTimeRatio:0.01, audienceWatchRatio:0.9519, totalSegmentImpressions:554}
] }
```
100 points, ratios 0..1. Real sample: 95.2% still watching at 1% elapsed,
13.8% at halfway, 6.4% at the end. Video `iQRtV5y75hg` ("Stop Asking AI Islamic
Questions", 453s) is a good test case.

To pick a video: `GET /posts?source=external&limit=50` returns 25 tracked posts;
16 are YouTube, each with `platforms[].platformPostId` = the YouTube video id and
`content` usable as a title. Give the retention panel a **video picker**.

## Where each panel goes

- Demographics, posting frequency, content decay → the per-channel analytics page
  (`apps/frontend/src/components/platform-analytics/`), below the existing metric cards.
- Retention → same page, with the video picker. It is per-video, and the user's
  YouTube videos are external posts that never appear on our calendar, so the
  post statistics modal cannot reach them.
- Show these panels **only for YouTube channels**. Instagram must be unaffected.

## Worker side

New routes on `apps/zernio-api`, following the existing pattern in
`src/analytics.ts`. Suggested: `/analytics/:integration/demographics`,
`/analytics/:integration/frequency`, `/analytics/:integration/decay`,
`/analytics/:integration/retention?videoId=`, `/analytics/:integration/videos`.
Return well-formed EMPTY arrays when Zernio has no data — never a scalar where
the UI iterates, and never invented numbers.

## Rules

- NEVER publish. NEVER create posts. These endpoints are read-only; keep it that way.
- The account must stay at exactly 2 posts. Do not touch the media library.
- Frontend edits ARE allowed in this slice (new components). Keep them additive
  so upstream Postiz merges stay clean.
- Read the key from `.env` / `apps/zernio-api/.dev.vars`. Never print or commit it.
- Verify with real numbers from the live account and quote them in the notes.
