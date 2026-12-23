import { describe, expect, test } from 'vitest';
import { GRAVITY } from './air.ts';
import { geometryToBody } from './axes.ts';
import type { Design } from './design.ts';
import { toComponents } from './designModel.ts';
import { eigen } from './eigen.ts';
import { type ContactPoint, contactPoints, groundContact, type Motion } from './ground.ts';
import { type MassProperties, massProperties } from './mass.ts';
import { fromAngles, rotate, toAngles, turned, unrotate } from './quaternion.ts';
import { accelerations } from './rigidBody.ts';
import { aerobat, flyingWing, glider, templates, trainer } from './templates.ts';
import { degToRad } from './units.ts';
import { add, cross, dot, norm, scale, sub, type Vec3 } from './vec3.ts';

/** The step of flight.ts. */
const STEP = 1 / 480;
const FRICTION = 0.45;

interface Plane {
  name: string;
  points: ContactPoint[];
  body: MassProperties;
}
const planeOf = (design: Design): Plane => ({
  name: design.name,
  points: contactPoints(design),
  body: massProperties(toComponents(design)),
});

/** The same shape with all lengths times `size` and the given total mass. */
function resized(name: string, design: Design, size: number, mass: number): Design {
  const heavier = mass / massProperties(toComponents(design)).mass;
  const panel = <T extends { rootChord: number; tipChord: number; arealDensity: number }>(surface: T): T => ({
    ...surface,
    rootChord: surface.rootChord * size,
    tipChord: surface.tipChord * size,
    arealDensity: (surface.arealDensity * heavier) / size ** 2,
  });
  const { wing, tail, fin, fuselage, parts } = design;
  return {
    ...design,
    name,
    wing: { ...panel(wing), span: wing.span * size },
    tail: tail && { ...panel(tail), x: tail.x * size, z: tail.z * size, span: tail.span * size },
    fin: fin && { ...panel(fin), x: fin.x * size, z: fin.z * size, height: fin.height * size },
    fuselage: {
      x: fuselage.x * size,
      z: fuselage.z * size,
      length: fuselage.length * size,
      width: fuselage.width * size,
      height: fuselage.height * size,
      mass: fuselage.mass * heavier,
    },
    parts: parts.map((part) => ({
      ...part,
      mass: part.mass * heavier,
      position: scale(part.position, size),
      size: scale(part.size, size),
    })),
  };
}
const light = resized('Indoor trainer, 50 g', trainer, 0.35, 0.05);
const heavy = resized('Big glider, 5 kg', glider, 1.6, 5);
const planes = [...templates, light, heavy].map(planeOf);

const contactOf = ({ points, body }: Plane, motion: Motion) =>
  groundContact(points, body.centerOfGravity, body.mass, motion);

const depthsOf = ({ points, body }: Plane, { position, attitude }: Motion): number[] =>
  points.map((point) => position[2] + rotate(attitude, geometryToBody(sub(point.position, body.centerOfGravity)))[2]);

const touchingPoints = (plane: Plane, motion: Motion): string[] =>
  depthsOf(plane, motion).flatMap((depth, i) => (depth > 0 ? [plane.points[i].name] : []));

/** The airplane with its lowest point at this height. Angles in degrees, velocity in earth axes. */
function placed(plane: Plane, height: number, { roll = 0, pitch = 0 } = {}, velocity: Vec3 = [0, 0, 0]): Motion {
  const attitude = fromAngles({ roll: degToRad(roll), pitch: degToRad(pitch), yaw: 0 });
  const motion: Motion = { position: [0, 0, 0], velocity: unrotate(attitude, velocity), rates: [0, 0, 0], attitude };
  return { ...motion, position: [0, 0, -height - Math.max(...depthsOf(plane, motion))] };
}

const changeOf = (plane: Plane, motion: Motion) =>
  accelerations(plane.body, motion, unrotate(motion.attitude, [0, 0, 1]), contactOf(plane, motion).loads);

/** The midpoint method, the same as in flight.ts but without air. */
function step(plane: Plane, start: Motion, dt: number): Motion {
  const advance = (at: Motion, time: number): Motion => {
    const change = changeOf(plane, at);
    return {
      position: add(start.position, scale(rotate(at.attitude, at.velocity), time)),
      velocity: add(start.velocity, scale(change.velocity, time)),
      attitude: turned(start.attitude, at.rates, time),
      rates: add(start.rates, scale(change.rates, time)),
    };
  };
  return advance(advance(start, dt / 2), dt);
}

function simulate(plane: Plane, start: Motion, time: number, dt = STEP, watch?: (motion: Motion) => void): Motion {
  let motion = start;
  for (let i = 0; i < Math.round(time / dt); i++) {
    motion = step(plane, motion, dt);
    watch?.(motion);
  }
  return motion;
}

/** Force of the ground straight up, in multiples of the weight. */
const support = (plane: Plane, motion: Motion): number =>
  -rotate(motion.attitude, contactOf(plane, motion).loads.force)[2] / (plane.body.mass * GRAVITY);

/** Force of a point per depth, measured by pressing it 1 mm into the ground. */
const stiffnessOf = (mass: number): number =>
  -groundContact([{ name: 'Point', position: [0, 0, 0] }], [0, 0, 0], mass, at(0.001)).loads.force[2] / 0.001;

/** Level, with the CG this deep under the ground. */
function at(depth: number, velocity: Vec3 = [0, 0, 0]): Motion {
  return { position: [0, 0, depth], velocity, rates: [0, 0, 0], attitude: [1, 0, 0, 0] };
}

const motionEnergy = ({ body }: Plane, { velocity, rates }: Motion): number => {
  const { xx, yy, zz, xy, xz, yz } = body.inertia;
  const [p, q, r] = rates;
  const spin = (xx * p * p + yy * q * q + zz * r * r) / 2 - xy * p * q - xz * p * r - yz * q * r;
  return (body.mass * dot(velocity, velocity)) / 2 + spin;
};
/** Motion, height and the bent grass. */
const energyOf = (plane: Plane, motion: Motion): number => {
  const grass = depthsOf(plane, motion).reduce((sum, depth) => sum + Math.max(0, depth) ** 2, 0);
  return (
    motionEnergy(plane, motion) - plane.body.mass * GRAVITY * motion.position[2] + (stiffnessOf(plane.body.mass) * grass) / 2
  );
};

const random = (() => {
  let seed = 7;
  return (size: number) => {
    seed = (seed * 48271) % 2147483647;
    return size * ((2 * seed) / 2147483647 - 1);
  };
})();

describe('contact points', () => {
  const positionOf = (design: Design, name: string) => contactPoints(design).find((point) => point.name === name)?.position;
  const near = (actual: Vec3 | undefined, expected: Vec3) =>
    expected.forEach((value, axis) => expect(actual?.[axis]).toBeCloseTo(value, 6));

  test.each([...templates, light, heavy])('$name has a few of them, the same on both sides', (design) => {
    const points = contactPoints(design);
    expect(points.length).toBeGreaterThanOrEqual(10);
    expect(points.length).toBeLessThanOrEqual(16);
    expect(new Set(points.map(({ name }) => name)).size).toBe(points.length);
    for (const { position: [x, y, z] } of points) {
      expect(points.some(({ position }) => norm(sub(position, [x, -y, z])) < 1e-12)).toBe(true);
    }
  });

  test('the belly and the fin of the trainer are where the design says', () => {
    // Center line at -50 mm, 95 mm high. The nose is at -230 mm and the fuselage 1060 mm long.
    near(positionOf(trainer, 'Belly, front left'), [-0.23 + 0.12 * 1.06, -0.032, -0.0975]);
    near(positionOf(trainer, 'Nose'), [-0.23, 0, -0.05]);
    near(positionOf(trainer, 'Vertical tail, tip back'), [0.68 + 0.19 * Math.tan(degToRad(20)) + 0.09, 0, 0.17]);
  });

  test('wing tips follow the sweep, the dihedral and the twist', () => {
    const [x, z] = [0.6 * Math.tan(degToRad(25)), 0.6 * Math.tan(degToRad(1))];
    near(positionOf(flyingWing, 'Wing, right tip front'), [x, 0.6, z]);
    // Washout of 4 degrees: the nose of the tip goes down, so its trailing edge is higher.
    const twist = degToRad(4);
    near(positionOf(flyingWing, 'Wing, left tip back'), [x + 0.17 * Math.cos(twist), -0.6, z + 0.17 * Math.sin(twist)]);
    near(positionOf(flyingWing, 'Vertical tail, right tip back'), [
      x + 0.02 + 0.15 * Math.tan(degToRad(30)) + 0.09,
      0.6,
      z + 0.15,
    ]);
  });

  test('the motor counts only when it sticks out', () => {
    // 45 mm long, 35 mm high, center at -235 and -45 mm. The nose is at -230 mm.
    near(positionOf(trainer, 'Motor and propeller'), [-0.2575, 0, -0.0625]);
    near(positionOf(flyingWing, 'Motor and propeller'), [0.3325, 0, -0.015]); // it pushes from the back
    const inside = trainer.parts.map((part) => (part.kind === 'motor' ? { ...part, position: [-0.1, 0, -0.05] as Vec3 } : part));
    expect(positionOf({ ...trainer, parts: inside }, 'Motor and propeller')).toBeUndefined();
  });

  test('what hangs below the fuselage counts too', () => {
    const pod = { ...trainer, fuselage: { ...trainer.fuselage, z: 0.1 } };
    near(positionOf(pod, 'Wing, root front'), [0, 0, 0]);
    expect(positionOf(trainer, 'Wing, root front')).toBeUndefined();
    const winglets = { ...flyingWing, fin: { ...flyingWing.fin!, z: -0.05 } };
    expect(positionOf(winglets, 'Vertical tail, left root front')![2]).toBeCloseTo(0.6 * Math.tan(degToRad(1)) - 0.05, 9);
  });
});

describe('force of the ground', () => {
  /** One point of a 1 kg airplane with the CG at the origin, geometry axes. */
  const press = (position: Vec3, motion: Motion) => groundContact([{ name: 'Point', position }], [0, 0, 0], 1, motion);
  // Three points carry the weight at 7 mm, so one gives a third of it.
  const third = GRAVITY / 3;

  test.each(planes)('$name feels nothing at 2 m', (plane) => {
    const motion = { ...placed(plane, 2, { roll: 30, pitch: -20 }, [12, 1, 3]), rates: [1, 2, 3] as Vec3 };
    expect(contactOf(plane, motion)).toEqual({ loads: { force: [0, 0, 0], moment: [0, 0, 0] }, touching: false, impact: 0 });
  });

  test('a left wing tip in the ground rolls the airplane to the right', () => {
    // Body axes: the tip is at y = -0.7 and the force is N up, which is -z. Moment x = y Fz = 0.7 N.
    const { loads, touching } = press([0, -0.7, 0], at(0.007));
    expect(touching).toBe(true);
    [0, 0, -third].forEach((value, axis) => expect(loads.force[axis]).toBeCloseTo(value, 9));
    [0.7 * third, 0, 0].forEach((value, axis) => expect(loads.moment[axis]).toBeCloseTo(value, 9));
    // And the whole airplane with its left wing down.
    const plane = planeOf(trainer);
    const tilted = placed(plane, -0.005, { roll: -30 });
    expect(touchingPoints(plane, tilted)).toEqual(expect.arrayContaining(['Wing, left tip back']));
    expect(contactOf(plane, tilted).loads.moment[0]).toBeGreaterThan(0);
  });

  test('a nose in the ground goes up', () => {
    expect(press([-0.3, 0, 0], at(0.007)).loads.moment[1]).toBeCloseTo(0.3 * third, 9);
  });

  test('friction holds back and a belly under the CG pulls the nose down', () => {
    // The point is 0.1 m under the CG and 7 mm deep.
    const { force, moment } = press([0, 0, -0.1], at(-0.093, [50, 0, 0])).loads;
    expect(-force[0] / (FRICTION * third)).toBeCloseTo(1, 3);
    expect(moment[1]).toBeCloseTo(0.1 * force[0], 9);
    expect(moment[1]).toBeLessThan(0);
    // The same speed sideways gives the same force sideways.
    expect(press([0, 0, -0.1], at(-0.093, [0, 50, 0])).loads.force[1]).toBeCloseTo(force[0], 9);
  });

  test('friction grows smoothly from zero and never gets over its limit', () => {
    const drag = (speed: number) => -press([0, 0, 0], at(0.007, [speed, 0, 0])).loads.force[0];
    expect(drag(0)).toBeCloseTo(0, 12);
    expect(drag(2e-5) / drag(1e-5)).toBeCloseTo(2, 6);
    for (let speed = 0.01; speed < 20; speed *= 1.5) {
      expect(drag(speed)).toBeGreaterThan(drag(speed / 1.5));
      expect(drag(speed)).toBeLessThan(FRICTION * third);
    }
  });

  test('grass does not hold the airplane when it goes up', () => {
    const { loads, touching, impact } = press([0, 0, 0], at(0.007, [3, 0, -2]));
    expect(norm(loads.force)).toBe(0);
    expect(touching).toBe(true);
    expect(impact).toBe(0);
  });

  test('impact is the speed of the fastest point into the ground', () => {
    const points = [-0.5, 0.5].map((y): ContactPoint => ({ name: `${y}`, position: [0, y, 0] }));
    // Falls at 1 m/s and rolls right at 2 rad/s, so the right point goes down at 1 + 2 * 0.5.
    const motion = { ...at(0.001, [9, 0, 1]), rates: [2, 0, 0] as Vec3 };
    expect(groundContact(points, [0, 0, 0], 1, motion).impact).toBeCloseTo(2, 12);
  });

  test.each(planes)('$name never gets energy from the ground', (plane) => {
    // Power of the force and the moment plus what goes into the bent grass. No time steps, so it is exact.
    const stiffness = stiffnessOf(plane.body.mass);
    for (let i = 0; i < 300; i++) {
      const start = placed(plane, random(0.1) - 0.1, { roll: random(180), pitch: random(80) });
      const motion: Motion = {
        ...start,
        velocity: [random(10), random(10), random(5)],
        rates: [random(8), random(8), random(8)],
      };
      const down = unrotate(motion.attitude, [0, 0, 1]);
      const intoGrass = depthsOf(plane, motion).reduce((sum, depth, k) => {
        const arm = geometryToBody(sub(plane.points[k].position, plane.body.centerOfGravity));
        return sum + stiffness * Math.max(0, depth) * dot(down, add(motion.velocity, cross(motion.rates, arm)));
      }, 0);
      const { force, moment } = contactOf(plane, motion).loads;
      const power = dot(force, motion.velocity) + dot(moment, motion.rates) + intoGrass;
      expect(power).toBeLessThanOrEqual(1e-9 * Math.abs(intoGrass));
    }
  });
});

describe('stability of the time step', () => {
  test.each(planes)('$name stays under half of the limit with all points in the ground', (plane) => {
    // How the damping slows the motion down: change of the accelerations with velocity and rates.
    // One step multiplies such a motion by 1 - z + z^2 / 2 with z = slowing * step. That is a decay only for z < 2.
    const deep = placed(plane, -3);
    const small = 1e-6;
    const accelerationAt = (values: number[]) => {
      const [u, v, w, p, q, r] = values;
      const { velocity, rates } = changeOf(plane, { ...deep, velocity: [u, v, w], rates: [p, q, r] });
      return [...velocity, ...rates];
    };
    const columns = [0, 1, 2, 3, 4, 5].map((j) => {
      const [above, below] = [small, -small].map((change) => accelerationAt([0, 1, 2, 3, 4, 5].map((i) => (i === j ? change : 0))));
      return above.map((value, i) => ((value - below[i]) / (2 * small)) * STEP);
    });
    const [fastest] = eigen(columns.map((_, i) => columns.map((column) => column[i])));
    expect(fastest.value.re).toBeLessThan(0);
    expect(-fastest.value.re).toBeLessThan(1);
  });

  test('a wing much lighter than the model counts on still comes to rest', () => {
    const plane = planeOf({ ...aerobat, wing: { ...aerobat.wing, arealDensity: aerobat.wing.arealDensity / 10 } });
    const end = simulate(plane, placed(plane, 0.3, { roll: 20, pitch: 5 }, [8, 0, 0]), 5);
    expect(norm(end.velocity)).toBeLessThan(0.001);
  });
});

describe('landing', () => {
  test.each(planes)('$name dropped flat from 0.3 m comes to rest on the belly', (plane) => {
    let highest = -Infinity;
    let hasTouched = false;
    const end = simulate(plane, placed(plane, 0.3), 4, STEP, (motion) => {
      const height = -Math.max(...depthsOf(plane, motion));
      hasTouched ||= height < 0;
      if (hasTouched) highest = Math.max(highest, height);
    });
    expect(norm(end.velocity)).toBeLessThan(1e-6);
    expect(norm(end.rates)).toBeLessThan(1e-6);
    expect(support(plane, end)).toBeCloseTo(1, 6);
    // The motor of the flying wing pushes from the back and hangs as low as the belly.
    for (const name of touchingPoints(plane, end)) expect(name).toMatch(/^(Belly|Motor)/);
    const sink = Math.max(...depthsOf(plane, end));
    expect(sink).toBeGreaterThan(0.005);
    expect(sink).toBeLessThan(0.01);
    expect(highest).toBeLessThan(0); // it does not leave the grass again
  });

  test.each(planes)('$name slides from 8 m/s as far as friction says', (plane) => {
    const start = simulate(plane, placed(plane, 0), 3);
    const end = simulate(plane, { ...start, velocity: add(start.velocity, unrotate(start.attitude, [8, 0, 0])) }, 4);
    expect(norm(end.velocity)).toBeLessThan(1e-3);
    const distance = end.position[0] - start.position[0];
    // A little more, because the friction fades out in the last centimeters per second.
    expect(distance / (8 ** 2 / (2 * FRICTION * GRAVITY))).toBeCloseTo(1, 2);
    expect(Math.abs(end.position[1])).toBeLessThan(0.01);
  });

  const falls = [
    { fall: 'flat', angles: {} },
    { fall: 'on a wing tip', angles: { roll: 25, pitch: 5 } },
    { fall: 'on the nose', angles: { roll: 5, pitch: -50 } },
    { fall: 'upside down', angles: { roll: 170, pitch: 5 } },
  ];

  test.each(falls)('falling $fall does not bounce like a ball', ({ angles }) => {
    for (const plane of planes) {
      let hasTouched = false;
      let highest = 0;
      simulate(plane, placed(plane, 0.3, angles, [6, 1, 0]), 4, STEP, (motion) => {
        const depth = Math.max(...depthsOf(plane, motion));
        hasTouched ||= depth > 0;
        if (hasTouched) highest = Math.max(highest, -depth);
      });
      expect(hasTouched).toBe(true);
      expect(highest).toBeLessThan(0.2 * 0.3); // a rubber ball gets back to more than half
    }
  });

  test.each(falls)('falling $fall never gains energy', ({ angles }) => {
    for (const plane of planes) {
      const stiffness = stiffnessOf(plane.body.mass);
      const start = placed(plane, 0.3, angles, [6, 1, 0]);
      const first = energyOf(plane, start);
      let energy = first;
      let depths = depthsOf(plane, start);
      simulate(plane, start, 4, STEP, (motion) => {
        const [before, depthsBefore] = [energy, depths];
        [energy, depths] = [energyOf(plane, motion), depthsOf(plane, motion)];
        // A point can come down in the second half of a step, after the last look at the ground.
        // Then the grass is bent already and the force comes one step later.
        const unnoticed = depths.reduce((sum, d, i) => sum + (depthsBefore[i] <= 0 && d > 0 ? (stiffness * d * d) / 2 : 0), 0);
        expect(energy - before - unnoticed).toBeLessThan(1e-5 * first);
      });
    }
  });

  test.each(falls)('falling $fall gives the same result with half the step', ({ angles }) => {
    for (const plane of planes) {
      const start = placed(plane, 0.3, angles, [6, 1, 0]);
      const [whole, half] = [STEP, STEP / 2].map((dt) => simulate(plane, start, 4, dt));
      // Out of more than 4 m of falling, bouncing and sliding.
      expect(norm(sub(whole.position, half.position))).toBeLessThan(0.005);
      const direction = (motion: Motion, axis: Vec3) => rotate(motion.attitude, axis);
      for (const axis of [[1, 0, 0], [0, 1, 0]] as const) {
        expect(norm(sub(direction(whole, axis), direction(half, axis)))).toBeLessThan(degToRad(1));
      }
    }
  });

  /** Lets it settle and then watches it for another 5 s. */
  function expectStill(plane: Plane, start: Motion): Motion {
    const settled = simulate(plane, start, 6);
    const energy = energyOf(plane, settled);
    const end = simulate(plane, settled, 5, STEP, (motion) => {
      expect(energyOf(plane, motion) - energy).toBeLessThan(1e-9 * plane.body.mass);
      expect(norm(sub(motion.position, settled.position))).toBeLessThan(1e-6);
    });
    expect(norm(end.velocity)).toBeLessThan(1e-9);
    expect(support(plane, end)).toBeCloseTo(1, 9);
    return end;
  }

  test.each([...templates, light, heavy])('$name with a heavy left wing lies still on its tip', (design) => {
    const { span, sweep } = design.wing;
    const tip: Vec3 = [(span / 2) * Math.tan(sweep), -span / 2, 0];
    const lump = { name: 'Lump', kind: 'other', mass: 0.1 * planeOf(design).body.mass, position: tip, size: [0, 0, 0] } as const;
    const plane = planeOf({ ...design, parts: [...design.parts, lump] });
    const end = expectStill(plane, placed(plane, 0.05));
    expect(toAngles(end.attitude).roll).toBeLessThan(degToRad(-2));
    expect(touchingPoints(plane, end)).toContain('Wing, left tip front');
    expect(touchingPoints(plane, end)).not.toContain('Wing, right tip front');
  });

  test.each(planes)('$name lies still upside down', (plane) => {
    const end = expectStill(plane, placed(plane, 0.05, { roll: 180 }));
    expect(Math.abs(toAngles(end.attitude).roll)).toBeGreaterThan(degToRad(179));
    for (const name of touchingPoints(plane, end)) expect(name).not.toMatch(/^Belly/);
  });
});
