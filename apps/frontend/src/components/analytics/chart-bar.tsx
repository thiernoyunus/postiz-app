'use client';

import { FC, useEffect, useRef } from 'react';
import DrawChart from 'chart.js/auto';
import useCookie from 'react-use-cookie';

export type BarDatum = {
  label: string;
  value: number;
  /** Extra text shown in the tooltip (e.g. weeks_count). */
  hint?: string;
};

export type StackedBarSeries = {
  label: string;
  value: number;
  color?: string;
};

const palette = [
  'rgb(97, 43, 211)',
  'rgb(50, 213, 131)',
  'rgb(29, 155, 240)',
  'rgb(252, 105, 255)',
  'rgb(249, 112, 102)',
  'rgb(255, 178, 36)',
  'rgb(156, 163, 175)',
  'rgb(20, 184, 166)',
  'rgb(244, 114, 182)',
  'rgb(129, 140, 248)',
];

/**
 * Small chart.js bar helper for the YouTube analytics panels.
 * - `horizontal`: age / country ranking
 * - `stacked`: gender as one 100% bar
 * - default vertical: posting-frequency categories
 */
export const ChartBar: FC<{
  data?: BarDatum[];
  stacked?: StackedBarSeries[];
  horizontal?: boolean;
  /** Cap the value axis (e.g. 100 for percentages). */
  max?: number;
  valueSuffix?: string;
  /** Axis titles. Without these a reader cannot tell what either axis measures. */
  xTitle?: string;
  yTitle?: string;
}> = (props) => {
  const {
    data = [],
    stacked,
    horizontal = false,
    max,
    valueSuffix = '',
    xTitle,
    yTitle,
  } = props;
  const [mode] = useCookie('mode', 'dark');
  const ref = useRef<HTMLCanvasElement | null>(null);
  const chart = useRef<DrawChart | null>(null);

  useEffect(() => {
    if (!ref.current) return;

    const isStacked = Array.isArray(stacked) && stacked.length > 0;
    const tooltipBg = mode === 'dark' ? '#1e1d1d' : '#fff';
    const tooltipTitle = mode === 'dark' ? '#fff' : '#000';
    const tooltipBody = mode === 'dark' ? '#9c9c9c' : '#777';
    const tooltipBorder = mode === 'dark' ? '#2b2b2b' : '#e7e9eb';
    const tickColor = mode === 'dark' ? '#9c9c9c' : '#777b7f';
    const gridColor = mode === 'dark' ? '#2b2b2b' : '#e7e9eb';

    const datasets = isStacked
      ? stacked!.map((s, i) => ({
          label: s.label,
          data: [s.value],
          backgroundColor: s.color || palette[i % palette.length],
          borderWidth: 0,
          borderRadius: 6,
          stack: 'one',
          barPercentage: 0.7,
        }))
      : [
          {
            label: 'Value',
            data: data.map((d) => d.value),
            backgroundColor: data.map(
              (_, i) => palette[i % palette.length]
            ),
            borderWidth: 0,
            borderRadius: 6,
            barPercentage: 0.65,
            categoryPercentage: 0.8,
          },
        ];

    chart.current = new DrawChart(ref.current, {
      type: 'bar',
      options: {
        indexAxis: horizontal ? 'y' : 'x',
        maintainAspectRatio: false,
        responsive: true,
        animation: {
          duration: 600,
          easing: 'easeOutQuart',
        },
        layout: {
          padding: { top: 4, right: 8, bottom: 0, left: 0 },
        },
        scales: {
          x: {
            stacked: isStacked,
            beginAtZero: true,
            max: typeof max === 'number' ? max : undefined,
            title: {
              display: !!xTitle,
              text: xTitle || '',
              color: tickColor,
              font: { size: 11 },
            },
            grid: {
              display: horizontal,
              color: gridColor,
            },
            ticks: {
              color: tickColor,
              font: { size: 11 },
              // On a category axis chart.js passes the tick INDEX, not the
              // label, so printing it directly showed 0,1,2 instead of the
              // country / age bracket. getLabelForValue resolves the label.
              callback: function (value) {
                return horizontal
                  ? `${value}${valueSuffix}`
                  : this.getLabelForValue(value as number);
              },
            },
          },
          y: {
            stacked: isStacked,
            beginAtZero: true,
            max: !horizontal && typeof max === 'number' ? max : undefined,
            title: {
              display: !!yTitle,
              text: yTitle || '',
              color: tickColor,
              font: { size: 11 },
            },
            grid: {
              display: !horizontal,
              color: gridColor,
            },
            ticks: {
              color: tickColor,
              font: { size: 11 },
              callback: function (value) {
                return !horizontal
                  ? `${value}${valueSuffix}`
                  : this.getLabelForValue(value as number);
              },
            },
          },
        },
        plugins: {
          legend: {
            display: isStacked,
            position: 'bottom',
            labels: {
              color: tickColor,
              boxWidth: 10,
              boxHeight: 10,
              usePointStyle: true,
              pointStyle: 'circle',
              padding: 12,
              font: { size: 12 },
            },
          },
          tooltip: {
            enabled: true,
            backgroundColor: tooltipBg,
            titleColor: tooltipTitle,
            bodyColor: tooltipBody,
            borderColor: tooltipBorder,
            borderWidth: 1,
            padding: 10,
            cornerRadius: 8,
            displayColors: isStacked,
            callbacks: {
              title: (items) => {
                if (isStacked) return items[0]?.dataset.label || '';
                const idx = items[0]?.dataIndex ?? 0;
                return data[idx]?.label || '';
              },
              label: (item) => {
                const v = Number(item.raw) || 0;
                const formatted = `${v.toLocaleString(undefined, {
                  maximumFractionDigits: 1,
                })}${valueSuffix}`;
                if (isStacked) return ` ${formatted}`;
                const hint = data[item.dataIndex]?.hint;
                return hint ? ` ${formatted} · ${hint}` : ` ${formatted}`;
              },
            },
          },
        },
      },
      data: {
        labels: isStacked ? [''] : data.map((d) => d.label),
        datasets,
      },
    });

    return () => {
      chart.current?.destroy();
      chart.current = null;
    };
    // Remount via `key` when data changes (same pattern as ChartSocial).
  }, []);

  return <canvas className="w-full h-full" ref={ref} />;
};
