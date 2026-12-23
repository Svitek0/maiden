import { randomNumbers } from './random.ts';
import { lerp, type Vec3 } from './vec3.ts';

// Wind over a flat field: the mean wind grows with height and carries gusts along.
// Both follow the low altitude model of MIL-F-8785C with the Dryden spectra.

/** Moving air over the airfield. Earth axes: x north, y east, z down, the ground is at z = 0. */
export interface WindField {
  /** Velocity of the air at a place and time [m/s]. */
  at(position: Vec3, time: number): Vec3;
}

export interface Weather {
  /** Mean wind 6 m (20 ft) above the ground [m/s]. */
  speed: number;
  /** Where it blows from, clockwise from north [rad]. */
  from: number;
  /** 0 smooth, 1 usual turbulence for this wind (MIL-F-8785C), 2 twice as much. */
  gusts: number;
  /** The same seed gives exactly the same gusts. */
  seed: number;
}

/** MIL-F-8785C works in feet. */
const FOOT = 0.3048;
/** Where the wind speed is measured [m]. */
const MAST = 20 * FOOT;
/** Height where the wind stops, for short grass [m]. */
const ROUGHNESS = 0.15 * FOOT;

/** Null when there is no wind at all. Gusts come from the wind, so there are none without it. */
export function createWind({ speed, from, gusts, seed }: Weather): WindField | null {
  if (!(speed > 0)) return null;
  // It blows from there, so the air moves the other way.
  const north = -speed * Math.cos(from);
  const east = -speed * Math.sin(from);
  const gustsAt = gusts > 0 ? createGusts(speed, gusts, seed) : null;
  return {
    at([x, y, z], time) {
      const height = Math.max(0, -z);
      const shear = windShear(height);
      if (!gustsAt) return [shear * north, shear * east, 0];
      // Taylor's hypothesis: the gusts do not change, the wind only carries them over the field.
      return gustsAt(x - north * time, y - east * time, height, shear * north, shear * east);
    },
  };
}

/**
 * Weather that turns into another one in a few seconds. A sudden change would hit the airplane
 * like a wall. `start` is the time of the flight when it begins to change.
 */
export function changeWind(from: WindField | null, to: WindField | null, start: number, seconds = 2): WindField {
  const calm: Vec3 = [0, 0, 0];
  return {
    at(position, time) {
      const share = Math.min(1, Math.max(0, (time - start) / seconds));
      const after = share > 0 && to ? to.at(position, time) : calm;
      const before = share < 1 && from ? from.at(position, time) : calm;
      return lerp(before, after, share);
    },
  };
}

/**
 * Mean wind against the wind at the mast, u = ln(h / z0) / ln(20 ft / z0).
 * The standard uses it from 3 ft up. The same curve reaches zero at z0, so it is good lower too.
 */
const windShear = (height: number): number =>
  height > ROUGHNESS ? Math.log(height / ROUGHNESS) / Math.log(MAST / ROUGHNESS) : 0;

// Gusts are a sum of plane waves that stand in the moving air. Three things decide about them.
//
// 1. Spectra. In the standard the size and length of gusts change with height. Here they are the
//    ones for 15 m, where models fly, because a field that changes with height would need waves
//    that do too. Horizontal gusts are 6 times longer than vertical ones there (94 and 15 m).
//
// 2. Air does not pile up (zero divergence). In a plane wave that means the air moves only across
//    the wave vector. There are two such directions and each one gets its own set of waves:
//      swirls    turn around a vertical axis, the air moves only horizontally
//      updrafts  rise and sink, and below and above them the air flows together and apart
//    The spectra of Dryden are what an airplane meets in isotropic turbulence with the correlation
//    exp(-r / L). From E(k) = k^3 / 2 * d/dk (1/k * d Phi_u / dk) its 3D energy spectrum is
//    E(k) = 8 s^2 L / pi * a^4 / (1 + a^2)^3, a = k L, known as the Liepmann spectrum. Integrated
//    over the vertical wave number it gives the variance for each horizontal wave number k, in a
//    band of the width d(ln k):
//      horizontal, swirls          s^2 a^2 (1 + 4 a^2) / (1 + a^2)^(5/2) / 2
//      horizontal, along the wave  s^2 a^2 / (1 + a^2)^(3/2) / 2
//      vertical                    3 s^2 a^4 / (1 + a^2)^(5/2) / 2
//    The first two use s and L of horizontal gusts, the last one those of vertical gusts. An
//    updraft with the vertical wave number m has m / k times more horizontal than vertical motion,
//    so the right m gives both at once. Nothing had to be given up: a level flight in any
//    direction meets all three spectra and the divergence is still zero. The price is that wide
//    updrafts are only a few meters tall. The standard does not say how gusts change with height.
//
// 3. The ground. Air cannot blow through it, so every updraft gets a flow that cancels it there
//    and fades with height as exp(-k h) (Hunt and Graham, Free-stream turbulence near plane
//    boundaries, J. Fluid Mech. 84, 1978). Wide updrafts end high above the ground and small ones
//    go nearly down to it, the divergence stays zero and horizontal gusts get a bit stronger at
//    the ground. Multiplying vertical gusts by h / L would break the divergence.

/** Height that decides about the size and length of gusts [m]. */
const GUST_HEIGHT = 15;
/** Waves in each of the two sets. */
const WAVES = 24;
/**
 * Shortest wave [m]. Shorter ones cover only a part of a wing and cancel out, but the flight model
 * asks for the wind in a few points and would take them for a gust over the whole airplane.
 */
const SHORTEST = 1;
/**
 * Longest wave against the length of horizontal gusts. All longer ones have 0.3 % of the energy.
 * Nearly half of it is in waves over 300 m, so in a short flight the mean wind differs from the
 * set one. That belongs to the Dryden spectrum.
 */
const LONGEST = 2 * Math.PI * 10;

/** Size [m/s] and length [m] of gusts at a height, MIL-F-8785C below 1000 ft. */
function dryden(speed: number, height: number) {
  const feet = height / FOOT;
  const shape = 0.177 + 0.000823 * feet;
  const vertical = { sigma: 0.1 * speed, length: height };
  const horizontal = { sigma: vertical.sigma / shape ** 0.4, length: height / shape ** 1.2 };
  return { horizontal, vertical };
}

/** Mean wind at the mast that brings usual gusts of this size along each horizontal direction [m/s]. */
export const windForGusts = (sigma: number): number => sigma / dryden(1, GUST_HEIGHT).horizontal.sigma;

type GustsAt = (x: number, y: number, height: number, meanNorth: number, meanEast: number) => Vec3;

function createGusts(speed: number, strength: number, seed: number): GustsAt {
  const { horizontal, vertical } = dryden(speed, GUST_HEIGHT);
  const random = randomNumbers(seed);
  const longest = Math.log((2 * Math.PI) / (LONGEST * horizontal.length));
  const band = (Math.log((2 * Math.PI) / SHORTEST) - longest) / WAVES;

  // Every wave has a random place in its own band of wave numbers and stands for the whole band.
  // Directions go around by the golden ratio, so every seed has gusts from all sides.
  const waves = () => {
    const [k, kx, ky, north, east, phase, rise, size] = Array.from({ length: 8 }, () => new Float64Array(WAVES));
    const start = random();
    for (let i = 0; i < WAVES; i++) {
      const direction = Math.PI * ((start + i * GOLDEN) % 1);
      k[i] = Math.exp(longest + (i + random()) * band);
      north[i] = Math.cos(direction);
      east[i] = Math.sin(direction);
      kx[i] = k[i] * north[i];
      ky[i] = k[i] * east[i];
      phase[i] = 2 * Math.PI * random();
    }
    // `rise` is the vertical wave number, upwards. It and the size differ between the sets.
    return { k, kx, ky, north, east, phase, rise, size };
  };
  const swirls = waves();
  const updrafts = waves();
  const sign = () => (random() < 0.5 ? -1 : 1);

  for (let i = 0; i < WAVES; i++) {
    const a = swirls.k[i] * horizontal.length;
    const variance = (horizontal.sigma ** 2 * a ** 2 * (1 + 4 * a ** 2)) / (1 + a ** 2) ** 2.5 / 2;
    swirls.size[i] = strength * Math.sqrt(2 * variance * band);
    // As tall as they are wide, but not taller than the length of gusts.
    swirls.rise[i] = sign() * Math.hypot(swirls.k[i], 1 / horizontal.length);
  }
  for (let i = 0; i < WAVES; i++) {
    const [a, b] = [updrafts.k[i] * horizontal.length, updrafts.k[i] * vertical.length];
    const along = (horizontal.sigma ** 2 * a ** 2) / (1 + a ** 2) ** 1.5 / 2;
    const up = (3 * vertical.sigma ** 2 * b ** 4) / (1 + b ** 2) ** 2.5 / 2;
    updrafts.size[i] = strength * Math.sqrt(2 * up * band);
    // Only the mean of (m / k)^2 is given. Different heights keep the field from having layers.
    updrafts.rise[i] = sign() * updrafts.k[i] * Math.sqrt((2 * random() * along) / up);
  }

  return (x, y, height, meanNorth, meanEast) => {
    let u = meanNorth;
    let v = meanEast;
    let w = 0;
    for (let i = 0; i < WAVES; i++) {
      const { kx, ky, rise, phase, size, north, east } = swirls;
      const swirl = size[i] * Math.cos(kx[i] * x + ky[i] * y + rise[i] * height + phase[i]);
      u -= swirl * east[i];
      v += swirl * north[i];
    }
    for (let i = 0; i < WAVES; i++) {
      const { kx, ky, k, rise, phase, size, north, east } = updrafts;
      const flat = kx[i] * x + ky[i] * y + phase[i];
      let up = Math.cos(flat + rise[i] * height);
      let along = (-rise[i] / k[i]) * up;
      const depth = k[i] * height;
      // Higher than this the ground changes less than 0.01 %.
      if (depth < 10) {
        const blocked = Math.exp(-depth);
        up -= blocked * Math.cos(flat);
        along -= blocked * Math.sin(flat);
      }
      u += size[i] * along * north[i];
      v += size[i] * along * east[i];
      w -= size[i] * up;
    }
    return [u, v, w];
  };
}

const GOLDEN = (Math.sqrt(5) - 1) / 2;
