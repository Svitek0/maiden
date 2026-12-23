import { factorize, solveLinear } from '../lu.ts';

/**
 * Lift coefficient of an endless flat plate with its rear part turned down, in level flow.
 * Nothing is assumed to be small: the vortices lie on the bent plate and the flow follows its
 * real direction. Made only to check the wing solver, which keeps the surfaces flat.
 */
export function bentPlateLift(hinge: number, angle: number, panels = 100): number {
  const front = Math.round(0.6 * panels);
  // Fine panels at both ends of both parts, where the flow changes quickly.
  const spread = (i: number, count: number) => (1 - Math.cos((Math.PI * i) / count)) / 2;
  const nodes = Array.from({ length: panels + 1 }, (_, i): [x: number, z: number] => {
    if (i <= front) return [hinge * spread(i, front), 0];
    const behind = (1 - hinge) * spread(i - front, panels - front);
    return [hinge + behind * Math.cos(angle), -behind * Math.sin(angle)];
  });
  const at = (panel: number, fraction: number) =>
    [0, 1].map((axis) => nodes[panel][axis] + (nodes[panel + 1][axis] - nodes[panel][axis]) * fraction);

  const matrix = new Float64Array(panels * panels);
  const inflow = new Float64Array(panels);
  for (let i = 0; i < panels; i++) {
    const turned = i < front ? 0 : angle;
    const [nx, nz] = [Math.sin(turned), Math.cos(turned)];
    const [x, z] = at(i, 0.75);
    inflow[i] = -nx;
    for (let j = 0; j < panels; j++) {
      const [vx, vz] = at(j, 0.25);
      const [dx, dz] = [x - vx, z - vz];
      matrix[i * panels + j] = (dz * nx - dx * nz) / (2 * Math.PI * (dx * dx + dz * dz));
    }
  }
  return 2 * solveLinear(factorize(matrix, panels), inflow).reduce((sum, gamma) => sum + gamma, 0);
}
