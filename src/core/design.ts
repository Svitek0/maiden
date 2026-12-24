import { type Airfoil, ALPHAS_DEG, CHORD_POINTS, isAirfoilId, type OwnAirfoil, REYNOLDS } from './airfoils.ts';
import { degToRad } from './units.ts';
import type { Vec3 } from './vec3.ts';

// What the user edits and what is saved. Everything else is computed from it.
// SI units and radians, geometry axes: x aft, y right, z up.
// The origin is the leading edge of the wing root, so the CG is measured from there.

/** Hinged trailing edge. `from` and `to` are fractions of the half span. */
export interface Aileron {
  /** Fraction of the chord. 0.75 means the last 25 % moves. */
  hinge: number;
  from: number;
  to: number;
}

interface Panel {
  rootChord: number;
  tipChord: number;
  /** Angle of the leading edge, positive when the tip is further aft. */
  sweep: number;
  airfoil: Airfoil;
  /** Mass per surface area [kg/m^2]. 1 g/dm^2 is 0.1 kg/m^2. */
  arealDensity: number;
}

export interface WingDesign extends Panel {
  /** Tip to tip, seen from above. */
  span: number;
  dihedral: number;
  /** Angle of the root chord, positive nose up. */
  incidence: number;
  /** Angle of the tip against the root. Negative is washout. */
  twist: number;
  /** On an airplane without a horizontal tail they also work as an elevator. */
  aileron: Aileron | null;
}

export interface TailDesign extends Panel {
  /** Leading edge of the root. */
  x: number;
  z: number;
  span: number;
  incidence: number;
  /** Hinge of the elevator over the whole span, fraction of the chord. */
  hinge: number;
}

export interface FinDesign extends Panel {
  /** One fin on the fuselage with a rudder, or a fixed pair on the wing tips. */
  place: 'fuselage' | 'wingtips';
  /** Leading edge of the root. For wing tips it is measured from the leading edge of the tip. */
  x: number;
  z: number;
  height: number;
  /** Hinge of the rudder, fraction of the chord. Not used on wing tips. */
  hinge: number;
}

/** Only mass and looks. The solver does not see it, a real one moves the neutral point forward. */
export interface FuselageDesign {
  /** Position of the nose. */
  x: number;
  /** Height of the center line. */
  z: number;
  length: number;
  width: number;
  height: number;
  mass: number;
}

/** The motor with its propeller. Pulls less the faster it flies: thrust * (1 - speed / topSpeed). */
export interface MotorDesign {
  /** At full throttle, standing still [N]. */
  thrust: number;
  /** Speed at which the propeller no longer pulls [m/s]. */
  topSpeed: number;
}

/** The first saved designs had no motor data. */
const USUAL_MOTOR: MotorDesign = { thrust: 6, topSpeed: 20 };

export const PART_KINDS = ['battery', 'motor', 'other'] as const;

export interface PartDesign {
  name: string;
  kind: (typeof PART_KINDS)[number];
  mass: number;
  /** Center of the part. */
  position: Vec3;
  /** Along x, y, z. */
  size: Vec3;
}

export interface Design {
  name: string;
  /** Where the elevator sits with the stick released, positive trailing edge down. */
  elevatorNeutral: number;
  wing: WingDesign;
  tail: TailDesign | null;
  fin: FinDesign | null;
  fuselage: FuselageDesign;
  motor: MotorDesign;
  parts: PartDesign[];
}

type Range = readonly [min: number, max: number];
type Limits<T> = { [K in keyof T as T[K] extends number ? K : never]: Range };

const degrees = (min: number, max: number): Range => [degToRad(min), degToRad(max)];
const POSITION: Range = [-5, 5];
const FRACTION: Range = [0, 1];
const panel = {
  rootChord: [0.02, 1.5],
  tipChord: [0.02, 1.5],
  sweep: degrees(-30, 45),
  arealDensity: [0, 10],
} satisfies Limits<Panel>;

/** Smallest and largest value of every number. The editor and saved files obey the same ones. */
export const LIMITS = {
  design: { elevatorNeutral: degrees(-15, 15) },
  wing: { ...panel, span: [0.2, 6], dihedral: degrees(-10, 20), incidence: degrees(-10, 10), twist: degrees(-10, 10) },
  aileron: { hinge: [0.4, 0.95], from: FRACTION, to: FRACTION },
  tail: { ...panel, x: POSITION, z: POSITION, span: [0.05, 3], incidence: degrees(-10, 10), hinge: [0, 0.95] },
  fin: { ...panel, x: POSITION, z: POSITION, height: [0.02, 1.5], hinge: [0, 0.95] },
  fuselage: { x: POSITION, z: POSITION, length: [0.05, 5], width: [0.005, 1], height: [0.005, 1], mass: [0, 20] },
  motor: { thrust: [0, 200], topSpeed: [2, 100] },
  part: { mass: [0, 20], position: POSITION, size: [0, 2] },
} satisfies {
  design: Limits<Design>;
  wing: Limits<WingDesign>;
  aileron: Limits<Aileron>;
  tail: Limits<TailDesign>;
  fin: Limits<FinDesign>;
  fuselage: Limits<FuselageDesign>;
  motor: Limits<MotorDesign>;
  part: Record<string, Range>;
};

const FORMAT = 'wingmesh-design';
/** The app was called Maiden at first. Files and links from that time still open. */
const OLD_FORMAT = 'maiden-design';
const VERSION = 1;

export function serializeDesign(design: Design): string {
  const text = JSON.stringify({ format: FORMAT, version: VERSION, design }, null, 2);
  // An own airfoil has a thousand numbers, and they need not have a line each.
  return `${text.replace(/\[\s+([-\d.e,\s]+?)\s+\]/g, (_, numbers: string) => `[${numbers.replace(/\s+/g, ' ')}]`)}\n`;
}

/** Reads a saved design. A file can come from anywhere, so nothing in it is trusted. */
export function parseDesign(text: string): Design {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error('This is not a JSON file');
  }
  const { format, version, design } = object(file, 'file');
  if (format !== FORMAT && format !== OLD_FORMAT) throw new Error('This is not a Wingmesh design');
  if (version !== VERSION) throw new Error(`Design version ${String(version)} is not supported`);

  const { name, wing, tail, fin, fuselage, motor = USUAL_MOTOR, parts } = object(design, 'design');
  if (!Array.isArray(parts) || parts.length > 100) throw new Error('parts must be a list of at most 100 items');
  return {
    name: string(name, 'name'),
    ...numbers(design, 'design', LIMITS.design),
    wing: {
      ...numbers(wing, 'wing', LIMITS.wing),
      airfoil: airfoil(wing, 'wing'),
      aileron: optional(object(wing, 'wing').aileron, (value) => {
        const aileron = numbers(value, 'wing.aileron', LIMITS.aileron);
        if (aileron.from >= aileron.to) throw new Error('wing.aileron.from must be smaller than wing.aileron.to');
        return aileron;
      }),
    },
    tail: optional(tail, (value) => ({ ...numbers(value, 'tail', LIMITS.tail), airfoil: airfoil(value, 'tail') })),
    fin: optional(fin, (value) => ({
      ...numbers(value, 'fin', LIMITS.fin),
      airfoil: airfoil(value, 'fin'),
      place: oneOf(object(value, 'fin').place, ['fuselage', 'wingtips'], 'fin.place'),
    })),
    fuselage: numbers(fuselage, 'fuselage', LIMITS.fuselage),
    motor: numbers(motor, 'motor', LIMITS.motor),
    parts: parts.map((value: unknown, i): PartDesign => {
      const path = `parts[${i}]`;
      const part = object(value, path);
      return {
        name: string(part.name, `${path}.name`),
        kind: oneOf(part.kind, PART_KINDS, `${path}.kind`),
        mass: number(part.mass, `${path}.mass`, LIMITS.part.mass),
        position: vector(part.position, `${path}.position`, LIMITS.part.position),
        size: vector(part.size, `${path}.size`, LIMITS.part.size),
      };
    }),
  };
}

const optional = <T>(value: unknown, read: (value: unknown) => T): T | null => (value === null ? null : read(value));

function object(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${path} is missing`);
  return value as Record<string, unknown>;
}

function string(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length > 100) throw new Error(`${path} must be a text up to 100 characters`);
  return value;
}

function number(value: unknown, path: string, [min, max]: Range): number {
  // Angles are converted from degrees, so a value right at the limit can miss it by rounding.
  if (typeof value !== 'number' || !(value >= min - 1e-9 && value <= max + 1e-9)) {
    throw new Error(`${path} must be a number from ${+min.toFixed(4)} to ${+max.toFixed(4)}`);
  }
  return value;
}

/** Reads every number named in the limits and leaves out everything else. */
function numbers<K extends string>(value: unknown, path: string, limits: Record<K, Range>): Record<K, number> {
  const source = object(value, path);
  const entries = Object.entries<Range>(limits).map(([key, range]) => [key, number(source[key], `${path}.${key}`, range)]);
  return Object.fromEntries(entries) as Record<K, number>;
}

function vector(value: unknown, path: string, range: Range): Vec3 {
  if (!Array.isArray(value) || value.length !== 3) throw new Error(`${path} must be three numbers`);
  const [x, y, z] = value.map((item: unknown, i) => number(item, `${path}[${i}]`, range));
  return [x, y, z];
}

function oneOf<T extends string>(value: unknown, options: readonly T[], path: string): T {
  const found = options.find((option) => option === value);
  if (found === undefined) throw new Error(`${path} must be one of: ${options.join(', ')}`);
  return found;
}

/** One from the table, or one of the user with its shape and polars. */
function airfoil(value: unknown, path: string): Airfoil {
  const found = object(value, path).airfoil;
  if (isAirfoilId(found)) return found;
  if (typeof found !== 'object') throw new Error(`${path}.airfoil is not in the airfoil table`);
  return parseOwnAirfoil(found, `${path}.airfoil`);
}

export function parseOwnAirfoil(value: unknown, path: string): OwnAirfoil {
  const own = object(value, path);
  const table = (name: 'cl' | 'cd' | 'cm', range: Range) => {
    const rows = own[name];
    if (!Array.isArray(rows) || rows.length !== REYNOLDS.length) throw new Error(`${path}.${name} must have ${REYNOLDS.length} rows`);
    return rows.map((values: unknown) => row(values, `${path}.${name}`, ALPHAS_DEG.length, range));
  };
  return { ...parseShape(value, path), cl: table('cl', [-5, 5]), cd: table('cd', [0, 5]), cm: table('cm', [-5, 5]) };
}

/** Only the name and the heights of an own airfoil. */
export function parseShape(value: unknown, path: string): Pick<OwnAirfoil, 'name' | 'upper' | 'lower'> {
  const own = object(value, path);
  const [upper, lower] = (['upper', 'lower'] as const).map((side) => row(own[side], `${path}.${side}`, CHORD_POINTS.length, [-0.5, 0.5]));
  if (upper.some((top, i) => top < lower[i])) throw new Error(`${path} has its sides crossed`);
  return { name: string(own.name, `${path}.name`), upper, lower };
}

function row(values: unknown, path: string, length: number, range: Range): number[] {
  if (!Array.isArray(values) || values.length !== length) throw new Error(`${path} must have ${length} numbers`);
  return values.map((item: unknown) => number(item, path, range));
}
