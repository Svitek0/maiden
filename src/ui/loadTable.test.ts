import { describe, expect, test } from 'vitest';
import { GRAVITY } from '../core/air.ts';
import { spanLoad } from '../core/flow.ts';
import { analyze } from '../core/performance.ts';
import { flyingWing, trainer } from '../core/templates.ts';
import { loadTable } from './loadTable.ts';

describe('table for the chart', () => {
  test('1 kg on every metre is 10 g on every centimetre', () => {
    const wing = { y: [-0.4, 0.4], width: [0.5, 0.5], load: [GRAVITY, GRAVITY] };
    expect(loadTable({ wing, tail: null, level: { wing } }, 1).wing[1]).toBeCloseTo(10, 12);
  });

  test('strips of both surfaces share one x and lines are straight between them', () => {
    const wing = { y: [-0.4, 0.4], width: [0.5, 0.5], load: [0, 8 * GRAVITY] };
    const tail = { y: [-0.1, 0.1], width: [0.1, 0.1], load: [GRAVITY, GRAVITY] };
    const table = loadTable({ wing, tail, level: { wing } }, 1);
    expect(table.level).toEqual(table.wing);
    expect(table.x).toEqual([-500, -400, -100, 100, 400, 500]);
    expect(table.wing.map((value) => value && Math.round(value))).toEqual([null, 0, 30, 50, 80, null]);
    expect(table.tail.map((value) => value && Math.round(value))).toEqual([null, null, 10, 10, null, null]);
    expect(table.ellipse[0]).toBe(0);
  });

  test.each([trainer, flyingWing])('the area under the lines of $name is its mass', (design) => {
    const { flight, mass } = analyze(design);
    const tail = design.tail ? spanLoad(flight, 1, flight.speed) : null;
    const wing = spanLoad(flight, 0, flight.speed);
    const { x, ...table } = loadTable({ wing, tail, level: { wing } }, design.wing.span);
    let grams = 0;
    for (const line of [table.wing, table.tail]) {
      for (let i = 1; i < x.length; i++) {
        const [a, b] = [line[i - 1], line[i]];
        if (a !== null && b !== null) grams += (((a + b) / 2) * (x[i] - x[i - 1])) / 10;
      }
    }
    expect(Math.abs(grams / (1000 * mass) - 1)).toBeLessThan(0.02);
  });
});
