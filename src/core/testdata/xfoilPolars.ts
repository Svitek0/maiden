import { letadlo } from './letadlo.ts';

// XFOIL polars from the project of XFLR5, at Re 104 000 and with the critical size of waves 5.
// The app skips them when it reads a project, so only the tests need this.

export interface XfoilPoint {
  /** Degrees. */
  alpha: number;
  cl: number;
  cd: number;
  cm: number;
  transition: readonly [upper: number, lower: number];
}

export const XFOIL_AIR = { reynolds: 104_000, critical: 5 };

/** Letters take two bytes, the first one is zero. A name starts with its length in bytes. */
const wide = (text: string) => [...text].flatMap((letter) => [0, letter.charCodeAt(0)]);
const named = (text: string) => [0, 0, 0, 2 * text.length, ...wide(text)];
const FIRST_ANGLE = [0xc0, 0x14, 0, 0, 0, 0, 0, 0]; // -5 degrees
const NUMBERS_IN_ROW = 11;

function find(pattern: readonly number[], from: number): number {
  for (let i = from; i <= letadlo.length - pattern.length; i++) {
    if (pattern.every((byte, k) => letadlo[i + k] === byte)) return i;
  }
  throw new Error('Not in the project');
}

/** Rows of alpha, cd, cdp, cl, cm, transition above and below and more, after their number. */
export function readXfoilPolar(foil: string): XfoilPoint[] {
  const view = new DataView(letadlo.buffer, letadlo.byteOffset, letadlo.byteLength);
  const name = wide('T1_Re0.104_M0.03_N5.0');
  // The name of the airfoil stands right before the name of its polar.
  let polar = find(name, 0);
  const isRight = () => {
    const before = named(foil);
    for (let i = polar - 60; i < polar; i++) if (before.every((byte, k) => letadlo[i + k] === byte)) return true;
    return false;
  };
  while (!isRight()) polar = find(name, polar + 1);
  const start = find(FIRST_ANGLE, polar);
  return Array.from({ length: view.getInt32(start - 4) }, (_, row) => {
    const [alpha, cd, , cl, cm, upper, lower] = Array.from({ length: NUMBERS_IN_ROW }, (_, i) => view.getFloat64(start + 8 * (NUMBERS_IN_ROW * row + i)));
    return { alpha, cl, cd, cm, transition: [upper, lower] as const };
  });
}
