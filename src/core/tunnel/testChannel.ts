import { Tunnel } from './tunnel.ts';
import { circle, wallsOf } from './walls.ts';

// A cylinder in a channel, the DFG benchmark 2D (Schäfer and Turek, 1996). Everything about the channel is
// prescribed, so there is nothing to choose: 4.1 diameters high, the cylinder 2 diameters from the inlet
// and slightly below the middle.
// https://wwwold.mathematik.tu-dortmund.de/~featflow/en/benchmarks/cfdbenchmarking/flow/dfg_benchmark2_re100.html

export function channel(diameter: number, reynolds: number, mean: number, length: number) {
  const height = Math.round(4.1 * diameter);
  const width = Math.round(length * diameter);
  const inflow = Float32Array.from({ length: height }, (_, y) => (6 * mean * (y + 0.5) * (height - y - 0.5)) / height ** 2);
  const middle = 2 * diameter - 0.5; // the wall lies half a cell below the first row
  const setup = { width, height, viscosity: (mean * diameter) / reynolds, inflow, sides: 'sticky', openEnd: 'outlet', calming: 0, warmup: 0 } as const;
  const tunnel = new Tunnel(setup, wallsOf(circle(middle, middle, diameter / 2), width, height));
  const unit = 0.5 * mean ** 2 * diameter;
  return { tunnel, drag: () => tunnel.force.x / unit, lift: () => tunnel.force.y / unit, steps: (times: number) => Math.round((times * diameter) / mean) };
}
