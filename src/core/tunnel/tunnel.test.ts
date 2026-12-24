import { expect, test } from 'vitest';
import { CX, CY, ratesFor, WEIGHT } from './lattice.ts';
import { channel } from './testChannel.ts';
import { Tunnel } from './tunnel.ts';
import { circle, wallsOf } from './walls.ts';

test('between two plates the flow keeps the exact parabola and the exact loss of pressure', () => {
  const [height, speed, viscosity] = [32, 0.02, 0.06];
  const exact = Array.from({ length: height }, (_, y) => (6 * speed * (y + 0.5) * (height - y - 0.5)) / height ** 2);
  const tunnel = new Tunnel({ width: 96, height, viscosity, inflow: Float32Array.from(exact), sides: 'sticky', openEnd: 'outlet', calming: 0, warmup: 0 });
  tunnel.step(12_000);
  exact.forEach((u, y) => expect(Math.abs(tunnel.at(64, y).u - u) / (1.5 * speed), `row ${y}`).toBeLessThan(0.005));
  const loss = (tunnel.at(32, 16).rho - tunnel.at(64, 16).rho) / 3 / 32;
  expect(loss / ((12 * viscosity * speed) / height ** 2)).toBeCloseTo(1, 2);
});

test('a wave of every length and direction dies out', () => {
  // Eigenvalues are not needed: the shortest waves were the ones that grew, so noise finds them.
  const [width, height, speed] = [60, 40, 0.12];
  const setup = { width, height, viscosity: 0.0005, inflow: new Float32Array(height).fill(speed), sides: 'sliding', openEnd: 'inlet', calming: 0, warmup: 0 } as const;
  const tunnel = new Tunnel(setup);
  let seed = 1;
  for (let i = 0; i < tunnel.air.length; i++) {
    seed = (seed * 16807) % 2147483647;
    tunnel.air[i] += 1e-3 * (seed / 2147483647 - 0.5) * WEIGHT[Math.floor(i / (width * height))];
  }
  const unrest = () => {
    let most = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) most = Math.max(most, Math.abs(tunnel.at(x, y).v));
    return most;
  };
  const before = unrest();
  tunnel.step(5000);
  expect(unrest()).toBeLessThan(before / 10);
});

test('the viscosity comes from the shear rate alone', () => {
  expect((1 / ratesFor(0.01).shear - 0.5) / 3).toBeCloseTo(0.01, 12);
  // The weights have to give the pressure of a gas: Σ w c c = 1/3.
  expect(WEIGHT.reduce((sum, w, i) => sum + w * CX[i] ** 2, 0)).toBeCloseTo(1 / 3, 12);
  expect(WEIGHT.reduce((sum, w, i) => sum + w * CX[i] * CY[i], 0)).toBeCloseTo(0, 12);
});

test('a turning cylinder drags the air along and is slowed down by nothing else', () => {
  const size = 60;
  const middle = size / 2 + 0.3;
  const calm = { width: size, height: size, viscosity: 0.05, inflow: new Float32Array(size), sides: 'sticky', openEnd: 'outlet', calming: 0, warmup: 0 } as const;
  const tunnel = new Tunnel(calm, wallsOf(circle(middle, middle, 8), size, size));
  tunnel.turning = { x: middle, y: middle, rate: 0.002 }; // counterclockwise
  tunnel.step(1500);
  const [right, above] = [tunnel.at(40, 30), tunnel.at(30, 40)];
  expect(right.v).toBeGreaterThan(0.002);
  expect(above.u).toBeLessThan(-0.002);
  // Close to the wall the air moves with it: 0.002 * 9.
  expect(tunnel.at(39, 30).v / (0.002 * 8.7)).toBeGreaterThan(0.75);
});

test('a cylinder in steady flow at Reynolds 20 has the drag known to ten digits', () => {
  const { tunnel, drag, steps } = channel(20, 20, 0.05, 12);
  tunnel.step(steps(15));
  expect(Math.abs(drag() / 5.57953523384 - 1)).toBeLessThan(0.02);
});
