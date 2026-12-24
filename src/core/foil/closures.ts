// What a boundary layer does, given only its shape H and its Reynolds number. The formulas were
// fitted to exact laminar solutions and to measured turbulent layers: Drela and Giles 1987, Drela
// 1989, the present form is in the appendix of Fidkowski's paper about mfoil (equations 47 to 79).
// Without the terms for compressible flow, models are far too slow for them.

export type Kind = 'laminar' | 'turbulent' | 'wake';

/** Constants of the turbulent layer in balance (the G-beta locus). */
export const [GA, GB, GC] = [6.7, 0.75, 18];
/** The wake mixes over a shorter distance than a layer on a wall. */
export const WAKE_LENGTH = 0.9;

export interface Layer {
  /** Displacement thickness over momentum thickness. */
  h: number;
  reynolds: number;
  /** Energy thickness over momentum thickness. */
  energy: number;
  friction: number;
  /** 2 cD / H*, the part of the energy that friction and mixing take. */
  dissipation: number;
  /** Speed of the air right above the wall, as a part of the outer speed. */
  slip: number;
  /** Root of the shear stress that a layer in balance would have. */
  balance: number;
  /** The whole thickness. */
  thickness: number;
}

export const SMALLEST_H = { laminar: 1.05, turbulent: 1.05, wake: 1.00005 } as const;

/** `stress` is the root of the shear stress coefficient, it matters only in a turbulent layer. */
export function layerAt(kind: Kind, theta: number, delta: number, stress: number, speed: number, reynoldsNumber: number): Layer {
  const h = Math.max(delta / theta, SMALLEST_H[kind]);
  const reynolds = Math.max(reynoldsNumber * speed * theta, 1e-3);
  const thickness = Math.min(3.15 * theta + (1.72 * theta) / (h - 1) + delta, 12 * theta);
  if (kind === 'laminar') {
    return {
      h,
      reynolds,
      energy: laminarEnergy(h),
      friction: laminarFriction(h) / reynolds,
      dissipation: laminarDissipation(h) / reynolds,
      slip: 0,
      balance: 0,
      thickness,
    };
  }
  const isWake = kind === 'wake';
  const energy = turbulentEnergy(h, reynolds);
  const slip = Math.min((energy / 2) * (1 - (h - 1) / (h * GB)), isWake ? 0.99995 : 0.98);
  const friction = isWake ? 0 : Math.max(turbulentFriction(h, reynolds), laminarFriction(h) / reynolds);
  const outer = (stress * stress * (0.995 - slip) * 2) / energy + (0.3 * (0.995 - slip) ** 2) / (energy * reynolds);
  let dissipation: number;
  if (isWake) {
    const laminar = (2.2 * (1 - 1 / h) ** 2) / h / (energy * reynolds);
    dissipation = 2 * Math.max(outer, laminar); // the wake has two halves
  } else {
    const low = (1 + Math.tanh(((h - 1) * Math.log(Math.max(reynolds, 1.01))) / 2.1)) / 2;
    const wall = (turbulentFriction(h, reynolds) * slip * low) / energy;
    dissipation = Math.max(wall + outer, laminarDissipation(h) / reynolds);
  }
  const reduced = Math.max(h - 1 - (isWake ? 0 : GC / reynolds), 0.01);
  const balance = Math.sqrt((energy * (h - 1) * reduced ** 2) / (2 * GA ** 2 * GB * (1 - slip) * h ** 3));
  return { h, reynolds, energy, friction, dissipation, slip, balance, thickness };
}

function laminarEnergy(h: number): number {
  const d = h - 4.35;
  return h < 4.35
    ? (0.0111 * d ** 2 - 0.0278 * d ** 3) / (h + 1) + 1.528 - 0.0002 * (d * h) ** 2
    : (0.015 * d ** 2) / h + 1.528;
}

function turbulentEnergy(h: number, reynolds: number): number {
  const re = Math.max(reynolds, 200);
  const limit = Math.min(3 + 400 / reynolds, 4);
  if (h < limit) {
    const share = (limit - h) / (limit - 1);
    return 1.5 + 4 / re + (1.5 * (0.5 - 4 / re) * share ** 2) / (h + 0.5);
  }
  const log = Math.log(re);
  const a = h - limit + 4 / log;
  return 1.5 + 4 / re + (h - limit) ** 2 * ((0.007 * log) / a ** 2 + 0.015 / h);
}

/** Times the Reynolds number. Negative once the layer has separated. */
const laminarFriction = (h: number): number =>
  h < 5.5 ? (0.0727 * (5.5 - h) ** 3) / (h + 1) - 0.07 : 0.015 * (1 - 1 / (h - 4.5)) ** 2 - 0.07;

function turbulentFriction(h: number, reynolds: number): number {
  let a = -1.33 * h;
  if (a < -17) a = -20 + 3 * Math.exp((a + 17) / 3);
  const b = Math.max(Math.log10(reynolds), 1.303);
  return 0.3 * Math.exp(a) * b ** (-1.74 - 0.31 * h) + 0.00011 * (Math.tanh(4 - h / 0.875) - 1);
}

/** Times the Reynolds number. */
const laminarDissipation = (h: number): number =>
  h < 4 ? 0.00205 * (4 - h) ** 5.5 + 0.207 : 0.207 - (0.0016 * (h - 4) ** 2) / (1 + 0.02 * (h - 4) ** 2);

/**
 * How fast the waves in a laminar layer grow, times theta (the envelope method, Drela and Giles 1987).
 * `wave` is their size as a natural logarithm. At `critical` they turn into turbulence.
 */
export function waveGrowth(h: number, reynolds: number, wave: number, critical: number): number {
  const inverse = 1 / (Math.max(h, 1.05) - 1);
  const start = 2.492 * inverse ** 0.43 + 0.7 * (1 + Math.tanh(14 * inverse - 9.24));
  const position = (Math.log10(reynolds) - (start - 0.08)) / 0.16;
  // Without the last term the place of the transition would not react to a layer with no growth.
  const least = 0.001 * (1 + Math.tanh(5 * (wave - critical)));
  if (position <= 0) return least;
  const ramp = position >= 1 ? 1 : 3 * position ** 2 - 2 * position ** 3;
  const shape = -0.05 + 2.7 * inverse - 5.5 * inverse ** 2 + 3 * inverse ** 3 + 0.1 * Math.exp(-20 * inverse);
  const slope = 0.028 / inverse - 0.0345 * Math.exp(-((3.87 * inverse - 2.52) ** 2));
  return ramp * shape * slope + least;
}

/** Root of the shear stress right after the transition. */
export const stressAfterTransition = (h: number, balance: number): number =>
  1.8 * Math.exp(-3.3 / (Math.max(h, 1.05) - 1)) * balance;
