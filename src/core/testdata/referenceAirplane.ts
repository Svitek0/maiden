import type { Airplane } from '../airplane.ts';
import { degToRad } from '../units.ts';

/** The reference airplane from SPEC.md. The controls are our addition, see docs/notes.md. */
export const referenceAirplane: Airplane = {
  surfaces: [
    {
      name: 'Wing',
      mirrored: true,
      sections: [
        { leadingEdge: [0, 0, 0], chord: 0.2, incidence: degToRad(2) },
        { leadingEdge: [0, 0.6, 0.6 * Math.tan(degToRad(4))], chord: 0.2, incidence: degToRad(2) },
      ],
      controls: [{ name: 'aileron', hinge: 0.75, from: 0.6, to: 1, opposite: true }],
    },
    {
      name: 'Horizontal tail',
      mirrored: true,
      sections: [
        { leadingEdge: [0.62, 0, 0.03], chord: 0.11, incidence: 0 },
        { leadingEdge: [0.62, 0.22, 0.03], chord: 0.11, incidence: 0 },
      ],
      controls: [{ name: 'elevator', hinge: 0.7, from: 0, to: 1 }],
    },
    {
      name: 'Vertical tail',
      mirrored: false,
      sections: [
        { leadingEdge: [0.6, 0, 0.03], chord: 0.13, incidence: 0 },
        { leadingEdge: [0.6 + 0.15 * Math.tan(degToRad(15)), 0, 0.18], chord: 0.09, incidence: 0 },
      ],
      controls: [{ name: 'rudder', hinge: 0.7, from: 0, to: 1 }],
    },
  ],
  reference: { area: 0.24, chord: 0.2, span: 1.2 },
};
