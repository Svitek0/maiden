import { factorize, solveLinear } from '../lu.ts';
import { type Air, type Equations, equations, firstEquations, type Interval, type Station, startingStress, transitionBetween, wakeEquations, wavesAfter, wavesBetween } from './layer.ts';
import { layerAt } from './closures.ts';
import { marchSide, marchWake } from './march.ts';
import { type Outline, type Panels, panelsOf } from './outline.ts';
import { airfoilResponse, type Coupling, couplingOf, type Potential, potentialOf, pressureForces, type Wake, wakeOf } from './potential.ts';

// Flow around an airfoil with friction. The layer at the surface pushes the outer flow away, and the
// outer flow decides how the layer grows. Both are solved together with Newton's method.
//
// Unknowns at every point: theta, the third variable of the layer, and the pushed away flow
// M = speed times displacement thickness. The speeds follow from all M at once (see couplingOf).
// Three equations of the layer at every point: two of them give theta and the third variable as a
// sum over all M, the last one is one row of the final system. That one has only as many rows as
// there are points, a few milliseconds of work.

export interface Foil {
  panels: Panels;
  potential: Potential;
  ownResponse: Float64Array;
}

export function prepareFoil(outline: Outline, corners?: number): Foil {
  const panels = panelsOf(outline, corners);
  const potential = potentialOf(panels);
  return { panels, potential, ownResponse: airfoilResponse(potential) };
}

/** State of the layer everywhere. The airfoil first in the order of its corners, then the wake. */
export interface FoilFlow {
  alpha: number;
  air: Air;
  wake: Wake;
  theta: Float64Array;
  delta: Float64Array;
  third: Float64Array;
  /** Signed, positive in the order of the corners. */
  speed: Float64Array;
  gap: Float64Array;
  /** The flow stops between this corner and the next one. */
  stagnation: number;
  /** For the upper and the lower side: how many of its points from the stagnation on are laminar. */
  laminar: [number, number];
  iterations: number;
}

export interface FoilResult {
  cl: number;
  cd: number;
  cm: number;
  /** Part of the drag from friction. */
  friction: number;
  /** Where the layer turns turbulent, as a fraction of the chord. 1 when it does not. */
  transition: [upper: number, lower: number];
}

const WAKE_POINTS = 24;
const MAX_STEPS = 25;
/** Largest relative change in the last step. */
const DONE = 1e-5;
const SLOWEST = 1e-6;

/** Null when no steady solution was found, usually far past the stall. */
export function solveFoil(foil: Foil, alpha: number, air: Air, previous?: FoilFlow | null): FoilFlow | null {
  const { potential, panels } = foil;
  const wake = wakeOf(potential, alpha, WAKE_POINTS);
  const coupling = couplingOf(potential, wake, alpha, foil.ownResponse);
  const fresh = () => firstGuess(panels, potential, wake, coupling, alpha, air);
  const last = () => previous && { ...copyOf(previous), alpha, air, wake, iterations: 0 };
  for (const guess of previous ? [last, fresh] : [fresh]) {
    const flow = guess()!;
    if (settle(flow, panels, coupling, MAX_STEPS, DONE)) return flow;
  }
  for (const guess of previous ? [last, fresh] : [fresh]) {
    const flow = searchTransition(guess()!, panels, coupling);
    if (flow) return flow;
  }
  // The first guess is laminar as long as it can be. Behind a bump such a layer comes off and Newton's
  // method gets lost. A turbulent one holds on to the surface, and the transition then moves from the nose
  // to its place. With a flow to start from there is no need for that, and past the stall it would only cost time.
  return previous ? null : searchTransition(fresh(), panels, coupling, NEAR_NOSE);
}

/** Part of the way from the stagnation point to the first guess of the transition. */
const NEAR_NOSE = 0.05;

const copyOf = (flow: FoilFlow): FoilFlow => ({
  ...flow,
  theta: flow.theta.slice(),
  delta: flow.delta.slice(),
  third: flow.third.slice(),
  speed: flow.speed.slice(),
  laminar: [...flow.laminar],
});

/** Newton's method until nothing changes. */
function settle(flow: FoilFlow, panels: Panels, coupling: Coupling, steps: number, done: number, trips?: Trips): boolean {
  for (let step = 1; step <= steps; step++) {
    const change = improve(flow, panels, coupling, trips);
    flow.iterations++;
    if (!Number.isFinite(change)) return false;
    if (change < done) return true;
  }
  return false;
}

/** Places of the transition along the outline, upper and lower side. Held where they are. */
type Trips = [upper: number, lower: number];

/**
 * The slow and safe way. How big the waves are at the transition depends on its place like the
 * teeth of a saw, one for every panel, and Newton's method can jump between two teeth forever.
 * With the transition held in place it always works, so the place is searched for from outside.
 */
function searchTransition(flow: FoilFlow, panels: Panels, coupling: Coupling, share = 1): FoilFlow | null {
  const n = panels.s.length;
  const ends = [panels.s[0], panels.s[n - 1]];
  const { critical } = flow.air;
  const zero = stagnationPlace(panels, flow.speed, flow.stagnation);
  const trips: Trips = [0, 1].map((side) => {
    const corners = sideOf(flow, n, side as 0 | 1);
    const place = panels.s[corners[Math.min(flow.laminar[side], corners.length - 1)]];
    return share === 1 ? place : zero + share * (place - zero);
  }) as Trips;
  // For both sides the last place with too small waves and the last one with too big waves.
  const small: (Try | null)[] = [null, null];
  const big: (Try | null)[] = [null, null];
  let good = copyOf(flow);
  let from: Trips = [...trips];
  let [failures, hasSolution] = [0, false];
  for (let round = 0; round < SEARCH_ROUNDS; round++) {
    const next = copyOf(good);
    if (!settle(next, panels, coupling, 25, 1e-4, trips)) {
      // Too far from the last solution, go only half of the way.
      if (!hasSolution || ++failures > MOST_FAILURES) return null;
      for (const side of [0, 1]) trips[side] = (trips[side] + from[side]) / 2;
      continue;
    }
    [good, from, hasSolution] = [next, [...trips], true];
    let isDone = true;
    for (const side of [0, 1] as const) {
      const end = ends[side];
      const direction = side === 0 ? -1 : 1; // downstream
      const missing = critical - wavesAtTrip(good, panels, trips[side], side);
      const isAtEnd = trips[side] === end;
      if (Math.abs(missing) < 1e-3 || (isAtEnd && missing > 0)) continue;
      isDone = false;
      const here: Try = { place: trips[side], missing };
      if (missing > 0) small[side] = here;
      else big[side] = here;
      const [low, high] = [small[side], big[side]];
      // The other side moves too, so an old bracket can turn out to be wrong.
      const isBracket = low && high && (high.place - low.place) * direction > 1e-7;
      if (isBracket) {
        const straight = low.missing / (low.missing - high.missing);
        const part = round % 3 === 2 ? 0.5 : Math.max(0.05, Math.min(0.95, straight));
        trips[side] = low.place + (high.place - low.place) * part;
      } else {
        if (missing > 0) big[side] = null;
        else small[side] = null;
        const step = Math.max(0.002, Math.min(0.04, Math.abs(missing) * 0.02));
        const place = trips[side] + direction * Math.sign(missing) * step;
        trips[side] = (end - place) * direction < 0 ? end : place;
      }
    }
    if (isDone) return good;
  }
  return null;
}

interface Try {
  place: number;
  missing: number;
}

const SEARCH_ROUNDS = 50;
/**
 * In all steps together. A search that ends well fails three times at most. When the bubble jumps from one
 * state to another and there is no steady flow in between, it would only come closer and closer to the jump.
 */
const MOST_FAILURES = 6;

/** The corner behind the trip and how far from the one before it. */
function tripPart({ s }: Panels, corners: readonly number[], trip: number): { k: number; part: number } {
  const direction = corners.length > 1 && s[corners[1]] < s[corners[0]] ? -1 : 1;
  let k = 1;
  while (k < corners.length && (trip - s[corners[k]]) * direction > 0) k++;
  if (k >= corners.length || trip === s[corners[corners.length - 1]]) return { k: corners.length, part: 1 };
  const [one, two] = [s[corners[k - 1]], s[corners[k]]];
  return { k, part: Math.max(0, Math.min(1, (trip - one) / (two - one))) };
}

function wavesAtTrip(flow: FoilFlow, panels: Panels, trip: number, side: 0 | 1): number {
  const corners = sideOf(flow, panels.s.length, side);
  const at = distancesOf(panels, flow.wake, flow.speed, flow.stagnation);
  const { k, part } = tripPart(panels, corners, trip);
  let waves = 0;
  const before = (i: number): Station => ({ ...stationAt(flow, at, corners[i]), third: waves });
  for (let i = 1; i < k; i++) waves = wavesAfter(before(i - 1), stationAt(flow, at, corners[i]), flow.air);
  return k < corners.length ? wavesBetween(before(k - 1), stationAt(flow, at, corners[k]), part, flow.air) : waves;
}

/** Corners of one side from the stagnation point to the trailing edge. */
export const sideOf = (flow: FoilFlow, corners: number, side: 0 | 1): number[] =>
  side === 0
    ? Array.from({ length: flow.stagnation + 1 }, (_, i) => flow.stagnation - i)
    : Array.from({ length: corners - flow.stagnation - 1 }, (_, i) => flow.stagnation + 1 + i);

function stagnationPlace({ s }: Panels, speed: Float64Array, i: number): number {
  return (speed[i + 1] * s[i] - speed[i] * s[i + 1]) / (speed[i + 1] - speed[i]);
}

/** Distances from the stagnation point along the surface and on into the wake. */
export function distancesOf(panels: Panels, wake: Wake, speed: Float64Array, stagnation: number): Float64Array {
  const n = panels.s.length;
  const zero = stagnationPlace(panels, speed, stagnation);
  const at = new Float64Array(n + wake.s.length);
  for (let i = 0; i < n; i++) at[i] = Math.max(1e-9, Math.abs(panels.s[i] - zero));
  for (let i = 0; i < wake.s.length; i++) at[n + i] = at[n - 1] + wake.s[i] + 1e-5;
  return at;
}

function firstGuess(panels: Panels, potential: Potential, wake: Wake, { speed, size }: Coupling, alpha: number, air: Air): FoilFlow {
  const n = panels.x.length;
  // The stagnation point is the first place where the flow turns around.
  let stagnation = 0;
  while (stagnation < n - 2 && !(speed[stagnation] < 0 && speed[stagnation + 1] >= 0)) stagnation++;
  const flow: FoilFlow = {
    alpha,
    air,
    wake,
    theta: new Float64Array(size),
    delta: new Float64Array(size),
    third: new Float64Array(size),
    speed: speed.slice(),
    gap: deadAir(potential, wake, size),
    stagnation,
    laminar: [0, 0],
    iterations: 0,
  };
  keepDirections(flow, n);
  const at = distancesOf(panels, wake, flow.speed, stagnation);
  const put = (i: number, station: Station, sign: number) => {
    flow.theta[i] = station.theta;
    flow.delta[i] = station.delta;
    flow.third[i] = station.third;
    flow.speed[i] = sign * station.speed;
  };
  for (const side of [0, 1] as const) {
    const corners = sideOf(flow, n, side);
    const { stations, turbulentFrom } = marchSide(corners.map((i) => Math.abs(flow.speed[i])), corners.map((i) => at[i]), air);
    corners.forEach((corner, k) => put(corner, stations[k], side === 0 ? -1 : 1));
    flow.laminar[side] = turbulentFrom;
  }
  const points = Array.from({ length: size - n }, (_, i) => n + i);
  const first = startOfWake(flow, n, at);
  const stations = marchWake(first, points.map((i) => Math.max(0.05, speed[i])), points.map((i) => at[i]), points.map((i) => flow.gap[i]), air);
  points.forEach((i, k) => put(i, stations[k], 1));
  return flow;
}

function startOfWake(flow: FoilFlow, n: number, at: Float64Array): Station {
  const [upper, lower] = [stationAt(flow, at, 0), stationAt(flow, at, n - 1)];
  const zero: Station = { theta: 0, delta: 0, third: 0, speed: flow.speed[n], at: at[n], gap: flow.gap[n] };
  const [theta, delta, third] = wakeEquations(zero, upper, lower, turbulentEnds(flow, n), flow.air);
  return { ...zero, theta: -theta, delta: -delta, third: -third };
}

const turbulentEnds = (flow: FoilFlow, n: number): [boolean, boolean] => [
  flow.laminar[0] < flow.stagnation + 1,
  flow.laminar[1] < n - flow.stagnation - 1,
];

/** The air right behind a blunt trailing edge does not move. Its height falls to zero downstream. */
function deadAir({ gap, panels: { x, z } }: Potential, wake: Wake, size: number): Float64Array {
  const heights = new Float64Array(size);
  const n = x.length;
  if (gap <= 0) return heights;
  const reach = 2.5 * gap;
  // How fast the airfoil gets thinner at its end.
  const slope = (i: number, j: number) => (z[i] - z[j]) / (x[i] - x[j]);
  const thinning = Math.max(-1.2, Math.min(1.2, slope(0, 1) - slope(n - 1, n - 2)));
  for (let i = 0; i < size - n; i++) {
    const part = wake.s[i] / reach;
    if (part < 1) heights[n + i] = gap * (1 + (2 + 2.5 * thinning) * part) * (1 - part) ** 2;
  }
  return heights;
}

const stationAt = (flow: FoilFlow, at: Float64Array, i: number): Station => ({
  theta: flow.theta[i],
  delta: flow.delta[i],
  third: flow.third[i],
  speed: Math.abs(flow.speed[i]),
  at: at[i],
  gap: flow.gap[i],
});

const PARTS = ['theta', 'delta', 'third', 'speed', 'at'] as const;

/** Derivatives of the three equations by the five numbers of one station (rows by equation). */
function slopes(station: Station, now: Equations, isWave: boolean, evaluate: (moved: Station) => Equations): number[][] {
  const table: number[][] = [[], [], []];
  for (const part of PARTS) {
    const change = 1e-6 * Math.max(Math.abs(station[part]), part === 'third' && isWave ? 1 : 0);
    const moved = evaluate({ ...station, [part]: station[part] + change });
    for (let row = 0; row < 3; row++) table[row].push((moved[row] - now[row]) / change);
  }
  return table;
}

/** One step of Newton's method. Returns the largest relative change. */
function improve(flow: FoilFlow, panels: Panels, { speed: calm, response, size }: Coupling, trips?: Trips): number {
  const { theta, delta, third, speed, gap, air, stagnation } = flow;
  const n = panels.x.length;
  const at = distancesOf(panels, flow.wake, speed, stagnation);

  // Difference between the speeds and those that the pushed away flow gives right now.
  const mass = speed.map((value, i) => value * (delta[i] + gap[i]));
  const missing = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    let sum = calm[i] - speed[i];
    for (let j = 0; j < size; j++) sum += response[i * size + j] * mass[j];
    missing[i] = sum;
  }

  // How the stagnation point moves with the two speeds around it.
  const [sa, sb, qa, qb] = [panels.s[stagnation], panels.s[stagnation + 1], speed[stagnation], speed[stagnation + 1]];
  const moves = [(qb * (sa - sb)) / (qb - qa) ** 2, (qa * (sb - sa)) / (qb - qa) ** 2];

  // Changes of theta and of the third variable as sums over the changes of M, with a constant last.
  const width = size + 1;
  const thetaRows = new Float64Array(size * width);
  const thirdRows = new Float64Array(size * width);
  const system = new Float64Array(size * size);
  const right = new Float64Array(size);
  const rows = [new Float64Array(width), new Float64Array(width), new Float64Array(width)];
  const bySpeed = new Map<number, number>();

  /** Adds one station that takes part in an equation. `sign` is the direction of its flow. */
  const addStation = (row: Float64Array, i: number, table: readonly number[], isSolved: boolean) => {
    const [byTheta, byDelta, byThird, byAbsolute, byPlace] = table;
    if (isSolved) {
      for (let j = 0; j < width; j++) row[j] += byTheta * thetaRows[i * width + j] + byThird * thirdRows[i * width + j];
    }
    // M = speed (delta + gap), so a change of delta is made of changes of M and of the speed.
    row[i] += byDelta / speed[i];
    const sign = i < n && i <= stagnation ? -1 : 1;
    const more = (corner: number, value: number) => bySpeed.set(corner, (bySpeed.get(corner) ?? 0) + value);
    more(i, byAbsolute * sign - (byDelta * (delta[i] + gap[i])) / speed[i]);
    more(stagnation, -sign * byPlace * moves[0]);
    more(stagnation + 1, -sign * byPlace * moves[1]);
  };
  const finishRow = (row: Float64Array, value: number) => {
    for (const [corner, factor] of bySpeed) {
      const from = corner * size;
      for (let j = 0; j < size; j++) row[j] += factor * response[from + j];
      row[size] += factor * missing[corner];
    }
    bySpeed.clear();
    row[size] += value;
  };
  /** Takes theta and the third variable of point i out of the three equations. */
  const solveStation = (i: number, own: number[][], isWave: boolean) => {
    const scale = [theta[i], isWave ? 1 : third[i]];
    const factors = own.map((table) => [table[0] * scale[0], table[2] * scale[1]]);
    const order = [0, 1, 2];
    for (let k = 0; k < 2; k++) {
      let pivot = k;
      for (let r = k + 1; r < 3; r++) if (Math.abs(factors[order[r]][k]) > Math.abs(factors[order[pivot]][k])) pivot = r;
      [order[k], order[pivot]] = [order[pivot], order[k]];
      const from = order[k];
      for (let r = k + 1; r < 3; r++) {
        const to = order[r];
        const factor = factors[to][k] / factors[from][k];
        for (let c = k; c < 2; c++) factors[to][c] -= factor * factors[from][c];
        for (let j = 0; j < width; j++) rows[to][j] -= factor * rows[from][j];
      }
    }
    const [first, second, last] = order;
    for (let j = 0; j < width; j++) {
      const y = -rows[second][j] / factors[second][1];
      thirdRows[i * width + j] = y * scale[1];
      thetaRows[i * width + j] = ((-rows[first][j] - factors[first][1] * y) / factors[first][0]) * scale[0];
    }
    const largest = rows[last].subarray(0, size).reduce((most, value) => Math.max(most, Math.abs(value)), 0) || 1;
    for (let j = 0; j < size; j++) system[i * size + j] = rows[last][j] / largest;
    right[i] = -rows[last][size] / largest;
  };

  const interval = (kind: Interval, from: number, to: number, part?: number) => {
    const [one, two] = [stationAt(flow, at, from), stationAt(flow, at, to)];
    const now = equations(kind, one, two, air, part);
    const before = slopes(one, now, kind === 'laminar' || kind === 'transition', (moved) => equations(kind, moved, two, air, part));
    const own = slopes(two, now, kind === 'laminar', (moved) => equations(kind, one, moved, air, part));
    rows.forEach((row, r) => {
      row.fill(0);
      addStation(row, from, before[r], true);
      addStation(row, to, own[r], false);
      finishRow(row, now[r]);
    });
    solveStation(to, own, kind === 'laminar');
  };

  for (const side of [0, 1] as const) {
    const corners = sideOf(flow, n, side);
    const first = stationAt(flow, at, corners[0]);
    const now = firstEquations(first, air);
    const own = slopes(first, now, true, (moved) => firstEquations(moved, air));
    rows.forEach((row, r) => {
      row.fill(0);
      addStation(row, corners[0], own[r], false);
      finishRow(row, now[r]);
    });
    solveStation(corners[0], own, true);
    for (let k = 1; k < corners.length; k++) {
      const kind = k < flow.laminar[side] ? 'laminar' : k === flow.laminar[side] ? 'transition' : 'turbulent';
      interval(kind, corners[k - 1], corners[k], trips && kind === 'transition' ? tripPart(panels, corners, trips[side]).part : undefined);
    }
  }
  {
    const ends = turbulentEnds(flow, n);
    const [first, upper, lower] = [n, 0, n - 1].map((i) => stationAt(flow, at, i));
    const now = wakeEquations(first, upper, lower, ends, air);
    const own = slopes(first, now, false, (moved) => wakeEquations(moved, upper, lower, ends, air));
    const above = slopes(upper, now, !ends[0], (moved) => wakeEquations(first, moved, lower, ends, air));
    const below = slopes(lower, now, !ends[1], (moved) => wakeEquations(first, upper, moved, ends, air));
    rows.forEach((row, r) => {
      row.fill(0);
      addStation(row, 0, above[r], true);
      addStation(row, n - 1, below[r], true);
      addStation(row, n, own[r], false);
      finishRow(row, now[r]);
    });
    solveStation(n, own, false);
    for (let i = n + 1; i < size; i++) interval('wake', i - 1, i);
  }

  let change: Float64Array;
  try {
    change = solveLinear(factorize(system, size), right);
  } catch {
    return Number.NaN;
  }

  // Everything moves by the same part of the step, small enough to keep all values sensible.
  const [dTheta, dDelta, dThird, dSpeed] = Array.from({ length: 4 }, () => new Float64Array(size));
  let part = 1;
  let largest = 0;
  const limit = (relative: number, least: number, most: number) => {
    largest = Math.max(largest, Math.abs(relative));
    if (part * relative > most) part = most / relative;
    if (part * relative < least) part = least / relative;
  };
  for (let i = 0; i < size; i++) {
    let sum = missing[i];
    for (let j = 0; j < size; j++) sum += response[i * size + j] * change[j];
    dSpeed[i] = sum;
    dDelta[i] = (change[i] - (delta[i] + gap[i]) * sum) / speed[i];
    let [a, b] = [thetaRows[i * width + size], thirdRows[i * width + size]];
    for (let j = 0; j < size; j++) {
      a += thetaRows[i * width + j] * change[j];
      b += thirdRows[i * width + j] * change[j];
    }
    dTheta[i] = a;
    dThird[i] = b;
    limit(a / theta[i], -0.5, 1.5);
    limit(dDelta[i] / delta[i], -0.5, 1.5);
    limit(sum / 0.25, -1, 1);
    if (!isLaminarPoint(flow, n, i)) limit(b / third[i], -0.5, 1.5);
  }
  if (!Number.isFinite(largest)) return Number.NaN;
  for (let i = 0; i < size; i++) {
    theta[i] += part * dTheta[i];
    delta[i] = Math.max(delta[i] + part * dDelta[i], theta[i] * (i < n ? 1.02 : 1.00005));
    third[i] += part * dThird[i];
    speed[i] += part * dSpeed[i];
  }
  moveStagnation(flow, n);
  moveTransition(flow, panels, n, trips);
  return largest;
}

function isLaminarPoint(flow: FoilFlow, n: number, i: number): boolean {
  if (i >= n) return false;
  return i <= flow.stagnation ? flow.stagnation - i < flow.laminar[0] : i - flow.stagnation - 1 < flow.laminar[1];
}

/** Finds the new place where the flow turns around, the closest one to the last. */
function moveStagnation(flow: FoilFlow, n: number): void {
  const { speed, stagnation: old } = flow;
  for (let distance = 0; distance < n; distance++) {
    const found = [old - distance, old + distance].find((i) => i >= 1 && i < n - 2 && speed[i] < 0 && speed[i + 1] >= 0);
    if (found === undefined) continue;
    flow.stagnation = found;
    flow.laminar = [Math.max(1, flow.laminar[0] + found - old), Math.max(1, flow.laminar[1] + old - found)];
    // Points that changed sides are close to the stagnation point, so they are laminar.
    for (let i = Math.min(found, old) + 1; i <= Math.max(found, old); i++) flow.third[i] = 0;
    break;
  }
  keepDirections(flow, n);
}

/** Odd values on the way to the solution must not turn the flow around. */
function keepDirections({ speed, stagnation }: FoilFlow, n: number): void {
  for (let i = 0; i < speed.length; i++) {
    if (i < n && i <= stagnation) speed[i] = Math.min(speed[i], -SLOWEST);
    else speed[i] = Math.max(speed[i], SLOWEST);
  }
}

/** Follows the waves from the stagnation point again and finds where they turn into turbulence. */
function moveTransition(flow: FoilFlow, panels: Panels, n: number, trips?: Trips): void {
  const at = distancesOf(panels, flow.wake, flow.speed, flow.stagnation);
  for (const side of [0, 1] as const) {
    const corners = sideOf(flow, n, side);
    const old = flow.laminar[side];
    flow.third[corners[0]] = 0;
    const held = trips && tripPart(panels, corners, trips[side]).k;
    let k = 1;
    for (; k < (held ?? corners.length); k++) {
      const one = stationAt(flow, at, corners[k - 1]);
      const waves = wavesAfter(one, stationAt(flow, at, corners[k]), flow.air);
      if (!trips && waves >= flow.air.critical) break;
      flow.third[corners[k]] = waves;
    }
    flow.laminar[side] = k;
    // Points that were laminar until now need a shear stress to start with.
    if (k < old) {
      const start = startingStress(stationAt(flow, at, corners[k]), flow.air);
      const end = old < corners.length ? flow.third[corners[old]] : start;
      for (let i = k; i < Math.min(old, corners.length); i++) flow.third[corners[i]] = start + ((end - start) * (i - k)) / (old - k);
    }
  }
}

export function resultOf({ panels }: Foil, flow: FoilFlow): FoilResult {
  const { theta, delta, third, speed, air, alpha } = flow;
  const n = panels.x.length;
  const end = theta.length - 1;
  const at = distancesOf(panels, flow.wake, speed, flow.stagnation);
  const cd = 2 * theta[end] * speed[end] ** ((5 + delta[end] / theta[end]) / 2);

  let friction = 0;
  const transition = [0, 1].map((side) => {
    const corners = sideOf(flow, n, side as 0 | 1);
    let last = { stress: 0, x: 0, z: 0 };
    corners.forEach((i, k) => {
      const kind = k < flow.laminar[side] ? 'laminar' : 'turbulent';
      const stress = layerAt(kind, theta[i], delta[i], third[i], Math.abs(speed[i]), air.reynolds).friction * speed[i] ** 2;
      if (k > 0) {
        const along = (panels.x[i] - last.x) * Math.cos(alpha) + (panels.z[i] - last.z) * Math.sin(alpha);
        friction += ((stress + last.stress) / 2) * along;
      }
      last = { stress, x: panels.x[i], z: panels.z[i] };
    });
    const k = flow.laminar[side];
    if (k >= corners.length) return 1;
    const [one, two] = [corners[k - 1], corners[k]];
    const place = transitionBetween(stationAt(flow, at, one), stationAt(flow, at, two), air).at;
    return panels.x[one] + ((panels.x[two] - panels.x[one]) * (place - at[one])) / (at[two] - at[one]);
  }) as [number, number];
  return { ...pressureForces(panels, speed.subarray(0, n), alpha), cd, friction, transition };
}
