/**
 * F6 — The monthly chart of Métricas del equipo and Mi desempeño, drawn as our own SVG (no chart library): two bars
 * per month (created and solved, or one's public replies and solved) and the SLA compliance line on its own 0-100 %
 * scale. Pure geometry and words, so they can be tested without a browser and the screen only draws.
 */
import { MONTHLY_TIME_ZONE } from './monthly-metrics-model';

export const CHART_PADDING = { top: 16, right: 44, bottom: 30, left: 40 };
/** Below this width per month, the month names would touch: only some of them are written. */
const LABEL_ROOM = 44;

export interface MonthlyChartSeries {
  label: string;
  values: number[];
}
export interface ChartBar {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The top of the count scale: 1, 2 or 5 times a power of ten, never below 1 (an empty range has a scale too). */
export function niceMax(value: number): number {
  if (!(value > 1)) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 5]) if (step * power >= value) return step * power;
  return 10 * power;
}

const round = (value: number) => Math.round(value * 10) / 10;

export function monthlyChartGeometry({
  width,
  height,
  first,
  second,
  sla,
}: {
  width: number;
  height: number;
  first: number[];
  second: number[];
  sla: (number | null)[];
}) {
  const count = Math.max(first.length, 1);
  const plotWidth = Math.max(width - CHART_PADDING.left - CHART_PADDING.right, count * 8);
  const plotHeight = height - CHART_PADDING.top - CHART_PADDING.bottom;
  const bottom = CHART_PADDING.top + plotHeight;
  const max = niceMax(Math.max(0, ...first, ...second));
  const group = plotWidth / count;
  const barWidth = Math.max(3, Math.min(24, (group - 10) / 2));
  const yOf = (value: number) => bottom - (Math.max(0, value) / max) * plotHeight;
  const ySla = (percent: number) => bottom - (Math.min(100, Math.max(0, percent)) / 100) * plotHeight;
  const bar = (x: number, value: number): ChartBar => ({
    x,
    y: yOf(value),
    width: barWidth,
    height: bottom - yOf(value),
  });
  const labelEvery = Math.max(1, Math.ceil(LABEL_ROOM / group));
  const months = first.map((value, index) => {
    const center = CHART_PADDING.left + group * index + group / 2;
    const percent = sla[index];
    return {
      center,
      first: bar(center - barWidth - 1, value),
      second: bar(center + 1, second[index] ?? 0),
      sla: percent === null || percent === undefined ? null : { x: center, y: ySla(percent) },
      // Counted from the latest month, which always carries its name.
      label: (first.length - 1 - index) % labelEvery === 0,
    };
  });
  // The SLA line joins consecutive months that have a measured percentage; a month without one breaks it.
  const path = months
    .map((month, index) =>
      month.sla ? `${index > 0 && months[index - 1].sla ? 'L' : 'M'}${round(month.sla.x)} ${round(month.sla.y)}` : '',
    )
    .join('');
  const scale = max > 1 && Number.isInteger(max / 2) ? [0, max / 2, max] : [0, max];
  const ticks = scale.map(value => ({ value, y: yOf(value) }));
  const slaTicks = [0, 50, 100].map(value => ({ value, y: ySla(value) }));
  return { max, bottom, plotWidth, plotHeight, months, path, ticks, slaTicks, labelEvery };
}

const monthDate = (month: string) => {
  const [year, value] = month.split('-').map(Number);
  return new Date(Date.UTC(year, value - 1, 15));
};
const LONG = new Intl.DateTimeFormat('es-CL', { month: 'long', year: 'numeric', timeZone: MONTHLY_TIME_ZONE });
const SHORT = new Intl.DateTimeFormat('es-CL', { month: 'short', timeZone: MONTHLY_TIME_ZONE });

/** «noviembre de 2026», or «nov» for the chart's axis. */
export function monthLabel(month: string, length: 'long' | 'short' = 'long'): string {
  return (length === 'long' ? LONG : SHORT).format(monthDate(month)).replace('.', '');
}

const percentText = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 });

/** The chart in words, month by month: its accessible description. */
export function chartDescription(
  months: string[],
  first: MonthlyChartSeries,
  second: MonthlyChartSeries,
  sla: (number | null)[],
): string {
  const lower = (label: string) => label.toLowerCase();
  const head = `${first.label} y ${lower(second.label)} por mes, con el cumplimiento del SLA.`;
  const body = months.map((month, index) => {
    const percent = sla[index];
    const compliance = typeof percent === 'number' ? `${percentText.format(percent)} %` : 'sin resoluciones medidas';
    return `${monthLabel(month)}: ${first.values[index] ?? 0} ${lower(first.label)}, ${second.values[index] ?? 0} ${lower(second.label)}, SLA ${compliance}.`;
  });
  return [head, ...body].join(' ');
}
