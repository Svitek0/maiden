import { contourThrough, type NamedContour } from './shape.ts';

// Airfoils of NACA with four and five digits. Formulas: Ladson and Brooks, Development of a computer
// program to obtain ordinates for NACA 4-digit, 4-digit modified, 5-digit, and 16-series airfoils,
// NASA TM X-3284 (1975). Everything is in fractions of the chord.

/** Height and slope of the middle between both sides. */
export type NacaCamber = (x: number) => { height: number; slope: number };

export interface NacaShape {
  camber: NacaCamber;
  thickness: number;
  /** What the digits mean. */
  meaning: string;
}

const LEAST_THICKNESS = 4;
const MOST_THICKNESS = 30;

export function nacaShape(digits: string): NacaShape {
  if (!/^(\d{4}|\d{5})$/.test(digits)) throw new Error('Type four or five digits, for example 2412 or 23012');
  const percent = Number(digits.slice(-2));
  if (percent < LEAST_THICKNESS || percent > MOST_THICKNESS) {
    throw new Error(`The last two digits are the thickness, from ${String(LEAST_THICKNESS).padStart(2, '0')} to ${MOST_THICKNESS} %`);
  }
  const [first, second, third] = [...digits].map(Number);
  const { camber, meaning } = digits.length === 4 ? fourDigits(first, second) : fiveDigits(first, second, third);
  return { camber, thickness: percent / 100, meaning: `${meaning}, thickness ${percent} %` };
}

/** Two parabolas that meet at the highest point. */
function fourDigits(height: number, place: number): Omit<NacaShape, 'thickness'> {
  if (height === 0) return { camber: () => ({ height: 0, slope: 0 }), meaning: 'Symmetric' };
  if (place === 0) throw new Error('The second digit is the place of the camber, from 1 to 9 tenths of the chord');
  const [m, p] = [height / 100, place / 10];
  return {
    camber: (x) => {
      const scale = m / (x < p ? p : 1 - p) ** 2;
      return { height: scale * (x < p ? 2 * p * x - x * x : 1 - 2 * p + 2 * p * x - x * x), slope: 2 * scale * (p - x) };
    },
    meaning: `Camber ${height} % at ${10 * place} %`,
  };
}

/** For lift 0.3: end of the front part, its size, and for a raised tail the size of the rear part to the front one. */
const PLAIN: Record<number, readonly [end: number, size: number]> = {
  1: [0.058, 361.4],
  2: [0.126, 51.64],
  3: [0.2025, 15.957],
  4: [0.29, 6.643],
  5: [0.391, 3.23],
};
const REFLEXED: Record<number, readonly [end: number, size: number, rear: number]> = {
  2: [0.13, 51.99, 0.000764],
  3: [0.217, 15.793, 0.00677],
  4: [0.318, 6.52, 0.0303],
  5: [0.441, 3.191, 0.1355],
};

/** A curved front and a straight rear part. With a raised tail the rear part curves up and the moment is about zero. */
function fiveDigits(lift: number, place: number, kind: number): Omit<NacaShape, 'thickness'> {
  if (lift === 0) throw new Error('The first digit is the lift, from 1 up');
  if (kind > 1) throw new Error('The third digit is 0, or 1 for a raised tail');
  const found = (kind === 1 ? REFLEXED : PLAIN)[place];
  if (!found) throw new Error(`The second digit is the place of the camber, from ${kind === 1 ? 2 : 1} to 5`);
  const [m, size, rear = 0] = found;
  // The table is for lift 0.3, which is the digit 2.
  const k = (size * lift) / 2 / 6;
  const camber: NacaCamber =
    kind === 0
      ? (x) =>
          x < m
            ? { height: k * (x ** 3 - 3 * m * x * x + m * m * (3 - m) * x), slope: k * (3 * x * x - 6 * m * x + m * m * (3 - m)) }
            : { height: k * m ** 3 * (1 - x), slope: -k * m ** 3 }
      : (x) => {
          const line = -rear * (1 - m) ** 3 - m ** 3;
          const curve = x < m ? 1 : rear;
          return { height: k * (curve * (x - m) ** 3 + line * x + m ** 3), slope: k * (3 * curve * (x - m) ** 2 + line) };
        };
  const design = (0.15 * lift).toFixed(2);
  return { camber, meaning: `Made for lift ${design}, camber highest at ${5 * place} %${kind === 1 ? ', raised tail' : ''}` };
}

/** Half of the thickness at x. The trailing edge is a bit blunt, as it was in the original airfoils. */
export const halfThickness = (x: number, thickness: number): number =>
  5 * thickness * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1015 * x ** 4);

/** Steps on one side. There are more of them at the nose and at the tail. */
const POINTS = 80;

/** The exact outline, from the trailing edge over the top to the nose and back. */
export function nacaPoints(digits: string, count = POINTS): (readonly [x: number, z: number])[] {
  const { camber, thickness } = nacaShape(digits);
  const side = (sign: 1 | -1) =>
    Array.from({ length: count + 1 }, (_, i) => {
      const x = (1 - Math.cos((Math.PI * i) / count)) / 2;
      const { height, slope } = camber(x);
      // The thickness stands straight up from the middle line, not from the chord.
      const [half, length] = [sign * halfThickness(x, thickness), Math.hypot(1, slope)];
      return [x - (half * slope) / length, height + half / length] as const;
    });
  return [...side(1).reverse(), ...side(-1).slice(1)];
}

export const nacaAirfoil = (digits: string): NamedContour => ({ name: `NACA ${digits}`, contour: contourThrough(nacaPoints(digits), true) });
