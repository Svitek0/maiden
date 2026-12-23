import { describe, expect, test } from 'vitest';
import { advise, cautions } from './advice.ts';
import type { Design, PartDesign } from './design.ts';
import { analyze } from './performance.ts';
import { aerobat, flyingWing, glider, templates, trainer } from './templates.ts';
import { degToRad } from './units.ts';

const adviceFor = (design: Design) => advise(design, analyze(design));
const marginOf = (design: Design) => analyze(design).staticMargin;
const add = (design: Design, part: Partial<PartDesign>): Design => ({
  ...design,
  parts: [...design.parts, { name: 'Test', kind: 'other', mass: 0.02, position: [0, 0, 0], size: [0, 0, 0], ...part }],
});
const moveBattery = (design: Design, shift: number): Design => ({
  ...design,
  parts: design.parts.map((part) => {
    const [x, y, z] = part.position;
    return part.kind === 'battery' ? { ...part, position: [x + shift, y, z] } : part;
  }),
});

describe('advice', () => {
  test('the templates need none', () => {
    for (const design of templates) expect(adviceFor(design), design.name).toEqual([]);
  });

  test('a heavy tail: following the advice gives the margin it promised', () => {
    const heavy = add(trainer, { mass: 0.03, position: [0.75, 0, 0] });
    const [advice] = adviceFor(heavy);
    const [, shift] = /^Tail too heavy\. Move battery (\d+) mm forward\.$/.exec(advice.text)!;
    expect(advice.reason).toMatch(/^Static margin \d %, aim for 15 %$/);
    expect(marginOf(moveBattery(heavy, -Number(shift) / 1000))).toBeCloseTo(0.15, 2);
  });

  test('a heavy nose sends the battery aft', () => {
    const heavy = add(aerobat, { mass: 0.1, position: [-0.2, 0, 0] });
    const [, shift] = /^Nose too heavy\. Move battery (\d+) mm aft\.$/.exec(adviceFor(heavy)[0].text)!;
    expect(marginOf(moveBattery(heavy, Number(shift) / 1000))).toBeCloseTo(0.15, 2);
  });

  test('when the battery reaches the nose, ballast does the rest', () => {
    const heavy = add(glider, { mass: 0.06, position: [0.9, 0, 0] });
    const { text } = adviceFor(heavy)[0];
    const [, shift, grams] = /^Tail too heavy\. Move battery (\d+) mm forward and add (\d+) g to the nose\.$/.exec(text)!;
    const fixed = add(moveBattery(heavy, -Number(shift) / 1000), {
      mass: Number(grams) / 1000,
      position: [glider.fuselage.x, 0, 0],
    });
    const battery = fixed.parts.find(({ kind }) => kind === 'battery')!;
    expect(battery.position[0] - battery.size[0] / 2).toBeGreaterThan(glider.fuselage.x - 0.001);
    expect(marginOf(fixed)).toBeCloseTo(0.15, 2);
  });

  test('without a battery there is only ballast', () => {
    const parts = trainer.parts.filter(({ kind }) => kind !== 'battery');
    expect(adviceFor({ ...trainer, parts })[0].text).toMatch(/^Tail too heavy\. Add \d+ g to the nose\.$/);
  });

  test('a flying wing aims for a smaller margin', () => {
    const [advice] = adviceFor(moveBattery(flyingWing, -0.05));
    expect(advice.text).toMatch(/^Nose too heavy/);
    expect(advice.reason).toMatch(/aim for 10 %$/);
  });

  test('elevator in the wrong place: the advised angle fixes it', () => {
    const cases = [
      { design: { ...flyingWing, elevatorNeutral: degToRad(4) }, start: 'Dives', way: 'up', sign: -1 },
      { design: { ...trainer, elevatorNeutral: degToRad(-6) }, start: 'Flies too slowly', way: 'down', sign: 1 },
    ];
    for (const { design, start, way, sign } of cases) {
      const { text } = adviceFor(design)[0];
      expect(text.startsWith(start), text).toBe(true);
      const [, angle] = new RegExp(`Set the elevator ([\\d.]+)° further ${way}\\.$`).exec(text)!;
      const fixed = { ...design, elevatorNeutral: design.elevatorNeutral + sign * degToRad(Number(angle)) };
      expect(adviceFor(fixed)).toEqual([]);
    }
  });

  test('a fin in front of the CG does not work', () => {
    const fin = { ...trainer.fin!, x: -0.2 };
    expect(adviceFor({ ...trainer, fin }).map(({ text }) => text)).toContain(
      'Fin too small. The nose does not turn into the wind.',
    );
  });

  test('a battery far aft is not blamed on the fin', () => {
    const heavy = moveBattery(flyingWing, 0.6);
    expect(analyze(heavy).yawStability).toBeLessThan(0);
    const advice = adviceFor(heavy);
    expect(advice).toHaveLength(1);
    expect(advice[0].text).toMatch(/^Tail too heavy/);
  });
});

describe('cautions', () => {
  test('stand at the numbers the model cannot be trusted with', () => {
    expect(cautions(aerobat, analyze(aerobat))).toEqual({});
    const small: Design = {
      ...trainer,
      wing: { ...trainer.wing, rootChord: 0.08, tipChord: 0.08, sweep: degToRad(35) },
    };
    const notes = cautions(small, analyze(small));
    expect(notes.stall).toMatch(/^Wing at Re \d\d 000\. Below 60 000/);
    expect(notes.neutralPoint).toMatch(/swept/);
    // The small tail of the glider works at a much lower Reynolds number than its wing.
    expect(cautions(glider, analyze(glider)).neutralPoint).toMatch(/^Tail at Re \d\d 000/);
  });
});
