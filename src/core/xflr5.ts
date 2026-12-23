import { degToRad } from './units.ts';
import type { Vec3 } from './vec3.ts';

// Reads projects saved by XFLR5 version 6 (.xfl).
//
// The file is a dump of numbers one after another, without names or lengths, so everything has
// to be read in order even when it is not needed. Qt writes it (QDataStream): the highest byte
// goes first, texts are UTF-16 and even a float takes 8 bytes. The order of the fields was
// looked up in the source of XFLR5 and checked on three real projects (docs/notes.md).

const FORMATS = { project: 200002, analysis: 200014, plane: 100002, wing: 100001, result: 200002, foil: 100007 };
const METHODS = { 1: 'lifting line', 2: 'VLM', 3: 'panels' } as const;
/** On thin surfaces the panel method of XFLR5 is a vortex lattice too, VLM1 or VLM2. */
export type XflrMethod = (typeof METHODS)[keyof typeof METHODS];
const TYPES = { 1: 'fixed speed', 2: 'fixed lift', 4: 'fixed angle', 5: 'sideslip', 7: 'stability' } as const;
export type XflrType = (typeof TYPES)[keyof typeof TYPES];

export interface XflrSection {
  /** Airfoil of the right half. The left one can be different, for example with a flap moved the other way. */
  foil: string;
  leftFoil: string;
  chord: number;
  /** Distance from the root along the wing, not seen from above. */
  y: number;
  /** How far the leading edge is behind that of the root. */
  offset: number;
  /** Of the part from this section to the next one. */
  dihedral: number;
  twist: number;
  /** Lattice from this section to the next one. */
  panels: { chordwise: number; spanwise: number; chordSpacing: Spacing; spanSpacing: Spacing };
}

/** Narrow panels at both ends, at the start (sine), at the end (inverse sine), or all the same. */
export type Spacing = 'cosine' | 'sine' | 'inverse sine' | 'uniform';
const SPACINGS: Record<number, Spacing> = { 1: 'cosine', 2: 'sine', [-2]: 'inverse sine', 0: 'uniform' };

export interface XflrMass {
  name: string;
  mass: number;
  position: Vec3;
}

export interface XflrWing {
  /** Leading edge of the root. */
  position: Vec3;
  /** Turns the whole surface nose up. */
  tilt: number;
  /** Of both halves together, without the masses below. */
  mass: number;
  masses: XflrMass[];
  sections: XflrSection[];
}

export interface XflrPlane {
  name: string;
  wing: XflrWing;
  secondWing: XflrWing | null;
  elevator: XflrWing | null;
  fin: XflrWing | null;
  isFinDouble: boolean;
  /** The fin continues below its root as a mirror image. */
  isFinSymmetric: boolean;
  masses: XflrMass[];
}

export interface XflrPoint {
  alpha: number;
  CL: number;
  CDi: number;
  /** From friction. Zero when the analysis was inviscid. */
  CDv: number;
  /** About the CG of the analysis. */
  Cm: number;
  /** Positive rolls right. */
  Cl: number;
}

export interface XflrAnalysis {
  plane: string;
  name: string;
  type: XflrType;
  method: XflrMethod;
  /** Horseshoe vortices (VLM1) instead of rings. */
  isVlm1: boolean;
  isViscous: boolean;
  speed: number;
  mass: number;
  centerOfGravity: Vec3;
  reference: { area: number; chord: number; span: number };
  points: XflrPoint[];
}

export interface XflrFoil {
  name: string;
  /** Hinge as a fraction of the chord, angle positive trailing edge down. */
  flap: { hinge: number; angle: number } | null;
  /** Without the flap, from the trailing edge over the top to the nose and back below. */
  points: [x: number, z: number][];
}

export interface XflrProject {
  planes: XflrPlane[];
  analyses: XflrAnalysis[];
  foils: XflrFoil[];
}

/** Reads the whole project. Throws an error that can be shown to the user. */
export function parseXflr5(bytes: Uint8Array): XflrProject {
  const reader = new Reader(bytes);
  try {
    return readProject(reader);
  } catch (error) {
    if (error instanceof UnsupportedError) throw error;
    throw new Error('The project from XFLR5 is damaged or saved by another version');
  }
}

/** The file is fine, but this reader does not know a part of it. */
class UnsupportedError extends Error {}

class Reader {
  readonly #view: DataView;
  #at = 0;

  constructor(bytes: Uint8Array) {
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  int(): number {
    return this.#view.getInt32(this.skip(4));
  }

  /** Also floats, Qt makes them longer. */
  number(): number {
    return this.#view.getFloat64(this.skip(8));
  }

  numbers(count: number): number[] {
    return Array.from({ length: count }, () => this.number());
  }

  angle(): number {
    return degToRad(this.number());
  }

  point(): Vec3 {
    return [this.number(), this.number(), this.number()];
  }

  flag(): boolean {
    const value = this.#view.getUint8(this.skip(1));
    if (value > 1) throw new Error('This is not a flag');
    return value === 1;
  }

  text(): string {
    const length = this.#view.getUint32(this.skip(4));
    if (length === 0xffffffff) return ''; // Qt marks an empty text like this
    const start = this.skip(length);
    let text = '';
    for (let i = 0; i < length; i += 2) text += String.fromCharCode(this.#view.getUint16(start + i));
    return text;
  }

  /** A count and then that many items. */
  list<T>(read: () => T): T[] {
    const count = this.int();
    if (count < 0) throw new Error('This is not a count');
    const items: T[] = [];
    for (let i = 0; i < count; i++) items.push(read()); // a wrong count soon runs past the end
    return items;
  }

  format(what: keyof typeof FORMATS): void {
    if (this.int() !== FORMATS[what]) {
      throw new UnsupportedError(
        'This project was saved by a version of XFLR5 that Wingmesh cannot read. Try to save it again in the latest version 6.',
      );
    }
  }

  oneOf<T>(options: Record<number, T>): T {
    const value = options[this.int()];
    if (value === undefined) throw new Error('Unknown option');
    return value;
  }

  /** Returns where the skipped part starts. */
  skip(length: number): number {
    const start = this.#at;
    this.#at += length;
    if (this.#at > this.#view.byteLength) throw new Error('Past the end of the file');
    return start;
  }

  color(): void {
    this.skip(11);
  }

  lineStyle(): void {
    this.skip(12);
    this.color();
    this.flag();
  }

  /** Room for future versions. */
  reserve(): void {
    this.skip(20 * 4 + 50 * 8);
  }
}

function readProject(reader: Reader): XflrProject {
  reader.format('project');
  reader.skip(6 * 4); // units of the screen, the file is in SI
  readAnalysis(reader); // settings for the next new analysis
  const planes = reader.list(() => readPlane(reader));
  const analyses = reader.list(() => readAnalysis(reader));
  reader.list(() => skipResult(reader));
  const foils = reader.list(() => readFoil(reader));
  // Polars of the foils follow, but Wingmesh has its own.
  return { planes, analyses, foils };
}

function readPlane(reader: Reader): XflrPlane {
  reader.format('plane');
  const name = reader.text();
  reader.text(); // description
  reader.int();
  reader.lineStyle();
  reader.text();
  const shapes = [0, 1, 2, 3].map(() => readWing(reader));
  const [isBiplane, hasElevator, hasFin, isFinDouble, isFinSymmetric] = [0, 1, 2, 3, 4].map(() => reader.flag());
  reader.flag();
  const [wing, second, elevator, fin] = shapes.map(
    (shape): XflrWing => ({ position: reader.point(), tilt: reader.angle(), ...shape }),
  );
  if (reader.flag()) {
    throw new UnsupportedError(`"${name}" has a body, which Wingmesh cannot read. Remove it in XFLR5 and save the project again.`);
  }
  reader.skip(2 * 8); // position of the body
  const masses = readMasses(reader);
  reader.reserve();
  return {
    name,
    wing,
    secondWing: isBiplane ? second : null,
    elevator: hasElevator ? elevator : null,
    fin: hasFin ? fin : null,
    isFinDouble,
    isFinSymmetric,
    masses,
  };
}

function readWing(reader: Reader): Omit<XflrWing, 'position' | 'tilt'> {
  reader.format('wing');
  reader.text(); // name
  reader.text(); // description
  reader.color();
  reader.flag(); // both halves the same
  const sections = reader.list((): XflrSection => ({
    foil: reader.text(),
    leftFoil: reader.text(),
    chord: reader.number(),
    y: reader.number(),
    offset: reader.number(),
    dihedral: reader.angle(),
    twist: reader.angle(),
    panels: {
      chordwise: reader.int(),
      spanwise: reader.int(),
      chordSpacing: reader.oneOf(SPACINGS),
      spanSpacing: reader.oneOf(SPACINGS),
    },
  }));
  const mass = reader.number();
  const masses = readMasses(reader);
  reader.reserve();
  return { mass, masses, sections };
}

const readMasses = (reader: Reader): XflrMass[] =>
  reader.list(() => {
    const mass = reader.number();
    const position = reader.point();
    return { name: reader.text(), mass, position };
  });

function readAnalysis(reader: Reader): XflrAnalysis {
  reader.format('analysis');
  const [plane, name] = [reader.text(), reader.text()];
  const [area, chord, span] = reader.numbers(3);
  reader.lineStyle();
  const method = reader.oneOf(METHODS);
  const type = reader.oneOf(TYPES);
  const isVlm1 = reader.flag();
  reader.skip(3); // thin surfaces, tilted geometry, boundary condition
  const isViscous = reader.flag();
  reader.skip(2 + 8); // body panels, ground and height above it
  reader.skip(2 * 8 + 4 + 1); // air, kind of reference area, inertia taken from the plane
  const mass = reader.number();
  const centerOfGravity = reader.point();
  reader.skip(4 * 8); // inertia
  reader.list(() => reader.number()); // gains of the controls
  reader.skip(4 + 2 * 8); // wake
  const speed = reader.number();
  reader.skip(2 * 8); // fixed angles
  const points = reader.list((): XflrPoint => {
    const values = reader.numbers(20);
    reader.skip(16 * 8); // motions, filled only by the stability analysis
    const [alpha, , , , CL, , CDi, CDv, Cm, , , Cl] = values;
    return { alpha: degToRad(alpha), CL, CDi, CDv, Cm, Cl };
  });
  reader.skip(20 * 4 + 35 * 8 + 15 * 8); // reserve, extra drag, inertia gains
  return {
    plane,
    name,
    type,
    method,
    isVlm1,
    isViscous,
    speed,
    mass,
    centerOfGravity,
    reference: { area, chord, span },
    points,
  };
}

/** The flow at one angle, panel by panel. The totals are in the analysis. */
function skipResult(reader: Reader): void {
  reader.format('result');
  reader.text();
  reader.text();
  reader.lineStyle();
  reader.skip(4); // flags
  reader.oneOf(TYPES);
  const method = reader.oneOf(METHODS);
  const panels = reader.int();
  reader.skip(4 + 5 * 8);
  if (method !== 'lifting line') reader.skip(panels * 3 * 8);
  for (let wing = 0; wing < 4; wing++) if (reader.int() !== 0) skipWingResult(reader);
  reader.skip(32 * 8 + 4 + 46 * 8); // totals, stability derivatives, their matrices
  reader.skip(8 + 80 * 8 + 20 * 4 + 50 * 8); // neutral point, motions, reserve
}

function skipWingResult(reader: Reader): void {
  reader.int();
  reader.text();
  reader.text();
  reader.int();
  reader.flag();
  const strips = reader.int();
  reader.skip(3 * 4 + 21 * 8);
  reader.skip(strips * 22 * 8);
  reader.list(() => reader.number()); // hinge moments
  reader.reserve();
}

function readFoil(reader: Reader): XflrFoil {
  reader.format('foil');
  const name = reader.text();
  reader.text(); // description
  reader.lineStyle();
  reader.skip(2); // center line shown, flap of the leading edge
  const hasFlap = reader.flag();
  reader.skip(3 * 8); // flap of the leading edge
  const [angle, hinge] = [reader.angle(), reader.number() / 100];
  reader.number(); // height of the hinge
  const points = reader.list((): [number, number] => [reader.number(), reader.number()]);
  return { name, flap: hasFlap ? { hinge, angle } : null, points };
}
