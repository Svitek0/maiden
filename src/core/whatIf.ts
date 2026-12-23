import { type Design, LIMITS } from './design.ts';
import { add } from './vec3.ts';

// One change of a design, to see what it would do to the first flight.

export const CHANGES = {
  /** Added to the middle of the tail, or to the back of the wing without one [kg]. */
  tailWeight: weighTail,
  /** Moved to the back [m]. */
  battery: (design: Design, back: number): Design => ({
    ...design,
    parts: design.parts.map((part) =>
      part.kind === 'battery' ? { ...part, position: add(part.position, [back, 0, 0]) } : part,
    ),
  }),
  /** Neutral position of the elevator, positive up [rad]. */
  elevator: (design: Design, up: number): Design => {
    const [least, most] = LIMITS.design.elevatorNeutral;
    return { ...design, elevatorNeutral: Math.max(least, Math.min(most, design.elevatorNeutral - up)) };
  },
  /** Angle of the wing tips against the root [rad]. */
  twist: (design: Design, more: number): Design => ({
    ...design,
    wing: { ...design.wing, twist: design.wing.twist + more },
  }),
  dihedral: (design: Design, more: number): Design => ({
    ...design,
    wing: { ...design.wing, dihedral: design.wing.dihedral + more },
  }),
} satisfies Record<string, (design: Design, amount: number) => Design>;
export type Change = keyof typeof CHANGES;

function weighTail(design: Design, mass: number): Design {
  const { tail, wing } = design;
  const panel = tail ?? { ...wing, x: 0, z: 0 };
  const y = panel.span / 4;
  const chord = (panel.rootChord + panel.tipChord) / 2;
  const x = panel.x + y * Math.tan(panel.sweep) + (tail ? 0.5 : 1) * chord;
  // Two halves, so the weight also resists roll like a real tail.
  const parts = [-y, y].map((side) => ({
    name: 'Heavier tail',
    kind: 'other' as const,
    mass: mass / 2,
    position: [x, side, panel.z] as const,
    size: [chord, panel.span / 2, 0] as const,
  }));
  return { ...design, parts: [...design.parts, ...parts] };
}
