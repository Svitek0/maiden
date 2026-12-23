import { AIR_DENSITY } from './air.ts';
import { freestream } from './axes.ts';
import { addHorseshoeVelocity } from './horseshoe.ts';
import type { Mesh } from './mesh.ts';
import type { Vec3 } from './vec3.ts';
import { coreAt, wakeCores } from './vlm.ts';

// Lift along the span and the air around the airplane. Nothing is solved here, both follow from
// the circulation of the panels. Equations are in docs/notes.md.

/** Straight flight without sideslip. */
export interface Flow {
  mesh: Mesh;
  /** Circulation of every panel at flight speed 1. */
  circulation: Float64Array;
  alpha: number;
}

export interface SpanLoad {
  /** Middle of every strip, from the left tip to the right one. */
  y: number[];
  width: number[];
  /** Lift per length of span [N/m]. */
  load: number[];
}

/** Kutta-Joukowski: every metre of span carries density * speed * circulation of its strip. */
export function spanLoad({ mesh, circulation }: Flow, surface: number, speed: number): SpanLoad {
  const { chordwise, surfaceOfStrip, wakeStart, wakeEnd, wakePoint } = mesh;
  const result: SpanLoad = { y: [], width: [], load: [] };
  surfaceOfStrip.forEach((owner, strip) => {
    if (owner !== surface) return;
    let total = 0;
    for (let row = 0; row < chordwise; row++) total += circulation[strip * chordwise + row];
    result.y.push(wakePoint[3 * strip + 1]);
    result.width.push(wakeEnd[3 * strip + 1] - wakeStart[3 * strip + 1]);
    // The circulation belongs to speed 1 and grows with the speed.
    result.load.push(AIR_DENSITY * speed * (total * speed));
  });
  return result;
}

export const totalLift = ({ width, load }: SpanLoad): number =>
  load.reduce((sum, value, i) => sum + value * width[i], 0);

/** Elliptic load with the same lift and span. No other one has less induced drag. */
export const ellipticLoad = (lift: number, span: number, y: number): number =>
  ((4 * lift) / (Math.PI * span)) * Math.sqrt(Math.max(0, 1 - ((2 * y) / span) ** 2));

export type VelocityField = (point: Vec3) => Vec3;

/** Velocity of the air at any point, in multiples of the flight speed. Biot-Savart law. */
export function velocityField({ mesh, circulation, alpha }: Flow): VelocityField {
  const { chordwise, surfaceOfStrip, vortexStart, vortexEnd, wakeStart, wakeEnd } = mesh;
  const outer = freestream({ speed: 1, alpha, beta: 0 });
  const cores = wakeCores(mesh);
  const strips = surfaceOfStrip.length;
  const one = new Float64Array(3);

  return ([x, y, z]) => {
    let [u, v, w] = outer;
    for (let strip = 0; strip < strips; strip++) {
      const coreA = coreAt(cores[strip], x - wakeStart[3 * strip]) ** 2;
      const coreB = coreAt(cores[strip], x - wakeEnd[3 * strip]) ** 2;
      for (let j = strip * chordwise; j < (strip + 1) * chordwise; j++) {
        const strength = circulation[j];
        if (Math.abs(strength) < 1e-12) continue; // a fin in the plane of symmetry
        one.fill(0);
        addHorseshoeVelocity(
          one,
          x - vortexStart[3 * j],
          y - vortexStart[3 * j + 1],
          z - vortexStart[3 * j + 2],
          x - vortexEnd[3 * j],
          y - vortexEnd[3 * j + 1],
          z - vortexEnd[3 * j + 2],
          coreA,
          coreB,
        );
        u += strength * one[0];
        v += strength * one[1];
        w += strength * one[2];
      }
    }
    return [u, v, w];
  };
}
