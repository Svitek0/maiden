import type { Body, Face, RuledSurface, SectionCurve } from './solids.ts';
import { cross, norm, sub, unit, type Vec3 } from './vec3.ts';

// Writes bodies as STEP (ISO 10303-21, schema AP214), which CAD programs open as real surfaces.
// The file is a list of numbered records that point at each other: points make edges, edges make
// loops, loops bound faces and faces close a body.

const MM = 1000;

export function stepFile(name: string, bodies: readonly Body[], time: Date): string {
  const records: string[] = [];
  /** Adds a record and returns the reference to it. */
  const add = (text: string): string => `#${records.push(text)}`;

  const context = add("APPLICATION_CONTEXT('core data for automotive mechanical design processes')");
  add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${context})`);
  const product = add(`PRODUCT(${text(name)},${text(name)},'',(${add(`PRODUCT_CONTEXT('',${context},'mechanical')`)}))`);
  add(`PRODUCT_RELATED_PRODUCT_CATEGORY('part','',(${product}))`);
  const formation = add(`PRODUCT_DEFINITION_FORMATION('','',${product})`);
  const definition = add(
    `PRODUCT_DEFINITION('design','',${formation},${add(`PRODUCT_DEFINITION_CONTEXT('part definition',${context},'design')`)})`,
  );
  const shape = add(`PRODUCT_DEFINITION_SHAPE('','',${definition})`);

  const length = add('(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))');
  const angle = add('(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))');
  const solidAngle = add('(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())');
  const accuracy = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-5),${length},'distance_accuracy_value','')`);
  const space = add(
    `(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${accuracy}))` +
      `GLOBAL_UNIT_ASSIGNED_CONTEXT((${length},${angle},${solidAngle}))REPRESENTATION_CONTEXT('',''))`,
  );

  const known = new Map<string, string>();
  /** The same for pure geometry, which many edges and faces can share. It halves the file. */
  const share = (text: string): string => {
    const reference = known.get(text) ?? add(text);
    known.set(text, reference);
    return reference;
  };
  const point = (at: Vec3) => share(`CARTESIAN_POINT('',${list(at.map((value) => real(value * MM)))})`);
  const direction = (along: Vec3) => share(`DIRECTION('',${list(along.map(real))})`);
  const placement = (at: Vec3, normal: Vec3, along: Vec3) =>
    add(`AXIS2_PLACEMENT_3D('',${point(at)},${direction(normal)},${direction(along)})`);

  const line = (from: Vec3, to: Vec3) => {
    const step = sub(to, from);
    return add(`LINE('',${point(from)},${add(`VECTOR('',${direction(unit(step))},${real(norm(step) * MM)})`)})`);
  };
  const curve = ({ knots, control }: SectionCurve) => {
    const { counts, values } = knotRuns(knots);
    return share(`B_SPLINE_CURVE_WITH_KNOTS('',3,${list(control.map(point))},.UNSPECIFIED.,.F.,.F.,${counts},${values},.UNSPECIFIED.)`);
  };
  const ruled = ({ degree, knots, root, tip }: RuledSurface) => {
    const { counts, values } = knotRuns(knots);
    return share(
      `B_SPLINE_SURFACE_WITH_KNOTS('',1,${degree},(${list(root.map(point))},${list(tip.map(point))}),` +
        `.UNSPECIFIED.,.F.,.F.,.F.,(2,2),${counts},(0.,1.),${values},.UNSPECIFIED.)`,
    );
  };

  const solids = bodies.map(({ name, vertices, edges, faces }) => {
    const corners = vertices.map((vertex) => add(`VERTEX_POINT('',${point(vertex)})`));
    const lines = edges.map((edge) => {
      const shape = edge.curve ? curve(edge.curve) : line(vertices[edge.start], vertices[edge.end]);
      return add(`EDGE_CURVE('',${corners[edge.start]},${corners[edge.end]},${shape},.T.)`);
    });
    const face = ({ surface, loop }: Face) => {
      const sides = loop.map(({ edge, isForward }) => add(`ORIENTED_EDGE('',*,*,${lines[edge]},${flag(isForward)})`));
      const bound = add(`FACE_OUTER_BOUND('',${add(`EDGE_LOOP('',${list(sides)})`)},.T.)`);
      if (surface.kind === 'ruled') return add(`ADVANCED_FACE('',(${bound}),${ruled(surface)},${flag(surface.isOutward)})`);
      const start = vertices[edges[loop[0].edge].start];
      return add(`ADVANCED_FACE('',(${bound}),${add(`PLANE('',${placement(start, surface.normal, acrossOf(surface.normal))})`)},.T.)`);
    };
    return add(`MANIFOLD_SOLID_BREP(${text(name)},${add(`CLOSED_SHELL('',${list(faces.map(face))})`)})`);
  });

  const origin = placement([0, 0, 0], [0, 0, 1], [1, 0, 0]);
  const representation = add(`ADVANCED_BREP_SHAPE_REPRESENTATION(${text(name)},${list([origin, ...solids])},${space})`);
  add(`SHAPE_DEFINITION_REPRESENTATION(${shape},${representation})`);

  return [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('Surfaces of an RC airplane'),'2;1');",
    `FILE_NAME(${text(name)},'${time.toISOString().slice(0, 19)}',(''),(''),'Wingmesh','Wingmesh','');`,
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
    'ENDSEC;',
    'DATA;',
    ...records.map((record, i) => `#${i + 1}=${record};`),
    'ENDSEC;',
    'END-ISO-10303-21;',
    '',
  ].join('\n');
}

const list = (items: readonly string[]): string => `(${items.join(',')})`;
const flag = (value: boolean): string => (value ? '.T.' : '.F.');

/** The format wants a decimal point in every real number, and E for the exponent. */
function real(value: number): string {
  const short = Number(value.toPrecision(12));
  if (Math.abs(short) < 1e-12) return '0.';
  const [digits, exponent] = String(short).split('e');
  return (digits.includes('.') ? digits : `${digits}.`) + (exponent ? `E${exponent.replace('+', '')}` : '');
}

/** Text in apostrophes. Letters beyond ASCII are written by their numbers, as in "K\X2\0159\X0\" . */
export function text(value: string): string {
  const safe = value.replace(/['\\]/g, (sign) => sign + sign).replace(/[^\x20-\x7e]+/g, (letters) => {
    const codes = Array.from({ length: letters.length }, (_, i) => letters.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0'));
    return `\\X2\\${codes.join('')}\\X0\\`;
  });
  return `'${safe}'`;
}

/** Different knots and how many times each one repeats. */
function knotRuns(knots: readonly number[]): { counts: string; values: string } {
  const values = [...new Set(knots)];
  return {
    counts: list(values.map((value) => String(knots.filter((knot) => knot === value).length))),
    values: list(values.map(real)),
  };
}

/** Any direction across the normal. */
function acrossOf(normal: Vec3): Vec3 {
  const helper: Vec3 = Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return unit(cross(cross(normal, helper), normal));
}
