import { GRAVITY } from './air.ts';
import type { Design, MotorDesign, PartDesign } from './design.ts';
import { degToRad, gPerDm2ToKgPerM2, gToKg, mmToM } from './units.ts';
import type { Vec3 } from './vec3.ts';

// Starting points for the editor. Written in mm, g and degrees like in the user interface.

const mm = mmToM;
const deg = degToRad;
const density = gPerDm2ToKgPerM2;
const part = (
  kind: PartDesign['kind'],
  name: string,
  grams: number,
  position: Vec3,
  size: Vec3 = [23, 12, 25],
): PartDesign => ({
  kind,
  name,
  mass: gToKg(grams),
  position: [mm(position[0]), mm(position[1]), mm(position[2])],
  size: [mm(size[0]), mm(size[1]), mm(size[2])],
});

const motor = (grams: number, topSpeed: number): MotorDesign => ({ thrust: gToKg(grams) * GRAVITY, topSpeed });

export const trainer: Design = {
  name: 'Trainer',
  elevatorNeutral: deg(0),
  wing: {
    span: mm(1400),
    rootChord: mm(220),
    tipChord: mm(200),
    sweep: deg(0),
    dihedral: deg(4),
    incidence: deg(1),
    twist: deg(-1),
    airfoil: 'clarky',
    arealDensity: density(6),
    aileron: { hinge: 0.75, from: 0.55, to: 0.95 },
  },
  tail: {
    x: mm(700),
    z: mm(-20),
    span: mm(500),
    rootChord: mm(130),
    tipChord: mm(110),
    sweep: deg(4),
    incidence: deg(0),
    airfoil: 'naca0009',
    arealDensity: density(4),
    hinge: 0.7,
  },
  fin: {
    place: 'fuselage',
    x: mm(680),
    z: mm(-20),
    height: mm(190),
    rootChord: mm(150),
    tipChord: mm(90),
    sweep: deg(20),
    airfoil: 'naca0009',
    arealDensity: density(4),
    hinge: 0.65,
  },
  fuselage: { x: mm(-230), z: mm(-50), length: mm(1060), width: mm(80), height: mm(95), mass: gToKg(210) },
  motor: motor(600, 20),
  parts: [
    part('battery', 'Battery 3S 2200', 185, [-95, 0, -60], [105, 34, 26]),
    part('motor', 'Motor and propeller', 95, [-235, 0, -45], [45, 35, 35]),
    part('other', 'Speed controller', 30, [-150, 0, -35], [55, 28, 10]),
    part('other', 'Receiver', 12, [60, 0, -60], [42, 25, 12]),
    part('other', 'Elevator and rudder servos', 20, [120, 0, -60], [30, 40, 25]),
    part('other', 'Left aileron servo', 10, [100, -480, 25]),
    part('other', 'Right aileron servo', 10, [100, 480, 25]),
  ],
};

export const glider: Design = {
  name: 'Glider',
  elevatorNeutral: deg(0),
  wing: {
    span: mm(2000),
    rootChord: mm(200),
    tipChord: mm(130),
    sweep: deg(1),
    dihedral: deg(4),
    incidence: deg(1),
    twist: deg(-1),
    airfoil: 'sd7037',
    arealDensity: density(8),
    aileron: { hinge: 0.75, from: 0.55, to: 0.98 },
  },
  tail: {
    x: mm(800),
    z: mm(20),
    span: mm(460),
    rootChord: mm(110),
    tipChord: mm(80),
    sweep: deg(5),
    incidence: deg(0),
    airfoil: 'naca0009',
    arealDensity: density(4),
    hinge: 0.7,
  },
  fin: {
    place: 'fuselage',
    x: mm(790),
    z: mm(0),
    height: mm(210),
    rootChord: mm(150),
    tipChord: mm(90),
    sweep: deg(15),
    airfoil: 'naca0009',
    arealDensity: density(4),
    hinge: 0.6,
  },
  fuselage: { x: mm(-260), z: mm(-20), length: mm(1200), width: mm(48), height: mm(55), mass: gToKg(170) },
  motor: motor(600, 18),
  parts: [
    part('battery', 'Battery 3S 1300', 115, [-170, 0, -20], [75, 34, 22]),
    part('motor', 'Motor and propeller', 85, [-250, 0, -20], [45, 30, 30]),
    part('other', 'Speed controller', 25, [-105, 0, -20], [45, 24, 10]),
    part('other', 'Receiver', 10, [-20, 0, -20], [35, 20, 12]),
    part('other', 'Elevator and rudder servos', 20, [30, 0, -20], [50, 25, 25]),
    part('other', 'Left aileron servo', 10, [95, -650, 45]),
    part('other', 'Right aileron servo', 10, [95, 650, 45]),
  ],
};

export const aerobat: Design = {
  name: 'Aerobat',
  elevatorNeutral: deg(0),
  wing: {
    span: mm(1100),
    rootChord: mm(280),
    tipChord: mm(180),
    sweep: deg(7),
    dihedral: deg(0),
    incidence: deg(0),
    twist: deg(0),
    airfoil: 'naca0012',
    arealDensity: density(6),
    aileron: { hinge: 0.72, from: 0.12, to: 0.98 },
  },
  tail: {
    x: mm(640),
    z: mm(0),
    span: mm(460),
    rootChord: mm(170),
    tipChord: mm(120),
    sweep: deg(12),
    incidence: deg(-1),
    airfoil: 'naca0009',
    arealDensity: density(4),
    hinge: 0.55,
  },
  fin: {
    place: 'fuselage',
    x: mm(640),
    z: mm(0),
    height: mm(220),
    rootChord: mm(200),
    tipChord: mm(110),
    sweep: deg(20),
    airfoil: 'naca0009',
    arealDensity: density(4),
    hinge: 0.5,
  },
  fuselage: { x: mm(-220), z: mm(0), length: mm(1060), width: mm(90), height: mm(130), mass: gToKg(220) },
  motor: motor(1300, 28),
  parts: [
    part('battery', 'Battery 3S 2200', 185, [-10, 0, -25], [105, 34, 26]),
    part('motor', 'Motor and propeller', 130, [-225, 0, 0], [50, 38, 38]),
    part('other', 'Speed controller', 40, [-140, 0, -20], [60, 30, 12]),
    part('other', 'Receiver', 12, [120, 0, -20], [42, 25, 12]),
    part('other', 'Elevator and rudder servos', 36, [170, 0, 0], [45, 45, 30]),
    part('other', 'Left aileron servo', 18, [130, -200, 0]),
    part('other', 'Right aileron servo', 18, [130, 200, 0]),
  ],
};

export const flyingWing: Design = {
  name: 'Flying wing',
  elevatorNeutral: deg(-4),
  wing: {
    span: mm(1200),
    rootChord: mm(280),
    tipChord: mm(170),
    sweep: deg(25),
    dihedral: deg(1),
    incidence: deg(0),
    twist: deg(-4),
    airfoil: 'mh45',
    arealDensity: density(6),
    aileron: { hinge: 0.78, from: 0.35, to: 0.97 },
  },
  tail: null,
  fin: {
    place: 'wingtips',
    x: mm(20),
    z: mm(0),
    height: mm(150),
    rootChord: mm(150),
    tipChord: mm(90),
    sweep: deg(30),
    airfoil: 'naca0009',
    arealDensity: density(4),
    hinge: 0.7,
  },
  fuselage: { x: mm(-60), z: mm(0), length: mm(360), width: mm(90), height: mm(55), mass: gToKg(70) },
  motor: motor(600, 25),
  parts: [
    part('battery', 'Battery 3S 2200', 185, [22, 0, 0], [105, 34, 26]),
    part('motor', 'Motor and propeller', 85, [310, 0, 0], [45, 30, 30]),
    part('other', 'Speed controller', 30, [200, 0, 0], [55, 28, 10]),
    part('other', 'Receiver', 12, [110, 0, 0], [42, 25, 12]),
    part('other', 'Left elevon servo', 14, [260, -230, 5]),
    part('other', 'Right elevon servo', 14, [260, 230, 5]),
  ],
};

export const templates: readonly Design[] = [trainer, glider, aerobat, flyingWing];
