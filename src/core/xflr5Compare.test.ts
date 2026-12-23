import { expect, test } from 'vitest';
import type { FlowState } from './axes.ts';
import { toAirplane } from './designModel.ts';
import { EDITOR_MESH } from './performance.ts';
import { type LatticeOptions, type LatticeResult, solveLattice, xflrLattice } from './testdata/horseshoes.ts';
import { letadlo } from './testdata/letadlo.ts';
import controlsFile from './testdata/xflr5-controls.json';
import { degToRad, radToDeg } from './units.ts';
import { createVlm, type Deflections, evaluateVlm } from './vlm.ts';
import { parseXflr5, type XflrAnalysis, type XflrPlane, type XflrProject, type XflrWing } from './xflr5.ts';
import { importPlane } from './xflr5Design.ts';

// The same airplanes in XFLR5 and here. Writes docs/validation-xflr5.md and the numbers for the
// Validation page, so none of them is typed by hand. Update them with `npm test -- -u`.

interface Coefficients {
  CL: number;
  CDi: number;
  Cm: number;
}

const project = parseXflr5(letadlo);
const [plane] = project.planes;
const [analysis] = project.analyses;
const { design } = importPlane(project, plane);
const older = controlsFile as unknown as XflrProject;

const flowAt = (alpha: number, speed: number): FlowState => ({ speed, alpha, beta: 0, p: 0, q: 0, r: 0 });

/** Wingmesh as the editor uses it: the imported design on the usual mesh. */
const points = (() => {
  const model = createVlm(toAirplane(design), EDITOR_MESH);
  return analysis.points.map(({ alpha, CL, CDi, Cm }) => {
    const ours = evaluateVlm(model, flowAt(alpha, analysis.speed), analysis.centerOfGravity);
    return { alpha, xflr5: { CL, CDi, Cm }, wingmesh: { CL: ours.CL, CDi: ours.CDi, Cm: ours.Cm } };
  });
})();

/** Straight lines through the first and the last angle, which is how XFLR5 finds the neutral point. */
function summary(alphas: readonly number[], results: readonly Coefficients[], { centerOfGravity, reference }: XflrAnalysis) {
  const last = results.length - 1;
  const lift = results[last].CL - results[0].CL;
  const neutralPoint = centerOfGravity[0] - (reference.chord * (results[last].Cm - results[0].Cm)) / lift;
  const level = results[alphas.findIndex((alpha) => Math.abs(alpha) < 1e-6)];
  return {
    /** Per degree. */
    slope: lift / radToDeg(alphas[last] - alphas[0]),
    /** At zero angle. */
    CL: level.CL,
    Cm: level.Cm,
    neutralPoint,
    staticMargin: (neutralPoint - centerOfGravity[0]) / reference.chord,
  };
}
const alphas = points.map(({ alpha }) => alpha);

/** An error that halves with twice as many panels disappears like this. */
const endless = (coarse: LatticeResult[], fine: LatticeResult[]): LatticeResult[] =>
  coarse.map((one, i) => {
    const at = (key: keyof LatticeResult) => 2 * fine[i][key] - one[key];
    return { CL: at('CL'), CDi: at('CDi'), Cm: at('Cm'), Cl: at('Cl') };
  });

/**
 * A finer calculation that shares only the linear algebra with Wingmesh. The strips of the wing and the tail line
 * up. The tail lies in the wake of the wing, so on other meshes the vortices pass its control
 * points at random distances and the neutral point jumps by several millimeters.
 */
const finerAlphas = [alphas[0], 0, alphas[alphas.length - 1]];
const finerWith = (legs: LatticeOptions['legs']) => {
  const evenly = (chordwise: number, spanwise: number) => ({ chordwise, spanwise, chordSpacing: 'uniform', spanSpacing: 'uniform' }) as const;
  const solve = (fineness: number) => {
    const [root, tip] = plane.wing.sections;
    const [tailRoot, tailTip] = plane.elevator!.sections;
    const [wide, narrow] = [evenly(8 * fineness, 8 * fineness), evenly(8 * fineness, 4 * fineness)];
    const shape: XflrPlane = {
      ...plane,
      wing: { ...plane.wing, sections: [{ ...root, panels: narrow }, { ...root, y: tailTip.y, panels: wide }, tip] },
      elevator: { ...plane.elevator!, sections: [{ ...tailRoot, panels: narrow }, tailTip] },
    };
    const lattice = xflrLattice(shape, project.foils, { legs, surfaces: ['wing', 'elevator'] });
    return solveLattice(lattice, analysis, finerAlphas);
  };
  return summary(finerAlphas, endless(solve(1), solve(2)), analysis);
};

const totals = {
  xflr5: summary(alphas, points.map(({ xflr5 }) => xflr5), analysis),
  finer: finerWith('along the surface'),
  wingmesh: summary(alphas, points.map(({ wingmesh }) => wingmesh), analysis),
};

test('the method written again gives the numbers saved by XFLR5', () => {
  const chosen = analysis.points.filter((_, i) => i % 5 === 0);
  const repeated = solveLattice(xflrLattice(plane, project.foils), analysis, chosen.map(({ alpha }) => alpha));
  repeated.forEach((result, i) => {
    for (const key of ['CL', 'CDi', 'Cm'] as const) expect(result[key], key).toBeCloseTo(chosen[i][key], 4);
  });
});

test('Wingmesh agrees with the finer calculation better than XFLR5 does', () => {
  const { xflr5, finer: reference, wingmesh } = totals;
  expect(Math.abs(wingmesh.slope / reference.slope - 1)).toBeLessThan(0.005);
  expect(Math.abs(xflr5.slope / reference.slope - 1)).toBeGreaterThan(0.02);
  expect(Math.abs(wingmesh.neutralPoint - reference.neutralPoint)).toBeLessThan(0.0005);
  expect(Math.abs(wingmesh.Cm - reference.Cm)).toBeLessThan(0.003);
  expect(Math.abs(wingmesh.CL / reference.CL - 1)).toBeLessThan(0.025);
});

/** Only the mesh is finer, the vortices leave straight back from the curved surface as in XFLR5. */
const onlyFinerMesh = finerWith('straight');

test('about half of the difference in lift is the mesh of XFLR5 and half its straight vortices', () => {
  const whole = totals.xflr5.slope - totals.finer.slope;
  const fromMesh = (totals.xflr5.slope - onlyFinerMesh.slope) / whole;
  expect(fromMesh).toBeGreaterThan(0.4);
  expect(fromMesh).toBeLessThan(0.7);
});

test('the real airplane is close to XFLR5 at every angle', () => {
  expect(Math.abs(totals.wingmesh.neutralPoint - totals.xflr5.neutralPoint)).toBeLessThan(0.001);
  for (const { alpha, xflr5, wingmesh } of points) {
    const at = `${radToDeg(alpha).toFixed(0)} degrees`;
    expect(Math.abs(wingmesh.CL - xflr5.CL), at).toBeLessThan(0.03);
    expect(Math.abs(wingmesh.Cm - xflr5.Cm), at).toBeLessThan(0.015);
  }
});

test('induced drag never falls below the least possible one, which it does in XFLR5', () => {
  const { span, area } = analysis.reference;
  const least = (CL: number) => (CL ** 2 * area) / (Math.PI * span ** 2);
  for (const { wingmesh } of points) expect(wingmesh.CDi).toBeGreaterThan(least(wingmesh.CL));
  expect(points.filter(({ xflr5 }) => xflr5.CDi < least(xflr5.CL)).length).toBeGreaterThan(5);
});

const straightWings = 'Žádne klapky';
/** Turned controls, in XFLR5 as airplanes with other airfoils. The name of LEFT is wrong, its right half has the flap up. */
const controlCases = [
  { name: 'Elevator 20° down', variant: 'Žádne klapky ELEV DOWN', key: 'CL', surface: 'elevator', deflections: { elevator: degToRad(20) } },
  { name: 'Elevator 20° up', variant: 'Žádne klapky ELEV UP', key: 'CL', surface: 'elevator', deflections: { elevator: degToRad(-20) } },
  { name: 'Ailerons 15° to the right', variant: 'zatáčení LEFT', key: 'Cl', surface: 'wing', deflections: { aileron: degToRad(15) } },
] as const;

const controls = controlCases.map(({ name, variant, key, surface, deflections }) => {
  const find = (wanted: string) => ({
    shape: older.planes.find((one) => one.name === wanted)!,
    saved: older.analyses.find((one) => one.plane === wanted && one.points.length > 0)!,
  });
  const [turned, neutral] = [find(variant), find(straightWings)];
  const level = ({ saved }: typeof turned) => saved.points.find(({ alpha }) => Math.abs(alpha) < 1e-6)![key];

  const airplane = toAirplane(importPlane(older, turned.shape).design);
  const alone = { ...airplane, surfaces: airplane.surfaces.filter((one) => one.name === (surface === 'wing' ? 'Wing' : 'Horizontal tail')) };
  const effect = (which: typeof airplane) => {
    const model = createVlm(which, EDITOR_MESH);
    const at = (angles: Deflections) => evaluateVlm(model, flowAt(0, turned.saved.speed), turned.saved.centerOfGravity, angles)[key];
    return at(deflections) - at({});
  };
  // One surface alone, so that the wake of the wing does not hit the tail at random.
  const latticeEffect = (options: LatticeOptions) => {
    const at = ({ shape, saved }: typeof turned) => {
      const solve = (fineness: number) =>
        solveLattice(xflrLattice(evenPanels(shape, surface, fineness), older.foils, { surfaces: [surface], ...options }), saved, [0]);
      return endless(solve(1), solve(2))[0][key];
    };
    return at(turned) - at(neutral);
  };
  return {
    name,
    coefficient: key,
    xflr5: level(turned) - level(neutral),
    wingmesh: effect(airplane),
    alone: {
      straightVortices: latticeEffect({ controlPoints: 'middle of the angle' }),
      finer: latticeEffect({ controlPoints: 'middle of the angle', legs: 'along the surface' }),
      wingmesh: effect(alone),
    },
  };
});

/** Even panels along the chord, so the hinge at 70 % is on an edge. Along the span they get narrow at both ends of every part. */
function evenPanels(shape: XflrPlane, name: 'wing' | 'elevator', fineness: number): XflrPlane {
  const change = (surface: XflrWing): XflrWing => ({
    ...surface,
    sections: surface.sections.map((section) => ({
      ...section,
      panels: {
        chordwise: 10 * fineness,
        spanwise: name === 'wing' ? 6 : 8,
        chordSpacing: 'uniform',
        spanSpacing: name === 'wing' ? 'cosine' : 'inverse sine',
      },
    })),
  });
  return name === 'wing' ? { ...shape, wing: change(shape.wing) } : { ...shape, elevator: change(shape.elevator!) };
}

test('XFLR5 makes the controls stronger, because its vortices leave the turned flap', () => {
  for (const { name, coefficient, xflr5, wingmesh, alone } of controls) {
    expect(Math.sign(wingmesh), name).toBe(Math.sign(xflr5));
    expect(xflr5 / wingmesh, name).toBeGreaterThan(1.05);
    expect(alone.straightVortices / alone.finer, name).toBeGreaterThan(1.05);
    // Ailerons are off a little: the gap that opens at their end is not in the model.
    expect(Math.abs(alone.wingmesh / alone.finer - 1), name).toBeLessThan(coefficient === 'CL' ? 0.01 : 0.08);
  }
});

const round = (value: number) => Number(value.toPrecision(6));
const rounded = <T>(data: T): T => JSON.parse(JSON.stringify(data, (_, value: unknown) => (typeof value === 'number' ? round(value) : value))) as T;

test('the numbers for the Validation page are up to date', async () => {
  const data = rounded({
    airplane: {
      name: design.name,
      span: design.wing.span,
      mass: analysis.mass,
      centerOfGravity: analysis.centerOfGravity[0],
      speed: analysis.speed,
      chordwisePanels: plane.wing.sections[0].panels.chordwise,
    },
    points: points.map(({ alpha, xflr5, wingmesh }) => ({ alpha: radToDeg(alpha), xflr5, wingmesh })),
    totals,
    controls,
  });
  await expect(`${JSON.stringify(data, null, 1)}\n`).toMatchFileSnapshot('../ui/validationData.json');
});

const czech = (value: number, digits: number) => value.toFixed(digits).replace('.', ',');
const percent = (actual: number, expected: number) => `${czech(100 * (actual / expected - 1), 1)} %`;
const table = (header: string[], rows: string[][]) =>
  [header, header.map(() => '---'), ...rows].map((cells) => `| ${cells.join(' | ')} |`).join('\n');

test('docs/validation-xflr5.md is up to date', async () => {
  const { xflr5, finer: reference, wingmesh } = totals;
  const mm = (value: number) => `${czech(1000 * value, 1)} mm`;
  const share = (value: number) => `${czech(100 * value, 1)} %`;
  const czechNames = ['Výškovka 20° dolů (ΔCL)', 'Výškovka 20° nahoru (ΔCL)', 'Křidélka 15° doprava (Cl)'];
  const text = `<!-- Generated by src/core/xflr5Compare.test.ts. Update with: npm test -- -u -->

# Srovnání s XFLR5

Skutečné letadlo „${design.name}“ z projektu XFLR5: rozpětí ${czech(1000 * design.wing.span, 0)} mm, ${czech(1000 * analysis.mass, 0)} g, těžiště ${czech(1000 * analysis.centerOfGravity[0], 0)} mm, ${czech(analysis.speed, 0)} m/s, metoda VLM1 bez tření. Vysvětlení je ve [validation.md](validation.md). Je to srovnání dvou výpočtů, ne výpočtu s letem.

## Souhrn

Jemnější výpočet je metoda XFLR5 napsaná znovu, s lícujícími pásy křídla a ocasu, víry vedenými po ploše a extrapolací na nekonečně jemnou síť. S Wingmeshem má společné jen řešení soustavy rovnic.

${table(
  ['Veličina', 'XFLR5', 'Jemnější výpočet', 'Wingmesh', 'Wingmesh proti XFLR5'],
  [
    ['Sklon vztlaku na stupeň', czech(xflr5.slope, 5), czech(reference.slope, 5), czech(wingmesh.slope, 5), percent(wingmesh.slope, xflr5.slope)],
    ['CL při 0°', czech(xflr5.CL, 4), czech(reference.CL, 4), czech(wingmesh.CL, 4), percent(wingmesh.CL, xflr5.CL)],
    ['Cm při 0°', czech(xflr5.Cm, 4), czech(reference.Cm, 4), czech(wingmesh.Cm, 4), czech(wingmesh.Cm - xflr5.Cm, 4)],
    ['Neutrální bod', mm(xflr5.neutralPoint), mm(reference.neutralPoint), mm(wingmesh.neutralPoint), mm(wingmesh.neutralPoint - xflr5.neutralPoint)],
    ['Zásoba stability', share(xflr5.staticMargin), share(reference.staticMargin), share(wingmesh.staticMargin), `${czech(100 * (wingmesh.staticMargin - xflr5.staticMargin), 1)} bodu`],
  ],
)}

Ze sklonu vztlaku jde rozdíl ${czech(xflr5.slope, 5)} → ${czech(onlyFinerMesh.slope, 5)} na vrub sítě XFLR5 (málo pásů po rozpětí) a ${czech(onlyFinerMesh.slope, 5)} → ${czech(reference.slope, 5)} na vrub vírů, které z prohnutého křídla odcházejí rovně dozadu.

## Všechny úhly

${table(
  ['Úhel', 'CL XFLR5', 'CL Wingmesh', 'Rozdíl', 'CDi XFLR5', 'CDi Wingmesh', 'Cm XFLR5', 'Cm Wingmesh'],
  points.map(({ alpha, xflr5: theirs, wingmesh: ours }) => [
    `${czech(radToDeg(alpha) + 0, 0).replace(/^-0$/, '0')}°`,
    czech(theirs.CL, 4),
    czech(ours.CL, 4),
    czech(ours.CL - theirs.CL, 4),
    czech(theirs.CDi, 5),
    czech(ours.CDi, 5),
    czech(theirs.Cm, 4),
    czech(ours.Cm, 4),
  ]),
)}

## Kormidla

Starší letadlo s klapkami ze stejné doby, úhel náběhu 0°, změna proti neutrálu. V XFLR5 má každá výchylka vlastní ohnutý profil.

${table(
  ['Kormidlo', 'XFLR5', 'Wingmesh', 'Rozdíl'],
  controls.map((one, i) => [czechNames[i], czech(one.xflr5, 4), czech(one.wingmesh, 4), percent(one.wingmesh, one.xflr5)]),
)}

Stejná plocha samotná, aby do výškovky netrefovaly víry křídla:

${table(
  ['Kormidlo', 'Víry rovně dozadu (XFLR5)', 'Víry po ploše', 'Wingmesh', 'Wingmesh proti vírům po ploše'],
  controls.map(({ alone }, i) => [
    czechNames[i],
    czech(alone.straightVortices, 4),
    czech(alone.finer, 4),
    czech(alone.wingmesh, 4),
    percent(alone.wingmesh, alone.finer),
  ]),
)}
`;
  await expect(text).toMatchFileSnapshot('../../docs/validation-xflr5.md');
});
