import { balanced, CX, CY, MIRRORED, OPPOSITE, ratesFor, SOUND_SPEED, WEIGHT } from './lattice.ts';
import { FIRST_WALL, LINKS, noWalls, SOLID, type Walls } from './walls.ts';

export interface TunnelSetup {
  width: number;
  height: number;
  viscosity: number;
  /** Speed of the incoming air in each row, in cells per step. */
  inflow: Float32Array;
  /** Walls above and below: air sticks to them like in a channel, or slides along. */
  sides: 'sticky' | 'sliding';
  /**
   * Where sound leaves. The other end holds the pressure or the exact inflow: with both open the wind
   * would settle for ages, with none of them every bang echoes.
   */
  openEnd: 'inlet' | 'outlet';
  /**
   * Columns before the outlet with ever thicker air, or zero. A strong vortex would pull air back in through
   * the outlet and the solution would fall apart, here it calms down before it gets there.
   */
  calming: number;
  /** Steps in which the wind grows from nothing. A sudden start is a bang that echoes for long. */
  warmup: number;
}

/** A body turning around a point, nose down is negative. */
export interface Turning {
  x: number;
  y: number;
  /** Radians per step, counterclockwise. */
  rate: number;
}

export interface Force {
  x: number;
  y: number;
}

export interface Flow {
  /** Density above 1. The pressure is a third of it. */
  rho: number;
  u: number;
  v: number;
  /** Momentum carried across, the flow itself and the friction together. */
  pxx: number;
  pxy: number;
}

/** What friction adds to direction i. */
const friction = (i: number, { u, v, pxx, pxy }: Flow): number =>
  ((CX[i] * CX[i] - CY[i] * CY[i]) * (pxx - (u * u - v * v)) + CX[i] * CY[i] * (pxy - u * v)) / 4;

/** Part of the full wind after some steps, without a jump or a kink. */
export function windAfter(steps: number, warmup: number): number {
  const part = Math.min(steps / warmup, 1);
  return warmup === 0 ? 1 : part * part * (3 - 2 * part);
}

/** How many times thicker the air is at the very end. */
export const THICKEST = 60;

/** The viscosity of each column. */
export const viscosityAt = ({ width, viscosity, calming }: TunnelSetup, x: number): number =>
  viscosity * (1 + (THICKEST - 1) * Math.max(0, (x - (width - 1 - calming)) / Math.max(calming, 1)) ** 2);

/**
 * How fast both ends return to what they should hold, as a part of the way per step.
 *
 * An open end only leans on it (Poinsot and Lele, Journal of Computational Physics 101, 1992). With an open
 * inlet the air in the tunnel is a weight on a spring: `u'' = -(c/W) u' + pull (c/W) (wind - u)`, where c is
 * the speed of sound and W the length. A quarter of c/W is the strongest pull after which it does not swing.
 */
export function pullsOf({ openEnd, width }: TunnelSetup): { inlet: number; outlet: number } {
  const light = SOUND_SPEED / (4 * width);
  return openEnd === 'inlet' ? { inlet: light, outlet: 0.02 } : { inlet: 1, outlet: light };
}

/**
 * A wind tunnel in the plane, the plain version. The graphics card runs the same equations in
 * `src/view/tunnel.wgsl`, this one is for the tests and to check that one.
 *
 * Every step has two parts: air flies to the neighbouring cells, and there it collides.
 */
export class Tunnel {
  readonly setup: TunnelSetup;
  walls: Walls;
  turning: Turning = { x: 0, y: 0, rate: 0 };
  /** After the collision, nine blocks one after another. */
  air: Float64Array;
  /** What the body felt in the last step. */
  force: Force = { x: 0, y: 0 };
  private steps = 0;
  private next: Float64Array;
  /** How fast shear settles in each column. */
  private readonly shears: Float64Array;

  constructor(setup: TunnelSetup, walls: Walls = noWalls(setup.width, setup.height)) {
    this.setup = setup;
    this.walls = walls;
    this.shears = Float64Array.from({ length: setup.width }, (_, x) => ratesFor(viscosityAt(setup, x)).shear);
    const count = setup.width * setup.height;
    this.air = new Float64Array(9 * count);
    this.next = new Float64Array(9 * count);
    for (let cell = 0; cell < count; cell++) {
      if (walls.cells[cell] === SOLID) continue;
      const u = setup.inflow[Math.floor(cell / setup.width)] * windAfter(0, setup.warmup);
      for (let i = 0; i < 9; i++) this.air[i * count + cell] = balanced(i, 0, u, 0);
    }
  }

  at(x: number, y: number): Flow {
    return this.flowIn(y * this.setup.width + x);
  }

  private flowIn(cell: number): Flow {
    const count = this.setup.width * this.setup.height;
    const flow = { rho: 0, u: 0, v: 0, pxx: 0, pxy: 0 };
    for (let i = 0; i < 9; i++) {
      const f = this.air[i * count + cell];
      flow.rho += f;
      flow.u += CX[i] * f;
      flow.v += CY[i] * f;
      flow.pxx += (CX[i] * CX[i] - CY[i] * CY[i]) * f;
      flow.pxy += CX[i] * CY[i] * f;
    }
    return flow;
  }

  /** What arrives in direction i next to a wall: straight from the neighbour, or bounced back. */
  private arriving(i: number, x: number, y: number): number {
    const { air, turning, walls } = this;
    const { width, height, sides } = this.setup;
    const count = width * height;
    const cell = y * width + x;
    const kind = walls.cells[cell];
    const out = OPPOSITE[i];
    if (kind >= FIRST_WALL) {
      const way = walls.links[(kind - FIRST_WALL) * LINKS + out - 1];
      if (way > 0) {
        // Bouzidi, Firdaouss and Lallemand, Physics of Fluids 13 (2001): the wall is where it is, not half way.
        const going = air[out * count + cell];
        const u = -turning.rate * (y + way * CY[out] - turning.y);
        const v = turning.rate * (x + way * CX[out] - turning.x);
        const push = 6 * WEIGHT[out] * (CX[out] * u + CY[out] * v);
        const bounced =
          way < 0.5
            ? 2 * way * going + (1 - 2 * way) * air[out * count + cell + CX[i] + CY[i] * width] - push
            : (going - push) / (2 * way) + (1 - 1 / (2 * way)) * air[i * count + cell];
        // What flew in and what flies out, both pushed the wall (Ladd, Journal of Fluid Mechanics 271, 1994).
        this.force.x += CX[out] * (going + bounced);
        this.force.y += CY[out] * (going + bounced);
        return bounced;
      }
    }
    const fromY = y - CY[i];
    if (fromY < 0 || fromY >= height) {
      return sides === 'sticky' ? air[out * count + cell] : air[MIRRORED[i] * count + y * width + x - CX[i]];
    }
    return air[i * count + fromY * width + x - CX[i]];
  }

  step(times = 1): void {
    for (let n = 0; n < times; n++) this.stepOnce();
  }

  private stepOnce(): void {
    const { width: w, height, inflow } = this.setup;
    const pulls = pullsOf(this.setup);
    const { air: f, next, shears } = this;
    const { bulk, odd } = ratesFor(this.setup.viscosity);
    const { cells } = this.walls;
    const count = w * height;
    const wind = windAfter(++this.steps, this.setup.warmup);
    this.force = { x: 0, y: 0 };
    for (let y = 0; y < height; y++) {
      const isEdge = y === 0 || y === height - 1;
      for (let x = 1; x < w - 1; x++) {
        const c = y * w + x;
        const kind = cells[c];
        if (kind === SOLID) {
          for (let i = 0; i < 9; i++) next[i * count + c] = 0;
          continue;
        }
        const isPlain = kind === 0 && !isEdge;
        const f0 = f[c];
        const f1 = isPlain ? f[count + c - 1] : this.arriving(1, x, y);
        const f2 = isPlain ? f[2 * count + c - w] : this.arriving(2, x, y);
        const f3 = isPlain ? f[3 * count + c + 1] : this.arriving(3, x, y);
        const f4 = isPlain ? f[4 * count + c + w] : this.arriving(4, x, y);
        const f5 = isPlain ? f[5 * count + c - 1 - w] : this.arriving(5, x, y);
        const f6 = isPlain ? f[6 * count + c + 1 - w] : this.arriving(6, x, y);
        const f7 = isPlain ? f[7 * count + c + 1 + w] : this.arriving(7, x, y);
        const f8 = isPlain ? f[8 * count + c - 1 + w] : this.arriving(8, x, y);

        // The collision acts on sums that mean something: density, momentum, stress.
        // Lallemand and Luo, Physical Review E 61 (2000).
        const straight = f1 + f2 + f3 + f4;
        const slanted = f5 + f6 + f7 + f8;
        const rho = f0 + straight + slanted;
        const u = f1 - f3 + f5 - f6 - f7 + f8;
        const v = f2 - f4 + f5 + f6 - f7 - f8;
        const squares = u * u + v * v;
        let e = -4 * f0 - straight + 2 * slanted;
        let eps = 4 * f0 - 2 * straight + slanted;
        let qx = -2 * (f1 - f3) + f5 - f6 - f7 + f8;
        let qy = -2 * (f2 - f4) + f5 + f6 - f7 - f8;
        let pxx = f1 - f2 + f3 - f4;
        let pxy = f5 - f6 + f7 - f8;
        e -= bulk * (e + 2 * rho - 3 * squares);
        eps -= bulk * (eps - rho + 3 * squares);
        qx -= odd * (qx + u);
        qy -= odd * (qy + v);
        pxx -= shears[x] * (pxx - (u * u - v * v));
        pxy -= shears[x] * (pxy - u * v);

        const a = rho / 9 - e / 36 - eps / 18;
        const b = rho / 9 + e / 18 + eps / 36;
        const ax = (u - qx) / 6;
        const ay = (v - qy) / 6;
        const bx = u / 6 + qx / 12;
        const by = v / 6 + qy / 12;
        next[c] = (rho - e + eps) / 9;
        next[count + c] = a + ax + pxx / 4;
        next[2 * count + c] = a + ay - pxx / 4;
        next[3 * count + c] = a - ax + pxx / 4;
        next[4 * count + c] = a - ay - pxx / 4;
        next[5 * count + c] = b + bx + by + pxy / 4;
        next[6 * count + c] = b - bx + by - pxy / 4;
        next[7 * count + c] = b - bx - by + pxy / 4;
        next[8 * count + c] = b + bx - by - pxy / 4;
      }
      // The first column knows the velocity, the last one the pressure. The rest comes from the neighbour,
      // but only what means something: density, velocity and friction. Copying everything (Guo, Zheng and Shi,
      // Chinese Physics 11, 2002) feeds noise back until it blows up in thin air. Latt et al., Physical Review E 77 (2008).
      const first = y * w;
      const near = this.flowIn(first + 1);
      const wanted = wind * inflow[y];
      // A wave of sound against the wind changes speed and density together, so its density tells its speed.
      // The first column still has the density its neighbour had a step ago.
      const old = this.flowIn(first);
      const u = pulls.inlet === 1 ? wanted : old.u - SOUND_SPEED * (near.rho - old.rho) + pulls.inlet * (wanted - old.u);
      const last = first + w - 1;
      const before = this.flowIn(last - 1);
      const own = this.flowIn(last).rho;
      const rho = own + SOUND_SPEED * (before.rho - own) - pulls.outlet * own;
      for (let i = 0; i < 9; i++) {
        next[i * count + first] = balanced(i, near.rho, u, 0) + friction(i, near);
        next[i * count + last] = balanced(i, rho, before.u, before.v) + friction(i, before);
      }
    }
    this.air = next;
    this.next = f;
  }
}
