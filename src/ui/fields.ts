import { type Design, LIMITS, type PartDesign } from '../core/design.ts';
import { GRAVITY } from '../core/air.ts';
import * as units from '../core/units.ts';
import type { Vec3 } from '../core/vec3.ts';

// Describes every number that can be typed in: its name, unit, limits and place in the design.

interface Unit {
  label: string;
  toSi(value: number): number;
  fromSi(value: number): number;
  digits: number;
  step: number;
}

const percentToFraction = (value: number) => value / 100;
const fractionToPercent = (value: number) => value * 100;

export const UNITS = {
  mm: { label: 'mm', toSi: units.mmToM, fromSi: units.mToMm, digits: 0, step: 1 },
  g: { label: 'g', toSi: units.gToKg, fromSi: units.kgToG, digits: 0, step: 1 },
  deg: { label: '°', toSi: units.degToRad, fromSi: units.radToDeg, digits: 1, step: 0.5 },
  density: {
    label: 'g/dm²',
    toSi: units.gPerDm2ToKgPerM2,
    fromSi: units.kgPerM2ToGPerDm2,
    digits: 1,
    step: 0.1,
  },
  /** Motors are sold by how many grams they can hold up. */
  pull: {
    label: 'g',
    toSi: (grams: number) => units.gToKg(grams) * GRAVITY,
    fromSi: (force: number) => units.kgToG(force / GRAVITY),
    digits: 0,
    step: 10,
  },
  speed: { label: 'm/s', toSi: (value: number) => value, fromSi: (value: number) => value, digits: 1, step: 0.5 },
  percent: { label: '%', toSi: percentToFraction, fromSi: fractionToPercent, digits: 0, step: 1 },
} satisfies Record<string, Unit>;

export interface Field {
  label: string;
  unit: Unit;
  range: readonly [min: number, max: number];
  get(design: Design): number;
  /** Returns a changed copy. The original stays in the undo history. */
  set(design: Design, value: number): Design;
}

type Section = 'wing' | 'tail' | 'fin' | 'fuselage' | 'motor';

/** Makes fields for one part of the airplane. The compiler checks that the key has a limit. */
function fieldsOf<S extends Section>(section: S) {
  return (key: keyof (typeof LIMITS)[S] & string, label: string, unit: Unit): Field => ({
    label,
    unit,
    range: (LIMITS[section] as Record<string, Field['range']>)[key],
    get: (design) => (design[section] as unknown as Record<string, number>)[key],
    set: (design, value) => ({ ...design, [section]: { ...design[section], [key]: value } }),
  });
}

/** A hinge is stored as its position on the chord, but people speak of the part that moves. */
const movingPart = (field: Field): Field => ({
  ...field,
  range: [1 - field.range[1], 1 - field.range[0]],
  get: (design) => 1 - field.get(design),
  set: (design, value) => field.set(design, 1 - value),
});

const { mm, g, deg, density, percent, pull, speed } = UNITS;
const wing = fieldsOf('wing');
const tail = fieldsOf('tail');
const fin = fieldsOf('fin');
const fuselage = fieldsOf('fuselage');
const motor = fieldsOf('motor');

export const wingFields: Field[] = [
  wing('span', 'Span', mm),
  wing('rootChord', 'Root chord', mm),
  wing('tipChord', 'Tip chord', mm),
  wing('sweep', 'Sweep', deg),
  wing('dihedral', 'Dihedral', deg),
  wing('incidence', 'Incidence', deg),
  wing('twist', 'Tip twist', deg),
  wing('arealDensity', 'Weight per area', density),
];

const aileron = (key: keyof typeof LIMITS.aileron, label: string): Field => ({
  label,
  unit: percent,
  range: LIMITS.aileron[key],
  get: ({ wing: { aileron } }) => aileron?.[key] ?? 0,
  set(design, value) {
    const { aileron } = design.wing;
    return aileron ? { ...design, wing: { ...design.wing, aileron: { ...aileron, [key]: value } } } : design;
  },
});

export const aileronFields: Field[] = [
  movingPart(aileron('hinge', 'Moving chord')),
  aileron('from', 'From, of half span'),
  aileron('to', 'To, of half span'),
];

export const tailFields: Field[] = [
  tail('x', 'Behind wing', mm),
  tail('z', 'Above wing', mm),
  tail('span', 'Span', mm),
  tail('rootChord', 'Root chord', mm),
  tail('tipChord', 'Tip chord', mm),
  tail('sweep', 'Sweep', deg),
  tail('incidence', 'Incidence', deg),
  movingPart(tail('hinge', 'Elevator chord', percent)),
  tail('arealDensity', 'Weight per area', density),
];

const finShape = [
  fin('height', 'Height', mm),
  fin('rootChord', 'Bottom chord', mm),
  fin('tipChord', 'Top chord', mm),
  fin('sweep', 'Sweep', deg),
  fin('arealDensity', 'Weight per area', density),
];
export const finFields: Record<'fuselage' | 'wingtips', Field[]> = {
  fuselage: [
    fin('x', 'Behind wing', mm),
    fin('z', 'Above wing', mm),
    ...finShape,
    movingPart(fin('hinge', 'Rudder chord', percent)),
  ],
  wingtips: [fin('x', 'Behind tip', mm), fin('z', 'Above tip', mm), ...finShape],
};

export const elevatorField: Field = {
  label: 'Elevator at rest, + is down',
  unit: deg,
  range: LIMITS.design.elevatorNeutral,
  get: ({ elevatorNeutral }) => elevatorNeutral,
  set: (design, elevatorNeutral) => ({ ...design, elevatorNeutral }),
};

export const motorFields: Field[] = [
  motor('thrust', 'Full thrust, standing', pull),
  motor('topSpeed', 'No thrust above', speed),
];

export const fuselageFields: Field[] = [
  fuselage('mass', 'Weight', g),
  fuselage('x', 'Nose position', mm),
  fuselage('z', 'Height of center', mm),
  fuselage('length', 'Length', mm),
  fuselage('width', 'Width', mm),
  fuselage('height', 'Height', mm),
];

export function partFields(index: number): Field[] {
  const change = (design: Design, edit: (part: PartDesign) => PartDesign): Design => ({
    ...design,
    parts: design.parts.map((part, i) => (i === index ? edit(part) : part)),
  });
  const inVector = (key: 'position' | 'size', axis: 0 | 1 | 2, label: string): Field => ({
    label,
    unit: mm,
    range: LIMITS.part[key],
    get: ({ parts }) => parts[index][key][axis],
    set: (design, value) =>
      change(design, (part) => {
        const [x, y, z] = part[key].map((old, i) => (i === axis ? value : old));
        return { ...part, [key]: [x, y, z] satisfies Vec3 };
      }),
  });
  return [
    {
      label: 'Weight',
      unit: g,
      range: LIMITS.part.mass,
      get: ({ parts }) => parts[index].mass,
      set: (design, mass) => change(design, (part) => ({ ...part, mass })),
    },
    inVector('position', 0, 'Behind wing edge'),
    inVector('position', 1, 'To the right'),
    inVector('position', 2, 'Up'),
    inVector('size', 0, 'Length'),
    inVector('size', 1, 'Width'),
    inVector('size', 2, 'Height'),
  ];
}
