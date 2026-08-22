'use client';

import { FC, useEffect, useMemo, useRef } from 'react';
import DrawChart from 'chart.js/auto';
import { TotalList } from '@gitroom/frontend/components/analytics/stars.and.forks.interface';
import { chunk } from 'lodash';
import useCookie from 'react-use-cookie';

function mergeDataPoints(
  data: TotalList[],
  numPoints: number,
  cumulative = false
): TotalList[] {
  const res = chunk(data, Math.ceil(data.length / numPoints));
  return res.map((row) => {
    return {
      date: `${row[0].date} - ${row?.at(-1)?.date}`,
      // Adding buckets together is right for daily rates (views, reach) but not
      // for a running total: two days of a 3,252 follower count summed to 6,496.
      total: cumulative
        ? row.at(-1)?.total ?? 0
        : row.reduce((acc, curr) => acc + curr.total, 0),
    };
  });
}

export const ChartSocial: FC<{
  data: TotalList[];
  color?: 'purple' | 'green' | 'blue';
  /** Running total (follower count): buckets take the latest value, not the sum. */
  cumulative?: boolean;
  /**
   * Skip the 7-bucket merge. Required for dense curves (e.g. YouTube retention
   * has 100 points) where averaging would destroy the shape.
   */
  raw?: boolean;
  /**
   * Draw the x and y axes. Off by default because the metric cards use this as a
   * sparkline, but a full-size analytical chart is unreadable without a scale.
   */
  showAxes?: boolean;
  /** Unit appended to y-axis ticks when axes are shown, e.g. '%'. */
  valueSuffix?: string;
  /** Axis titles. Without these a reader cannot tell what either axis measures. */
  xTitle?: string;
  yTitle?: string;
}> = (props) => {
  const {
    data,
    color = 'purple',
    cumulative = false,
    raw = false,
    showAxes = false,
    valueSuffix = '',
    xTitle,
    yTitle,
  } = props;
  const [mode] = useCookie('mode', 'dark');

  const list = useMemo(() => {
    const merged =
      raw || data.length < 7 ? data : mergeDataPoints(data, 7, cumulative);
    if (merged.length === 1) {
      return [
        // duplicating single datapoints metrics for chart to display a line on analytics
        merged[0],
        merged[0],
      ];
    }
    return merged;
  }, [data, cumulative, raw]);

  const ref = useRef<any>(null);
  const chart = useRef<null | DrawChart>(null);

  const colorSchemes = {
    purple: {
      start: 'rgba(97, 43, 211, 0.8)',
      end: 'rgba(97, 43, 211, 0.1)',
      border: 'rgb(97, 43, 211)',
    },
    green: {
      start: 'rgba(50, 213, 131, 0.8)',
      end: 'rgba(50, 213, 131, 0.1)',
      border: 'rgb(50, 213, 131)',
    },
    blue: {
      start: 'rgba(29, 155, 240, 0.8)',
      end: 'rgba(29, 155, 240, 0.1)',
      border: 'rgb(29, 155, 240)',
    },
  };

  const colors = colorSchemes[color];

  useEffect(() => {
    const ctx = ref.current.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, 0, ref.current.height);
    gradient.addColorStop(0, colors.start);
    gradient.addColorStop(1, colors.end);

    chart.current = new DrawChart(ref.current!, {
      type: 'line',
      options: {
        maintainAspectRatio: false,
        responsive: true,
        animation: {
          duration: 750,
          easing: 'easeOutQuart',
        },
        interaction: {
          mode: 'index',
          intersect: false,
        },
        layout: {
          padding: {
            left: 0,
            right: 0,
            top: 4,
            bottom: 0,
          },
        },
        scales: {
          y: {
            // A running total never starts near zero, so forcing a zero baseline
            // flattens the line into a solid block and hides the trend.
            beginAtZero: !cumulative,
            display: showAxes,
            title: {
              display: showAxes && !!yTitle,
              text: yTitle || '',
              color: mode === 'dark' ? '#9c9c9c' : '#777',
              font: { size: 11 },
            },
            grid: {
              display: showAxes,
              color: mode === 'dark' ? '#2b2b2b' : '#e7e9eb',
            },
            ticks: {
              color: mode === 'dark' ? '#9c9c9c' : '#777',
              font: { size: 11 },
              callback: (value) => `${value}${valueSuffix}`,
            },
          },
          x: {
            display: showAxes,
            title: {
              display: showAxes && !!xTitle,
              text: xTitle || '',
              color: mode === 'dark' ? '#9c9c9c' : '#777',
              font: { size: 11 },
            },
            grid: { display: false },
            ticks: {
              color: mode === 'dark' ? '#9c9c9c' : '#777',
              font: { size: 11 },
              // No custom callback: chart.js resolves category labels itself.
              // Overriding it here is what printed 0,1,2 on the bar charts.
              autoSkip: true,
              maxTicksLimit: 8,
              maxRotation: 0,
            },
          },
        },
        plugins: {
          legend: {
            display: false,
          },
          tooltip: {
            enabled: true,
            backgroundColor: mode === 'dark' ? '#1e1d1d' : '#fff',
            titleColor: mode === 'dark' ? '#fff' : '#000',
            bodyColor: mode === 'dark' ? '#9c9c9c' : '#777',
            borderColor: mode === 'dark' ? '#2b2b2b' : '#e7e9eb',
            borderWidth: 1,
            padding: 10,
            cornerRadius: 8,
            displayColors: false,
            titleFont: {
              size: 12,
              weight: 'normal',
            },
            bodyFont: {
              size: 14,
              weight: 'bold',
            },
            callbacks: {
              label: (ctx) =>
                `${ctx.dataset.label}: ${ctx.formattedValue}${valueSuffix}`,
            },
          },
        },
      },
      data: {
        labels: list.map((row) => row.date),
        datasets: [
          {
            borderColor: colors.border,
            borderWidth: 2,
            label: yTitle || 'Total',
            backgroundColor: gradient,
            fill: true,
            data: list.map((row) => row.total),
            tension: 0.4,
            pointRadius: 0,
            pointHoverRadius: 6,
            pointHoverBackgroundColor: colors.border,
            pointHoverBorderColor: mode === 'dark' ? '#1e1d1d' : '#fff',
            pointHoverBorderWidth: 2,
          },
        ],
      },
    });
    return () => {
      chart?.current?.destroy();
    };
  }, []);

  return <canvas className="w-full h-full" ref={ref} />;
};
