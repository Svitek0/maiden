import { describe, expect, test } from 'vitest';
import { AIR_DENSITY, GRAVITY, reynoldsNumber } from './air.ts';
import { type AirfoilId, meanLineOf, polarAt, stallPoint } from './airfoils.ts';
import type { Design } from './design.ts';
import { toAirplane } from './designModel.ts';
import { spanLoad, totalLift } from './flow.ts';
import { magnitude } from './eigen.ts';
import { solveSection, slopesFor, thinAirfoil } from './meanLine.ts';
import type { ModeName } from './modes.ts';
import { analyze, type Angles, EDITOR_MESH } from './performance.ts';
import { aerobat, flyingWing, glider, templates, trainer } from './templates.ts';
import { degToRad, radToDeg } from './units.ts';
import { createVlm, evaluateVlm, withSlopes } from './vlm.ts';

const maxLift = (id: AirfoilId, reynolds: number) => stallPoint(id, reynolds).cl;
const at = (alpha: number) => ({ speed: 1, alpha, beta: 0, p: 0, q: 0, r: 0 });
const relativeError = (actual: number, expected: number) => Math.abs(actual / expected - 1);

function flying(design: Design, options = {}) {
  const { balance } = analyze(design, options);
  if (balance.kind !== 'flies') throw new Error(`${design.name} ${balance.kind}`);
  return balance;
}
const withBattery = (design: Design, shift: number): Design => ({
  ...design,
  parts: design.parts.map((part) => {
    const [x, y, z] = part.position;
    return part.kind === 'battery' ? { ...part, position: [x + shift, y, z] } : part;
  }),
});

describe('bending the panels', () => {
  test('gives the same airplane as building it that way', () => {
    const turned = { ...trainer, wing: { ...trainer.wing, incidence: trainer.wing.incidence - 0.02 } };
    const mesh = { spanwise: 8, chordwise: 4 };
    const model = createVlm(toAirplane(trainer), mesh);
    const isWing = (panel: number) => model.mesh.surfaceOfStrip[Math.floor(panel / mesh.chordwise)] === 0;
    const bent = withSlopes(model, Float64Array.from({ length: model.mesh.count }, (_, i) => (isWing(i) ? 0.02 : 0)));
    const built = createVlm(toAirplane(turned), mesh);
    const [a, b] = [bent, built].map((airplane) => evaluateVlm(airplane, at(0.05), [0.08, 0, 0]));
    expect(relativeError(a.CL, b.CL)).toBeLessThan(0.002);
    expect(Math.abs(a.Cm - b.Cm)).toBeLessThan(0.001);
  });

  test('slopes have the zero lift angle and moment they were asked for', () => {
    const { zeroLiftAngle, moment } = solveSection(slopesFor(4)(-0.03, 0.02));
    expect(zeroLiftAngle).toBeCloseTo(-0.03, 12);
    expect(moment).toBeCloseTo(0.02, 12);
  });
});

describe('highest lift', () => {
  test('is the peak before the stall, not the plate far behind it', () => {
    // NACA 0009 has 0.84 at 20 degrees, stalled.
    expect(maxLift('naca0009', 60e3)).toBeCloseTo(0.77, 1);
    expect(maxLift('naca0009', 60e3)).toBeLessThan(0.8);
    expect(radToDeg(stallPoint('naca0009', 60e3).alpha)).toBeCloseTo(8, 9);
    // A ripple of 3 % at 9 degrees is not the stall of NACA 4412.
    expect(maxLift('naca4412', 100e3)).toBeCloseTo(1.44, 2);
    // Clark Y has slightly negative lift at 0 degrees here. The search must not end there.
    expect(maxLift('clarky', 40e3)).toBeCloseTo(0.84, 2);
  });

  test('changes smoothly with the Reynolds number', () => {
    let last = maxLift('clarky', 30e3);
    for (let reynolds = 31e3; reynolds < 500e3; reynolds *= 1.01) {
      const next = maxLift('clarky', reynolds);
      expect(Math.abs(next - last)).toBeLessThan(0.03);
      last = next;
    }
  });
});

describe('balanced flight', () => {
  test('the lift carries the weight and nothing pitches the airplane', () => {
    const { speed, CL, alpha } = flying(aerobat, { airfoils: 'mean-line' });
    const { mass, centerOfGravity } = analyze(aerobat);
    const airplane = toAirplane(aerobat);
    const lift = 0.5 * AIR_DENSITY * speed ** 2 * airplane.reference.area * CL;
    expect(lift).toBeCloseTo(mass * GRAVITY, 9);
    const model = createVlm(airplane, { spanwise: 12, chordwise: 4 });
    const flown = evaluateVlm(model, at(alpha), centerOfGravity);
    expect(flown.Cm).toBeCloseTo(0, 8);
    expect(flown.CL).toBeCloseTo(CL, 8);
  });

  test('a very slender wing flies like its airfoil', () => {
    // Almost no induced flow, so lift and moment must come straight from the polar.
    const chord = 0.15;
    const wing: Design = {
      ...flyingWing,
      fin: null,
      elevatorNeutral: 0,
      wing: {
        ...flyingWing.wing,
        ...{ span: 6, rootChord: chord, tipChord: chord, sweep: 0, dihedral: 0, twist: 0, incidence: 0 },
        ...{ airfoil: 'e186', arealDensity: 0, aileron: null },
      },
      parts: [{ name: 'Mass', kind: 'other', mass: 2, position: [0.03, 0, 0], size: [0, 0, 0] }],
      fuselage: { ...flyingWing.fuselage, mass: 0 },
    };
    const { CL, alpha, reynolds } = flying(wing);
    const { cm } = polarAt('e186', alpha, reynolds);
    // Moment about the CG, 0.05 of the chord ahead of the quarter chord: cm - 0.05 cl = 0
    expect(CL).toBeCloseTo(cm / 0.05, 1);
    const ideal = 2 * Math.PI * (alpha - thinAirfoil(meanLineOf('e186')).zeroLiftAngle);
    const { cl } = polarAt('e186', alpha, reynolds);
    // Aspect ratio 40 still loses about 5 % of the lift.
    expect(CL / cl).toBeGreaterThan(0.85);
    expect(CL / cl).toBeLessThan(1);
    expect(Math.abs(ideal - cl)).toBeGreaterThan(0.1); // the correction really had something to do
  });

  test('raised elevons slow the flying wing down', () => {
    const speeds = [-2, -4, -6].map((angle) => flying({ ...flyingWing, elevatorNeutral: degToRad(angle) }).speed);
    expect(speeds[0]).toBeGreaterThan(speeds[1] + 1);
    expect(speeds[1]).toBeGreaterThan(speeds[2] + 1);
  });

  test('says why there is none', () => {
    expect(analyze({ ...flyingWing, elevatorNeutral: degToRad(5) }).balance).toEqual({ kind: 'dives' });
    for (const angle of [-8, -10, -15]) {
      expect(analyze({ ...trainer, elevatorNeutral: degToRad(angle) }).balance).toEqual({ kind: 'stalls' });
    }
    expect(analyze(withBattery(trainer, 0.3)).balance).toEqual({ kind: 'unstable' });
  });

  test('the cruise elevator balances the airplane at the cruise lift', () => {
    for (const design of templates) {
      const elevatorNeutral = analyze(design).cruiseElevator!;
      expect(flying({ ...design, elevatorNeutral }).CL, design.name).toBeCloseTo(0.4, 1);
    }
  });

  test('changes smoothly while the battery moves', () => {
    for (const design of [trainer, glider, flyingWing]) {
      const speeds = Array.from({ length: 11 }, (_, i) => flying(withBattery(design, (i - 5) / 1000)).speed);
      for (let i = 1; i < speeds.length; i++) expect(Math.abs(speeds[i] - speeds[i - 1])).toBeLessThan(0.2);
    }
  });
});

describe('stall', () => {
  test('happens when the first strip reaches the highest lift of its airfoil', () => {
    // A rectangular wing alone carries the most lift per chord in the middle.
    const wing = { ...trainer.wing, tipChord: 0.22, twist: 0, dihedral: 0, aileron: null };
    const { stall } = analyze({ ...trainer, wing, tail: null, fin: null });
    expect(stall.position).toBeLessThan(0.1);
    const limit = maxLift('clarky', reynoldsNumber(stall.speed, 0.22));
    // Between the elliptic load, pi / 4, and the lifting line of this wing, 0.877.
    expect(stall.CL / limit).toBeGreaterThan(0.79);
    expect(stall.CL / limit).toBeLessThan(0.877);
  });

  test('the elevator stays at its stop when it cannot balance the airplane', () => {
    // A tail right above the wing has no lever arm. Without the stop the balance would ask for
    // hundreds of degrees and the lift would jump between 0.4 and 1.0.
    const lift = [0.02, 0.015, 0.01, 0.005].map(
      (x) => analyze({ ...trainer, tail: { ...trainer.tail!, x, z: 0.1 } }).stall.CL,
    );
    expect(Math.max(...lift) - Math.min(...lift)).toBeLessThan(0.05);
  });

  test('washout moves it to the middle of the wing', () => {
    const position = (twist: number) => analyze({ ...aerobat, wing: { ...aerobat.wing, twist } }).stall.position;
    expect(position(degToRad(3))).toBeGreaterThan(position(0));
    expect(position(degToRad(-5))).toBeLessThan(position(0));
  });

  test('twice the speed for four times the mass, except for the Reynolds number', () => {
    const heavier = (design: Design, factor: number): Design => ({
      ...design,
      parts: [...design.parts, { ...design.parts[0], kind: 'other', mass: factor }],
    });
    const [light, heavy] = [trainer, heavier(trainer, 2)].map((design) => analyze(design));
    const expected = Math.sqrt((heavy.mass / light.mass) * (light.stall.CL / heavy.stall.CL));
    expect(heavy.stall.speed / light.stall.speed).toBeCloseTo(expected, 3);
    expect(heavy.stall.reynolds).toBeGreaterThan(light.stall.reynolds);
  });
});

describe('surfaces close to each other', () => {
  test('fins that reach below the wing change the neutral point smoothly', () => {
    // At some of these heights a control point of the fin used to lie on a vortex of the wing tip,
    // and the neutral point moved by almost 200 mm.
    const points = Array.from({ length: 21 }, (_, i) => {
      const fin = { ...flyingWing.fin!, z: -0.002 * i };
      return analyze({ ...flyingWing, fin }).neutralPoint;
    });
    for (let i = 1; i < points.length; i++) expect(Math.abs(points[i] - points[i - 1])).toBeLessThan(0.007);
  });

  test('a finer mesh agrees about them', () => {
    const design = { ...flyingWing, fin: { ...flyingWing.fin!, z: -0.006 } };
    const fine = analyze(design, { mesh: { spanwise: 24, chordwise: 8 } });
    expect(Math.abs(analyze(design).neutralPoint - fine.neutralPoint)).toBeLessThan(0.003);
  });

  test('a tail inside the wing is refused', () => {
    expect(() => analyze({ ...trainer, tail: { ...trainer.tail!, x: 0.05, z: 0 } })).toThrow('inside the wing');
  });
});

describe('shown flight', () => {
  test.each(templates.map((design) => [design.name, design] as const))(
    '%s: the wing and the tail together carry the weight',
    (_, design) => {
      const { flight, mass, balance } = analyze(design);
      const surfaces = design.tail ? [0, 1] : [0];
      const lift = surfaces.reduce((sum, i) => sum + totalLift(spanLoad(flight, i, flight.speed)), 0);
      expect(relativeError(lift, mass * GRAVITY)).toBeLessThan(0.02);
      expect(flight.isReleased).toBe(true);
      expect(balance).toMatchObject({ kind: 'flies', speed: flight.speed });
    },
  );

  test('is flight at CL 0.4 when the airplane does not fly by itself', () => {
    const parts = trainer.parts.map((part) =>
      part.kind === 'battery' ? { ...part, position: [0.3, 0, 0] as const } : part,
    );
    const { flight, balance } = analyze({ ...trainer, parts });
    expect(balance.kind).toBe('unstable');
    expect(flight.isReleased).toBe(false);
    expect(flight.CL).toBeCloseTo(0.4, 3);
  });
});

describe('airplane held at given angles', () => {
  const held = (design: Design, change: Partial<Angles> = {}) => {
    const { alpha, elevator } = analyze(design).flight;
    const { trial, flight } = analyze(design, { angles: { alpha, elevator, aileron: 0, ...change } });
    return { ...trial!, speed: flight.speed };
  };

  test.each(templates.map((design) => [design.name, design] as const))(
    '%s: at the angles of the level flight it is the level flight',
    (_, design) => {
      const { flight } = analyze(design);
      const { CL, Cl, Cm, stalledShare } = held(design);
      expect(relativeError(CL, flight.CL)).toBeLessThan(0.002);
      expect(Math.abs(Cm)).toBeLessThan(0.001);
      expect(Math.abs(Cl)).toBeLessThan(1e-9);
      expect(stalledShare).toBe(0);
    },
  );

  test('elevator up pushes the tail down and the nose up, elevator down the other way', () => {
    const tailLift = (elevator: number) => {
      const trial = held(trainer, { elevator: degToRad(elevator) });
      return { Cm: trial.Cm, wing: totalLift(spanLoad(trial, 0, 1)), tail: totalLift(spanLoad(trial, 1, 1)) };
    };
    const [up, middle, down] = [-10, 0, 10].map(tailLift);
    expect(up.Cm).toBeGreaterThan(0.1);
    expect(down.Cm).toBeLessThan(-0.1);
    expect(up.tail).toBeLessThan(middle.tail);
    expect(middle.tail).toBeLessThan(down.tail);
    // The wing hardly notices.
    expect(relativeError(up.wing, down.wing)).toBeLessThan(0.1);
  });

  test('ailerons to the right roll right: less lift on the right wing, more on the left', () => {
    const right = held(trainer, { aileron: degToRad(10) });
    expect(right.Cl).toBeGreaterThan(0.02);
    const { y, width, load } = spanLoad(right, 0, 1);
    const half = (side: number) => load.reduce((sum, l, i) => sum + (y[i] * side > 0 ? l * width[i] : 0), 0);
    expect(half(1)).toBeLessThan(half(-1));

    const left = held(trainer, { aileron: degToRad(-10) });
    expect(left.Cl).toBeCloseTo(-right.Cl, 9);
    expect(left.CL).toBeCloseTo(right.CL, 9);
    const mirrored = spanLoad(left, 0, 1).load.reverse();
    load.forEach((value, i) => expect(mirrored[i]).toBeCloseTo(value, 9));
  });

  test('says how much of the wing is past the stall, also upside down', () => {
    const shares = [-15, 0, 10, 18].map((alpha) => held(trainer, { alpha: degToRad(alpha) }).stalledShare);
    expect(shares[0]).toBeGreaterThan(0.2);
    expect(shares.slice(1, 3)).toEqual([0, 0]);
    expect(shares[3]).toBeGreaterThan(0.2);
    expect(Math.max(...shares)).toBeLessThanOrEqual(1);
  });

  test('controls the airplane does not have change nothing', () => {
    const design = { ...flyingWing, wing: { ...flyingWing.wing, aileron: null } };
    const [none, all] = [0, 0.2].map((angle) => held(design, { elevator: angle, aileron: angle }));
    expect(all.CL).toBe(none.CL);
    expect(all.Cl).toBe(none.Cl);
  });
});

describe('dynamics', () => {
  const find = (design: Design, name: ModeName) => {
    const mode = analyze(design).dynamics!.modes.find((mode) => mode.name === name);
    if (!mode) throw new Error(`${design.name} has no ${name}`);
    return mode;
  };

  test.each(templates.map((design) => [design.name, design] as const))('%s has the five classic modes', (_, design) => {
    const { dynamics, balance } = analyze(design);
    expect(dynamics!.modes.map(({ name }) => name)).toEqual(['Short period', 'Phugoid', 'Roll', 'Dutch roll', 'Spiral']);
    expect(balance).toMatchObject({ kind: 'flies', speed: dynamics!.speed });
    expect(dynamics!.isReleased).toBe(true);
    // Clean models without a landing gear. The glider has to be the best.
    expect(dynamics!.glideRatio).toBeGreaterThan(8);
    expect(dynamics!.glideRatio).toBeLessThan(analyze(glider).dynamics!.glideRatio + 1e-9);
  });

  test.each(templates.map((design) => [design.name, design] as const))('%s: damping adds up', (_, design) => {
    // The sum of the eigenvalues is the sum of the diagonal of the matrix, which is short enough
    // to write by hand: all the damping there is.
    const { dynamics, balance, mass, inertia, centerOfGravity } = analyze(design);
    if (balance.kind !== 'flies') throw new Error(`${design.name} ${balance.kind}`);
    const { speed, modes, glideRatio } = dynamics!;
    const model = createVlm(toAirplane(design), EDITOR_MESH);
    const { area, chord, span } = model.reference;
    const steady = { ...at(balance.alpha), speed };
    const derivative = (by: 'alpha' | 'beta' | 'p' | 'q' | 'r', of: 'CL' | 'CY' | 'Cl' | 'Cm' | 'Cn') => {
      const [above, below] = [1e-3, -1e-3].map(
        (step) =>
          evaluateVlm(model, { ...steady, [by]: steady[by] + step }, centerOfGravity, { elevator: design.elevatorNeutral })[of],
      );
      return (above - below) / 2e-3;
    };
    const force = (AIR_DENSITY / 2) * speed ** 2 * area;
    const CD = balance.CL / glideRatio;
    const { xx, yy, zz, xz } = inertia;
    const symmetric =
      -(force / mass / speed) * (3 * CD + derivative('alpha', 'CL')) + (force * chord * derivative('q', 'Cm')) / yy;
    const lateral =
      (force / mass / speed) * (derivative('beta', 'CY') - CD) +
      ((force * span) / (xx * zz - xz ** 2)) *
        (zz * derivative('p', 'Cl') + xz * (derivative('p', 'Cn') + derivative('r', 'Cl')) + xx * derivative('r', 'Cn'));

    const sum = (names: ModeName[]) =>
      modes
        .filter(({ name }) => names.includes(name))
        .reduce((total, { value }) => total + value.re * (value.im === 0 ? 1 : 2), 0);
    expect(relativeError(sum(['Short period', 'Phugoid']), symmetric)).toBeLessThan(0.01);
    expect(relativeError(sum(['Roll', 'Dutch roll', 'Spiral']), lateral)).toBeLessThan(0.01);
  });

  test('friction calms the phugoid as Lanchester says', () => {
    // A thicker fuselage of the same mass changes nothing but friction.
    const { fuselage } = aerobat;
    const thick = { ...aerobat, fuselage: { ...fuselage, width: 2 * fuselage.width, height: 2 * fuselage.height } };
    const [before, after] = [aerobat, thick].map((design) => analyze(design).dynamics!);
    const [less, more] = [aerobat, thick].map((design) => find(design, 'Phugoid').value.re);
    const expected = (-GRAVITY / before.speed) * (1 / after.glideRatio - 1 / before.glideRatio);
    expect(relativeError(more - less, expected)).toBeLessThan(0.05);
  });

  test('the battery moved aft makes the nose lazier and in the end unstable', () => {
    const [front, middle] = [0, 0.05].map((shift) => magnitude(find(withBattery(trainer, shift), 'Short period').value));
    expect(middle).toBeLessThan(front);
    const aft = analyze(withBattery(trainer, 0.25));
    expect(aft.staticMargin).toBeLessThan(0);
    expect(aft.dynamics!.modes[0].name).toBe('Pitch divergence');
    expect(aft.dynamics!.isReleased).toBe(false);
  });

  test('a bigger fin swings faster, more dihedral calms the spiral', () => {
    const { fin, wing } = trainer;
    const bigger = { ...trainer, fin: { ...fin!, height: 1.4 * fin!.height } };
    expect(magnitude(find(bigger, 'Dutch roll').value)).toBeGreaterThan(magnitude(find(trainer, 'Dutch roll').value));
    const bent = { ...trainer, wing: { ...wing, dihedral: degToRad(12) } };
    expect(find(trainer, 'Spiral').value.re).toBeGreaterThan(0);
    expect(find(bent, 'Spiral').value.re).toBeLessThan(0);
  });

  test('there are none for an airplane that nothing can balance', () => {
    const wing = { ...flyingWing.wing, aileron: null };
    const parts = withBattery(flyingWing, 0.2).parts;
    expect(analyze({ ...flyingWing, wing, parts }).dynamics).toBeNull();
  });

  test('a single point mass has no motions to show', () => {
    const weightless = { ...trainer, fuselage: { ...trainer.fuselage, mass: 0 }, fin: null, tail: { ...trainer.tail!, arealDensity: 0 } };
    const parts = [{ name: 'Mass', kind: 'other' as const, mass: 0.7, position: [0.08, 0, 0] as const, size: [0, 0, 0] as const }];
    const point = analyze({ ...weightless, wing: { ...trainer.wing, arealDensity: 0 }, parts });
    expect(point.dynamics!.modes).toEqual([]);
  });

  test('changes smoothly while the battery moves', () => {
    const values = Array.from({ length: 41 }, (_, i) => find(withBattery(trainer, i / 1000), 'Phugoid').value.im);
    for (let i = 2; i < values.length; i++) {
      expect(Math.abs(values[i] - 2 * values[i - 1] + values[i - 2])).toBeLessThan(0.002);
    }
  });
});
