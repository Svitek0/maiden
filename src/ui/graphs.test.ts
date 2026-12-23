import { describe, expect, test } from 'vitest';
import { sweepAlpha } from '../core/performance.ts';
import { trainer } from '../core/templates.ts';
import { describePoint, loadChartSpec, loadCsv, signed, SWEEP_CHARTS, sweepChart, sweepCsv } from './graphs.ts';
import { frameFor, lineChart, MARGIN, tickText, ticksFor } from './lineChart.ts';
import { label, path, withColors } from './svg.ts';

const sweep = sweepAlpha(trainer);
const SIZE = { width: 400, height: 240 };

describe('ticks', () => {
  test.each([
    [-0.47, 1.33, 5, [-0.5, 0, 0.5, 1, 1.5]],
    [-8, 14, 5, [-10, -5, 0, 5, 10, 15]],
    [0.028, 0.113, 4, [0, 0.05, 0.1, 0.15]],
    [0, 700, 4, [0, 200, 400, 600, 800]],
  ])('from %f to %f', (low, high, count, expected) => {
    expect(ticksFor(low, high, count)).toEqual(expected);
  });

  test('have the decimals of their step and a real minus', () => {
    expect(tickText(-0.5, 0.5)).toBe('−0.5');
    expect(tickText(0.1, 0.05)).toBe('0.10');
    expect(tickText(200, 200)).toBe('200');
  });
});

describe('charts', () => {
  test.each(SWEEP_CHARTS)('%s: every point is inside of the axes', (name) => {
    const spec = sweepChart(name, sweep);
    const { x, y } = frameFor(spec, SIZE);
    for (const point of [...spec.lines[0].points, spec.dot!]) {
      expect(x.at(point![0])).toBeGreaterThanOrEqual(MARGIN.left);
      expect(x.at(point![0])).toBeLessThanOrEqual(SIZE.width - MARGIN.right);
      expect(y.at(point![1])).toBeGreaterThanOrEqual(MARGIN.top);
      expect(y.at(point![1])).toBeLessThanOrEqual(SIZE.height - MARGIN.bottom);
    }
    expect(lineChart(spec, SIZE)).not.toContain('NaN');
  });

  test('more is up and to the right', () => {
    const { x, y } = frameFor(sweepChart('lift', sweep), SIZE);
    expect(x.at(5)).toBeGreaterThan(x.at(0));
    expect(y.at(1)).toBeLessThan(y.at(0));
  });

  test('a line is broken where there is no tail', () => {
    const spec = loadChartSpec({ x: [-2, -1, 0, 1], wing: [1, 2, 2, 1], tail: [null, 1, 1, null], ellipse: [0, 2, 2, 1], level: [] });
    expect(spec.lines.map(({ name }) => name)).toEqual(['Wing', 'Tail', 'Ellipse, least drag']);
    expect(path([null, [1, 1], [2, 2], null, [3, 3]])).toBe('M1 1L2 2M3 3');
  });

  test('text cannot become an element, and colors can leave the page', () => {
    expect(label('<b>&"', 1, 2)).toBe('<text x="1" y="2">&lt;b&gt;&amp;&quot;</text>');
    expect(withColors('style="stroke:var(--chart-grid)"', (name) => `<${name}>`)).toBe('style="stroke:&lt;chart-grid&gt;"');
  });
});

describe('files', () => {
  test('the drag of every row is the sum of its parts', () => {
    const [header, ...rows] = sweepCsv(sweep).trimEnd().split('\r\n');
    expect(header).toBe('alpha_deg,CL,CD,CD_induced,CD_friction,Cm_CG,CL_over_CD');
    expect(rows).toHaveLength(sweep.points.length);
    for (const row of rows) {
      const [, CL, CD, induced, friction, , ratio] = row.split(',').map(Number);
      expect(induced + friction).toBeCloseTo(CD, 5);
      expect(ratio).toBeCloseTo(CL / CD, 1);
    }
  });

  test('missing values stay empty', () => {
    expect(loadCsv({ x: [0], wing: [1], tail: [null], ellipse: [2], level: [] })).toBe(
      'y_mm,wing_g_per_cm,tail_g_per_cm,ellipse_g_per_cm\r\n0.00,1.0000,,2.0000\r\n',
    );
  });

  test('one flight in words', () => {
    expect(signed(-0.0001, 2)).toBe('0.00');
    expect(describePoint({ alpha: -Math.PI / 180, CL: -0.5, CD: 0.05, CDi: 0.01, Cm: 0.0123 })).toBe('−1.0°, CL −0.50, CD 0.050, Cm 0.012, glide ratio −10.0');
  });
});
