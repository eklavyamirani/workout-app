import React, { useState } from 'react';
import { shortDate } from '../utils/date';

export interface ChartPoint {
  date: string;
  value: number;
}

const WIDTH = 340;
const HEIGHT = 150;
const LEFT = 34;
const RIGHT = 44;
const TOP = 14;
const BOTTOM = 22;

// Round axis steps that give 2 to 5 lines around the values
function axisTicks(min: number, max: number): number[] {
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500].find(s => Math.ceil(max / s) - Math.floor(min / s) <= 4) ?? 1000;
  const first = Math.floor(min / step);
  const last = Math.max(Math.ceil(max / step), first + 1);
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
}

// One value per workout over time, oldest first. The page's list has every value too.
export function TopSetChart({ points, title, unit }: { points: ChartPoint[]; title: string; unit: string }) {
  const [active, setActive] = useState<number | null>(null);
  if (points.length < 2) return null;

  const times = points.map(p => Date.parse(p.date));
  const values = points.map(p => p.value);
  const ticks = axisTicks(Math.min(...values), Math.max(...values));
  const span = times[times.length - 1] - times[0] || 1;
  const x = (i: number) => LEFT + ((times[i] - times[0]) / span) * (WIDTH - LEFT - RIGHT);
  const y = (value: number) =>
    HEIGHT - BOTTOM - ((value - ticks[0]) / (ticks[ticks.length - 1] - ticks[0])) * (HEIGHT - TOP - BOTTOM);

  const last = points.length - 1;
  const shown = active ?? last;
  const day = (date: string) => shortDate(date).split(', ')[1];

  function pickNearest(e: React.PointerEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * WIDTH;
    setActive(points.reduce((best, _, i) => (Math.abs(x(i) - px) < Math.abs(x(best) - px) ? i : best), 0));
  }

  return (
    <figure className="max-w-md">
      <figcaption className="flex items-baseline justify-between gap-2 text-sm text-gray-600">
        <span>{title}</span>
        <span>
          <strong className="text-gray-900">{points[shown].value} {unit}</strong> · {shortDate(points[shown].date)}
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`${title}: ${values[0]} ${unit} on ${shortDate(points[0].date)}, ${values[last]} ${unit} on ${shortDate(points[last].date)}`}
        className="w-full touch-pan-y"
        onPointerDown={pickNearest}
        onPointerMove={pickNearest}
        onPointerLeave={() => setActive(null)}
      >
        {ticks.map(tick => (
          <g key={tick}>
            <line x1={LEFT} x2={WIDTH - RIGHT} y1={y(tick)} y2={y(tick)} className="stroke-gray-200" />
            <text x={LEFT - 6} y={y(tick) + 4} textAnchor="end" fontSize="11" className="fill-gray-500">{tick}</text>
          </g>
        ))}
        <text x={LEFT} y={HEIGHT - 4} fontSize="11" className="fill-gray-500">{day(points[0].date)}</text>
        <text x={WIDTH - RIGHT} y={HEIGHT - 4} textAnchor="end" fontSize="11" className="fill-gray-500">{day(points[last].date)}</text>
        {active !== null && <line x1={x(active)} x2={x(active)} y1={TOP} y2={HEIGHT - BOTTOM} className="stroke-gray-400" />}
        <polyline
          points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')}
          fill="none"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
          className="stroke-blue-600"
        />
        <circle cx={x(shown)} cy={y(points[shown].value)} r="5" strokeWidth="2" className="fill-blue-600 stroke-white" />
        <text x={x(last) + 9} y={y(values[last]) + 4} fontSize="12" fontWeight="600" className="fill-gray-900">{values[last]}</text>
      </svg>
    </figure>
  );
}
