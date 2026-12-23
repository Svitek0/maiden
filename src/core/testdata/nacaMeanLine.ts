import type { MeanLine } from '../meanLine.ts';

/** Mean line of a NACA 4-digit airfoil from its definition. NACA 2412 is (0.02, 0.4). */
export function nacaMeanLine(height: number, position: number, points = 201): MeanLine {
  const x = Array.from({ length: points }, (_, i) => (1 - Math.cos((Math.PI * i) / (points - 1))) / 2);
  const z = x.map((at) => {
    const length = at < position ? position : 1 - position;
    return height * (1 - ((at - position) / length) ** 2);
  });
  return { x, z };
}
