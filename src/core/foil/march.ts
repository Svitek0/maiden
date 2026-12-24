import { type Air, type Equations, equations, firstEquations, type Interval, type Station, startingStress, transitionBetween } from './layer.ts';

// First guess of the layer: point after point downstream, with the speed of the flow without
// friction. Where the layer would separate, no solution exists for a given speed. There the shape is
// chosen instead and the speed follows from it.

/** From this shape on the speed is no longer given. */
const LIMIT = { laminar: 3.8, transition: 2.5, turbulent: 2.5, wake: 2.5 } as const;
const STEPS = 30;

/** Solves a small system with row pivoting. Overwrites both. */
export function solveSmall(matrix: number[][], right: number[]): number[] {
  const size = right.length;
  for (let k = 0; k < size; k++) {
    let pivot = k;
    for (let i = k + 1; i < size; i++) if (Math.abs(matrix[i][k]) > Math.abs(matrix[pivot][k])) pivot = i;
    [matrix[k], matrix[pivot]] = [matrix[pivot], matrix[k]];
    [right[k], right[pivot]] = [right[pivot], right[k]];
    for (let i = k + 1; i < size; i++) {
      const factor = matrix[i][k] / matrix[k][k];
      for (let j = k; j < size; j++) matrix[i][j] -= factor * matrix[k][j];
      right[i] -= factor * right[k];
    }
  }
  for (let i = size - 1; i >= 0; i--) {
    for (let j = i + 1; j < size; j++) right[i] -= matrix[i][j] * right[j];
    right[i] /= matrix[i][i];
  }
  return right;
}

const STATE = ['theta', 'delta', 'third', 'speed'] as const;

/** Finds the state of one point from its equations. With `targetShape` the speed is free. */
function newton(start: Station, residual: (station: Station) => Equations, kind: Interval, targetShape: () => number): Station | null {
  let two = { ...start };
  let shape: number | null = null;
  for (let step = 0; step < STEPS; step++) {
    const now = residual(two);
    const size = shape === null ? 3 : 4;
    const matrix: number[][] = Array.from({ length: size }, () => []);
    for (let column = 0; column < size; column++) {
      const name = STATE[column];
      const change = 1e-6 * Math.max(Math.abs(two[name]), name === 'third' ? 1e-2 : 0);
      const moved = residual({ ...two, [name]: two[name] + change });
      for (let row = 0; row < 3; row++) matrix[row][column] = (moved[row] - now[row]) / change;
    }
    const right = now.map((value) => -value);
    if (shape !== null) {
      matrix[3] = [-two.delta / two.theta ** 2, 1 / two.theta, 0, 0];
      right.push(shape - two.delta / two.theta);
    }
    const [dTheta, dDelta, dThird, dSpeed = 0] = solveSmall(matrix, right);
    const isLaminar = kind === 'laminar';
    const largest = Math.max(
      Math.abs(dTheta / two.theta),
      Math.abs(dDelta / two.delta),
      Math.abs(isLaminar ? dThird / 10 : dThird / two.third),
      Math.abs(dSpeed / two.speed),
    );
    if (!Number.isFinite(largest)) return null;
    const relax = Math.min(1, 0.3 / largest);
    const h = (two.delta + relax * dDelta) / (two.theta + relax * dTheta);
    if (shape === null && h > LIMIT[kind]) {
      shape = targetShape();
      continue;
    }
    two = {
      ...two,
      theta: two.theta + relax * dTheta,
      delta: two.delta + relax * dDelta,
      third: isLaminar ? two.third + relax * dThird : Math.min(0.3, Math.max(1e-7, two.third + relax * dThird)),
      speed: two.speed + relax * dSpeed,
    };
    two.delta = Math.max(two.delta, two.theta * (kind === 'wake' ? 1.00005 : 1.02));
    if (largest < 1e-6) return two;
  }
  return null;
}

/** State at the first point after the stagnation point. */
export function firstStation(speed: number, at: number, air: Air): Station {
  const theta = Math.sqrt((0.075 * at) / (speed * air.reynolds)); // Thwaites
  const guess = { theta, delta: 2.2 * theta, third: 0, speed, at, gap: 0 };
  return newton(guess, (station) => firstEquations(station, air), 'laminar', () => 2.2) ?? guess;
}

export interface March {
  stations: Station[];
  /** Index of the first turbulent point. The length when there is none. */
  turbulentFrom: number;
}

/** One side of the airfoil from the stagnation point to the trailing edge. */
export function marchSide(speeds: readonly number[], distances: readonly number[], air: Air): March {
  const stations = [firstStation(speeds[0], distances[0], air)];
  let turbulentFrom = speeds.length;
  for (let i = 1; i < speeds.length; i++) {
    const one = stations[i - 1];
    const guess = { ...one, speed: speeds[i], at: distances[i] };
    let kind: Interval = i < turbulentFrom ? 'laminar' : 'turbulent';
    let two = marchStep(kind, one, guess, air);
    if (kind === 'laminar' && two.third >= air.critical) {
      kind = 'transition';
      turbulentFrom = i;
      two = marchStep(kind, one, { ...two, speed: speeds[i], third: startingStress(two, air) }, air);
    }
    stations.push(two);
  }
  return { stations, turbulentFrom };
}

export function marchWake(first: Station, speeds: readonly number[], distances: readonly number[], gaps: readonly number[], air: Air): Station[] {
  const stations = [first];
  for (let i = 1; i < speeds.length; i++) {
    const one = stations[i - 1];
    stations.push(marchStep('wake', one, { ...one, speed: speeds[i], at: distances[i], gap: gaps[i] }, air));
  }
  return stations;
}

function marchStep(kind: Interval, one: Station, guess: Station, air: Air): Station {
  const h1 = one.delta / one.theta;
  const step = (guess.at - one.at) / one.theta;
  const target = () => {
    if (kind === 'laminar') return Math.max(h1 + 0.03 * step, LIMIT.laminar);
    if (kind === 'turbulent') return Math.max(h1 - 0.15 * step, LIMIT.turbulent);
    if (kind === 'transition') {
      const part = (transitionBetween(one, guess, air).at - one.at) / (guess.at - one.at);
      return Math.max(h1 + (0.03 * part - 0.15 * (1 - part)) * step, LIMIT.transition);
    }
    let h = h1;
    for (let i = 0; i < 6; i++) h -= (h + 0.03 * step * (h - 1) ** 3 - h1) / (1 + 0.09 * step * (h - 1) ** 2);
    return Math.max(h, 1.01);
  };
  const found = newton(guess, (station) => equations(kind, one, station, air), kind, target);
  if (found) return found;
  // Rare. A rough state is enough, the coupled solution starts from it anyway.
  if (kind === 'wake') {
    const ratio = (guess.at - one.at) / (10 * one.delta);
    return { ...guess, theta: one.theta, delta: (one.delta + one.theta * ratio) / (1 + ratio), third: one.third };
  }
  const growth = Math.sqrt(guess.at / one.at);
  return { ...guess, theta: one.theta * growth, delta: one.delta * growth };
}
