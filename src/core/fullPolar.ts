import { type AirfoilId, contourOf, meanLineOf, negativeStallPoint, polarAt, REYNOLDS, stallPoint } from './airfoils.ts';
import { thinAirfoil } from './meanLine.ts';
import { degToRad } from './units.ts';

// Lift, drag and moment of an airfoil at any angle, also backwards and stalled. Up to the stall
// it is the polar of NeuralFoil. Past it AERODAS takes over, which Spera fitted to wind tunnel
// measurements at Re 250 000 and aspect ratios from 6 up (NASA/CR-2008-215434, equations 8 to 12).

export interface Section {
  airfoil: AirfoilId;
  /** Of the whole surface. Air slips around the tips, so a short stalled wing has less drag. */
  aspectRatio: number;
  /**
   * The polar of a thin airfoil is flat around zero lift, but only in calm air. A tail in the wake
   * of the wing does not have that, so it follows thin airfoil theory until close to the stall.
   */
  isInWake: boolean;
}

/** Values at one angle and Reynolds number. */
export interface SectionPoint {
  cl: number;
  cd: number;
  /** About the quarter chord, positive nose up. */
  cm: number;
  /** 1 while the flow follows the airfoil, 0 when it has left it. */
  attached: number;
}

/** One value for every degree from -180 to 180, row by row for every Reynolds number. */
export interface FullPolar {
  cl: Float64Array;
  cd: Float64Array;
  cm: Float64Array;
  attached: Float64Array;
}

const COLUMNS = 361;
/** Angles [deg] where the polar fades into AERODAS. The polar table ends at 20. */
const FADE = [16, 30] as const;
/** Flow leaves the airfoil within this many degrees after the highest lift. */
const SEPARATION = 8;
/** Share of the stall angle where a tail in the wake returns to its polar. */
const IDEAL_UNTIL = 0.6;

const smooth = (from: number, to: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export function fullPolar({ airfoil, aspectRatio, isInWake }: Section): FullPolar {
  const size = COLUMNS * REYNOLDS.length;
  const table: FullPolar = {
    cl: new Float64Array(size),
    cd: new Float64Array(size),
    cm: new Float64Array(size),
    attached: new Float64Array(size),
  };
  const stalled = stalledSection(maxThickness(airfoil), aspectRatio);
  const ideal = thinAirfoil(meanLineOf(airfoil));

  REYNOLDS.forEach((reynolds, row) => {
    const upper = stallPoint(airfoil, reynolds).alpha;
    const lower = negativeStallPoint(airfoil, reynolds).alpha;
    for (let column = 0; column < COLUMNS; column++) {
      const degrees = column - 180;
      const alpha = degToRad(degrees);
      const point = polarAt(airfoil, alpha, reynolds);
      if (isInWake) {
        const share = smooth(IDEAL_UNTIL, 1, alpha > 0 ? alpha / upper : alpha / lower);
        point.cl = mix(2 * Math.PI * (alpha - ideal.zeroLiftAngle), point.cl, share);
        point.cm = mix(ideal.moment, point.cm, share);
      }
      const past = stalled(alpha);
      const fade = smooth(FADE[0], FADE[1], Math.abs(degrees));
      const at = row * COLUMNS + column;
      table.cl[at] = mix(point.cl, past.cl, fade);
      table.cd[at] = mix(point.cd, past.cd, fade);
      table.cm[at] = mix(point.cm, past.cm, fade);
      const beyond = alpha > 0 ? alpha - upper : lower - alpha;
      table.attached[at] = 1 - smooth(0, degToRad(SEPARATION), beyond);
    }
  });
  return table;
}

/** AERODAS past the stall. In reverse the same plate only flies backwards. Exported for the tests. */
export function stalledSection(thickness: number, aspectRatio: number): (alpha: number) => { cl: number; cd: number; cm: number } {
  const mostLift = 1.19 * (1 - thickness ** 2) * (0.65 + 0.35 * Math.exp(-((9 / aspectRatio) ** 2.3)));
  const mostDrag =
    2.3 * Math.exp(-((0.65 * thickness) ** 0.9)) * (0.52 + 0.48 * Math.exp(-((6.5 / aspectRatio) ** 1.1)));
  const reduction = 1.632 - mostLift;
  const power = 1 + mostLift / reduction;
  /** Drag at the start of the stall, where the sine begins. */
  const [startAngle, startDrag] = [15, 0.14];

  return (alpha) => {
    const angle = Math.abs((alpha * 180) / Math.PI);
    const fromFront = Math.min(angle, 180 - angle);
    // The formula is meant for a stalled plate. With the edge to the air it has to end at zero lift.
    const beforeFlat = Math.abs(92 - angle); // the measured lift changes its sign at 92 degrees
    const lift =
      smooth(0, startAngle, fromFront) *
      Math.max(0, 0.032 * beforeFlat - reduction * (beforeFlat / 51) ** power);
    const rise = Math.max(0, (fromFront - startAngle) / (90 - startAngle));
    const cd = startDrag + (mostDrag - startDrag) * Math.sin((Math.PI / 2) * rise);
    const cl = Math.sign(alpha) * Math.sign(92 - angle) * lift;
    // The force of a stalled plate sits between a quarter and a half of the chord (Rayleigh).
    const normal = cl * Math.cos(alpha) + cd * Math.sin(alpha);
    const sine = Math.abs(Math.sin(alpha));
    const center = 0.5 - (0.75 * Math.cos(alpha)) / (4 + Math.PI * sine);
    return { cl, cd, cm: -normal * (center - 0.25) };
  };
}

function maxThickness(airfoil: AirfoilId): number {
  const { upper, lower } = contourOf(airfoil);
  return Math.max(...upper.map((top, i) => top - lower[i]));
}

const LOG_REYNOLDS = REYNOLDS.map(Math.log);

/** Reads the table. Writes into `out`, because this runs tens of thousands of times a second. */
export function readFullPolar(table: FullPolar, alpha: number, reynolds: number, out: SectionPoint): void {
  const log = Math.log(reynolds);
  let row = 0;
  while (row < LOG_REYNOLDS.length - 2 && log >= LOG_REYNOLDS[row + 1]) row++;
  const down = Math.min(1, Math.max(0, (log - LOG_REYNOLDS[row]) / (LOG_REYNOLDS[row + 1] - LOG_REYNOLDS[row])));

  let degrees = (alpha * 180) / Math.PI;
  degrees -= 360 * Math.floor((degrees + 180) / 360); // -180..180
  const column = Math.min(COLUMNS - 2, Math.floor(degrees + 180));
  const right = degrees + 180 - column;

  const a = row * COLUMNS + column;
  const b = a + COLUMNS;
  const [w1, w2, w3, w4] = [(1 - down) * (1 - right), (1 - down) * right, down * (1 - right), down * right];
  out.cl = w1 * table.cl[a] + w2 * table.cl[a + 1] + w3 * table.cl[b] + w4 * table.cl[b + 1];
  out.cd = w1 * table.cd[a] + w2 * table.cd[a + 1] + w3 * table.cd[b] + w4 * table.cd[b + 1];
  out.cm = w1 * table.cm[a] + w2 * table.cm[a + 1] + w3 * table.cm[b] + w4 * table.cm[b + 1];
  out.attached =
    w1 * table.attached[a] + w2 * table.attached[a + 1] + w3 * table.attached[b] + w4 * table.attached[b + 1];
}
