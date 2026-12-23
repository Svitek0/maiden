import type { Sweep, SweepPoint } from '../core/performance.ts';
import { radToDeg } from '../core/units.ts';
import type { ChartSpec } from './lineChart.ts';
import type { LoadTable } from './loadTable.ts';
import type { Point } from './svg.ts';

// Charts and tables made from the curves. Shared by the screen, the files and the design sheet.

type SweepChart = 'lift' | 'moment' | 'polar' | 'glide';

const READ: Record<SweepChart, { title: string; x: string; y: string; point: (point: SweepPoint) => Point }> = {
  lift: { title: 'Lift', x: 'Angle of attack [°]', y: 'CL', point: ({ alpha, CL }) => [radToDeg(alpha), CL] },
  moment: { title: 'Pitching moment about the CG', x: 'Angle of attack [°]', y: 'Cm', point: ({ alpha, Cm }) => [radToDeg(alpha), Cm] },
  polar: { title: 'Polar', x: 'CD', y: 'CL', point: ({ CL, CD }) => [CD, CL] },
  glide: { title: 'Glide ratio', x: 'Angle of attack [°]', y: 'CL / CD', point: ({ alpha, CL, CD }) => [radToDeg(alpha), CL / CD] },
};
export const SWEEP_CHARTS = Object.keys(READ) as SweepChart[];

export function sweepChart(name: SweepChart, { points, released }: Sweep): ChartSpec {
  const { title, x, y, point } = READ[name];
  return { title, x, y, lines: [{ name: 'Airplane', color: 'wing', points: points.map(point) }], dot: released && point(released), fromZero: name === 'polar' };
}

export function loadChartSpec({ x, wing, tail, ellipse }: LoadTable): ChartSpec {
  const along = (values: readonly (number | null)[]) => values.map((value, i): Point | null => (value === null ? null : [x[i], value]));
  return {
    title: 'Lift along the span',
    x: 'From the middle [mm]',
    y: 'g/cm',
    lines: [
      { name: 'Wing', color: 'wing', points: along(wing) },
      ...(tail.some((value) => value !== null) ? [{ name: 'Tail', color: 'tail', points: along(tail) }] : []),
      { name: 'Ellipse, least drag', color: 'quiet', isDashed: true, points: along(ellipse) },
    ],
  };
}

/** With a real minus, and without "−0.0". */
export function signed(value: number, digits: number): string {
  const text = value.toFixed(digits);
  return Number(text) === 0 ? text.replace('-', '') : text.replace('-', '−');
}

/** One flight in words. */
export const describePoint = ({ alpha, CL, CD, Cm }: SweepPoint): string =>
  `${signed(radToDeg(alpha), 1)}°, CL ${signed(CL, 2)}, CD ${CD.toFixed(3)}, Cm ${signed(Cm, 3)}, glide ratio ${signed(CL / CD, 1)}`;

/** A comma between values and a dot in numbers, as every program except some spreadsheets expects. */
const csv = (header: string[], rows: (number | null)[][], digits: number[]): string =>
  [header.join(','), ...rows.map((row) => row.map((value, i) => (value === null ? '' : value.toFixed(digits[i]))).join(','))].join('\r\n') + '\r\n';

export const sweepCsv = ({ points }: Sweep): string =>
  csv(
    ['alpha_deg', 'CL', 'CD', 'CD_induced', 'CD_friction', 'Cm_CG', 'CL_over_CD'],
    points.map(({ alpha, CL, CD, CDi, Cm }) => [radToDeg(alpha), CL, CD, CDi, CD - CDi, Cm, CL / CD]),
    [2, 5, 6, 6, 6, 5, 3],
  );

export const loadCsv = ({ x, wing, tail, ellipse }: LoadTable): string =>
  csv(['y_mm', 'wing_g_per_cm', 'tail_g_per_cm', 'ellipse_g_per_cm'], x.map((at, i) => [at, wing[i], tail[i], ellipse[i]]), [2, 4, 4, 4]);
