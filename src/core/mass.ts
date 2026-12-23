import { geometryToBody } from './axes.ts';
import { add, scale, sub, type Vec3 } from './vec3.ts';

/** A part of the airplane, treated as a solid box of even density aligned with the axes. */
export interface Component {
  name: string;
  /** kg */
  mass: number;
  /** Center of the box, geometry axes [m]. */
  position: Vec3;
  /** Box dimensions along x, y, z [m]. Zero size makes it a point. */
  size: Vec3;
}

export interface MassProperties {
  mass: number;
  /** Geometry axes [m]. */
  centerOfGravity: Vec3;
  /**
   * About the center of gravity, body axes [kg m^2].
   * Products follow the usual flight mechanics sign: Ixz = sum of m * x * z.
   */
  inertia: { xx: number; yy: number; zz: number; xy: number; xz: number; yz: number };
}

export function massProperties(components: readonly Component[]): MassProperties {
  const mass = components.reduce((sum, part) => sum + part.mass, 0);
  if (!(mass > 0)) throw new Error('Total mass must be positive');

  const moment = components.reduce<Vec3>((sum, part) => add(sum, scale(part.position, part.mass)), [0, 0, 0]);
  const centerOfGravity = scale(moment, 1 / mass);

  const inertia = { xx: 0, yy: 0, zz: 0, xy: 0, xz: 0, yz: 0 };
  for (const part of components) {
    const m = part.mass;
    const [a, b, c] = part.size;
    const [x, y, z] = geometryToBody(sub(part.position, centerOfGravity));
    // Own inertia of the box plus the parallel axis theorem.
    inertia.xx += m * ((b * b + c * c) / 12 + y * y + z * z);
    inertia.yy += m * ((a * a + c * c) / 12 + x * x + z * z);
    inertia.zz += m * ((a * a + b * b) / 12 + x * x + y * y);
    inertia.xy += m * x * y;
    inertia.xz += m * x * z;
    inertia.yz += m * y * z;
  }
  return { mass, centerOfGravity, inertia };
}
