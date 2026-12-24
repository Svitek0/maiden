import { GA, GB, GC, type Kind, type Layer, layerAt, stressAfterTransition, WAKE_LENGTH, waveGrowth } from './closures.ts';

// Equations of the boundary layer between two neighbouring points: what must be zero.

/** One point of the layer, for a chord and an airspeed of one. */
export interface Station {
  theta: number;
  /** Displacement thickness, in the wake without the dead air. */
  delta: number;
  /** Size of the waves in a laminar layer, root of the shear stress in a turbulent one. */
  third: number;
  speed: number;
  /** Distance from the stagnation point. */
  at: number;
  /** Dead air behind a blunt trailing edge, only in the wake. */
  gap: number;
}

export interface Air {
  reynolds: number;
  /** Size of the waves that turns the layer turbulent, 9 in calm air. */
  critical: number;
}

export type Equations = [momentum: number, shape: number, third: number];
export type Interval = Kind | 'transition';

const LAG = 5.6;

/** `part` puts the transition to a given place between the points, otherwise the waves decide. */
export function equations(kind: Interval, one: Station, two: Station, air: Air, part?: number): Equations {
  if (kind !== 'transition') return between(kind, one, two, air);
  const { before, after } = part === undefined ? transitionBetween(one, two, air) : transitionAt(one, two, part, air);
  const [momentum, shape] = between('laminar', one, before, air);
  const rest = between('turbulent', after, two, air);
  return [momentum + rest[0], shape + rest[1], rest[2]];
}

function between(kind: Kind, one: Station, two: Station, air: Air): Equations {
  const a = layerAt(kind, one.theta, one.delta, one.third, one.speed, air.reynolds);
  const b = layerAt(kind, two.theta, two.delta, two.third, two.speed, air.reynolds);
  const step = two.at - one.at;
  const stepLog = Math.log(two.at / one.at);
  const speedLog = Math.log(two.speed / one.speed);
  const shape = (a.h + b.h) / 2;
  const dead = (one.gap / one.theta + two.gap / two.theta) / 2;

  // Friction is taken half from the ends and half from the middle, the drag depends on it a lot.
  const [f1, f2] = [(a.friction * one.at) / one.theta, (b.friction * two.at) / two.theta];
  const middle = (one.theta + two.theta) / 2;
  const inside = layerAt(kind, middle, shape * middle, (one.third + two.third) / 2, (one.speed + two.speed) / 2, air.reynolds);
  const friction = (f1 + f2) / 4 + (inside.friction * (one.at + two.at)) / (2 * middle) / 2;
  const momentum = Math.log(two.theta / one.theta) + (2 + shape + dead) * speedLog - (stepLog * friction) / 2;

  // Where the shape changes fast, the later point counts more. That keeps the solution from wobbling.
  const lean = leaning(a.h, b.h, kind);
  const mix = (first: number, second: number) => first + (second - first) * lean;
  const [d1, d2] = [(a.dissipation * one.at) / one.theta, (b.dissipation * two.at) / two.theta];
  const energy = Math.log(b.energy / a.energy) + (1 - shape - dead) * speedLog + stepLog * (mix(f1, f2) / 2 - mix(d1, d2));

  if (kind === 'laminar') {
    return [momentum, energy, two.third - one.third - growthBetween(one, a, two, b, air.critical) * step];
  }
  const length = kind === 'wake' ? WAKE_LENGTH : 1;
  const thickness = (a.thickness + b.thickness) / 2;
  const slip = (a.slip + b.slip) / 2;
  const h = mix(a.h, b.h);
  const reduced = Math.max(h - 1 - (kind === 'wake' ? 0 : (2 * GC) / (a.reynolds + b.reynolds)), 0.01);
  const calm = (mix(a.friction, b.friction) / 2 - (reduced / (GA * length * h)) ** 2) / ((GB * (one.delta + two.delta)) / 2);
  const lag =
    2 * thickness * Math.log(two.third / one.third) -
    (LAG / (GB * (1 + slip))) * (mix(a.balance, b.balance) - length * mix(one.third, two.third)) * step -
    2 * thickness * (calm * step - speedLog);
  return [momentum, energy, lag];
}

function leaning(h1: number, h2: number, kind: Kind): number {
  const change = Math.log(Math.abs((h2 - 1) / (h1 - 1)));
  return 1 - Math.exp((-(change ** 2) * (kind === 'wake' ? 1 : 5)) / h2 ** 2) / 2;
}

function growthBetween(one: Station, a: Layer, two: Station, b: Layer, critical: number): number {
  const first = waveGrowth(a.h, a.reynolds, one.third, critical) / one.theta;
  const second = waveGrowth(b.h, b.reynolds, two.third, critical) / two.theta;
  return (first + second) / 2;
}

/** The first point of a layer that starts at the stagnation point. */
export function firstEquations(first: Station, air: Air): Equations {
  // Right at the stagnation point u grows with the distance, and neither theta nor the shape change.
  const layer = layerAt('laminar', first.theta, first.delta, 0, first.speed, air.reynolds);
  const friction = (layer.friction * first.at) / first.theta;
  const dissipation = (layer.dissipation * first.at) / first.theta;
  return [2 + layer.h - friction / 2, 1 - layer.h + friction / 2 - dissipation, first.third];
}

/** The wake starts with both layers of the airfoil on top of each other. */
export function wakeEquations(first: Station, upper: Station, lower: Station, isTurbulent: readonly [boolean, boolean], air: Air): Equations {
  const theta = upper.theta + lower.theta;
  const stress = (station: Station, already: boolean) => (already ? station.third : startingStress(station, air));
  const mean = (upper.theta * stress(upper, isTurbulent[0]) + lower.theta * stress(lower, isTurbulent[1])) / theta;
  return [first.theta - theta, first.delta - upper.delta - lower.delta, first.third - mean];
}

/** Shear stress of a layer that turns turbulent right here. */
export function startingStress({ theta, delta, speed }: Station, { reynolds }: Air): number {
  const { h, balance } = layerAt('turbulent', theta, delta, 0.03, speed, reynolds);
  return stressAfterTransition(h, balance);
}

export interface Transition {
  at: number;
  /** The same place just before and just after. */
  before: Station;
  after: Station;
}

function placeBetween(one: Station, two: Station, part: number, waves: number): Station {
  const mix = (first: number, second: number) => first + (second - first) * part;
  return {
    theta: mix(one.theta, two.theta),
    delta: mix(one.delta, two.delta),
    third: waves,
    speed: mix(one.speed, two.speed),
    at: mix(one.at, two.at),
    gap: 0,
  };
}

function transitionAt(one: Station, two: Station, part: number, air: Air): Transition {
  const before = placeBetween(one, two, part, one.third);
  return { at: before.at, before, after: { ...before, third: startingStress(before, air) } };
}

/** Size of the waves at a given place between two points. */
export const wavesBetween = (one: Station, two: Station, part: number, air: Air): number =>
  wavesAfter(one, placeBetween(one, two, part, one.third), air);

/** Where between two points the waves reach the critical size. */
export function transitionBetween(one: Station, two: Station, air: Air): Transition {
  const a = layerAt('laminar', one.theta, one.delta, 0, one.speed, air.reynolds);
  const missing = (part: number) => {
    const there = placeBetween(one, two, part, air.critical);
    const b = layerAt('laminar', there.theta, there.delta, 0, there.speed, air.reynolds);
    return air.critical - one.third - growthBetween(one, a, there, b, air.critical) * (there.at - one.at);
  };
  // `missing` falls from positive to negative. Halving always works, the secant makes it precise.
  let [low, high] = [0, 1];
  let [atLow, atHigh] = [missing(0), missing(1)];
  let part = atHigh >= 0 ? 1 : 0;
  if (atHigh < 0 && atLow > 0) {
    for (let i = 0; i < 80 && high - low > 1e-14; i++) {
      const straight = low + ((high - low) * atLow) / (atLow - atHigh);
      part = i % 3 === 2 || !(straight > low && straight < high) ? (low + high) / 2 : straight;
      const value = missing(part);
      if (value === 0) break;
      if (value > 0) [low, atLow] = [part, value];
      else [high, atHigh] = [part, value];
    }
  }
  return transitionAt(one, { ...two, third: air.critical }, part, air);
}

/** Size of the waves at the second point, with everything else given. */
export function wavesAfter(one: Station, two: Station, air: Air): number {
  const a = layerAt('laminar', one.theta, one.delta, 0, one.speed, air.reynolds);
  const b = layerAt('laminar', two.theta, two.delta, 0, two.speed, air.reynolds);
  let waves = one.third;
  for (let i = 0; i < 30; i++) {
    const next = one.third + growthBetween(one, a, { ...two, third: waves }, b, air.critical) * (two.at - one.at);
    if (Math.abs(next - waves) < 1e-10) return next;
    waves = next;
  }
  return waves;
}
