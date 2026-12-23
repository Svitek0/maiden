import { BoxGeometry, DoubleSide, type Material, Mesh, MeshBasicMaterial, MeshStandardMaterial, RingGeometry } from 'three';
import type { PartDesign } from '../core/design.ts';

// Parts of the airplane that the editor and the flight draw the same way.

/** Colors for the flight. The editor has its own, they follow the theme. */
const natural = {
  battery: new MeshStandardMaterial({ color: 0xf0a37e, roughness: 0.7 }),
  part: new MeshStandardMaterial({ color: 0x8b9a9f, roughness: 0.7 }),
  propeller: new MeshBasicMaterial({ color: 0x22313a, transparent: true, opacity: 0.18, side: DoubleSide }),
} satisfies Record<string, Material>;
export type PartMaterials = Record<keyof typeof natural, Material>;

/** Boxes of the parts, geometry axes. A motor has the disc of its propeller as the second shape. */
export function partShapes({ kind, position, size }: PartDesign, materials: PartMaterials = natural): Mesh[] {
  const material = kind === 'battery' ? materials.battery : materials.part;
  const box = new Mesh(new BoxGeometry(...size), material);
  box.position.set(...position);
  if (kind !== 'motor') return [box];
  const propeller = new Mesh(new RingGeometry(0.008, 0.12, 48), materials.propeller);
  propeller.rotation.y = Math.PI / 2;
  // On the outer side of the motor: ahead of a tractor, behind a pusher.
  const [x, y, z] = position;
  propeller.position.set(x + (x > 0 ? 0.6 : -0.6) * size[0], y, z);
  return [box, propeller];
}
