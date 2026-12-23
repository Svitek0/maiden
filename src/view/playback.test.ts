import { describe, expect, test } from 'vitest';
import { type ModeName, poseAt } from '../core/modes.ts';
import { analyze } from '../core/performance.ts';
import { templates, trainer } from '../core/templates.ts';
import { degToRad } from '../core/units.ts';
import { framePose, playbackOf, rateText } from './playback.ts';

const play = (name: ModeName, design = trainer) => {
  const mode = analyze(design).dynamics!.modes.find((candidate) => candidate.name === name)!;
  return playbackOf(mode, 0.4 * design.wing.span);
};

describe('playback', () => {
  test.each(templates.map((design) => [design.name, design] as const))('%s: every mode fits the screen', (_, design) => {
    for (const mode of analyze(design).dynamics!.modes) {
      const playback = playbackOf(mode, 0.5);
      const seconds = (playback.to - playback.from) / playback.rate;
      expect(seconds).toBeGreaterThanOrEqual(4);
      expect(seconds).toBeLessThan(15);
      for (let t = 0; t < seconds; t += 0.1) {
        const { roll, pitch, yaw, forward, up } = framePose(playback, t);
        expect(Math.max(...[roll, pitch, yaw].map(Math.abs))).toBeLessThan(degToRad(100));
        expect(Math.max(Math.abs(forward), Math.abs(up))).toBeLessThanOrEqual(0.51);
      }
    }
  });

  test('roll: starts level, rolls right and stays there', () => {
    const roll = play('Roll');
    const seconds = (roll.to - roll.from) / roll.rate;
    expect(framePose(roll, 0).roll).toBeCloseTo(0, 12);
    const [middle, end] = [0.25, 0.999].map((part) => framePose(roll, part * seconds).roll);
    expect(middle).toBeGreaterThan(degToRad(25));
    expect(end).toBeGreaterThan(degToRad(55));
  });

  test('spiral: turns the way it banks, in both directions of stability', () => {
    const calm = { ...trainer, wing: { ...trainer.wing, dihedral: degToRad(12) } };
    for (const design of [trainer, calm]) {
      const spiral = play('Spiral', design);
      const seconds = (spiral.to - spiral.from) / spiral.rate;
      expect(framePose(spiral, 0).yaw).toBeCloseTo(0, 12);
      const [start, end] = [0, 0.999 * seconds].map((t) => framePose(spiral, t));
      expect(end.yaw).toBeGreaterThan(degToRad(60));
      expect(start.roll).toBeGreaterThan(0);
      if (design === calm) expect(end.roll).toBeLessThan(start.roll);
      else expect(end.roll).toBeGreaterThan(start.roll);
    }
  });

  test('repeats after a pause', () => {
    const phugoid = play('Phugoid');
    const seconds = (phugoid.to - phugoid.from) / phugoid.rate;
    expect(framePose(phugoid, seconds + 0.8 + 1).pitch).toBeCloseTo(framePose(phugoid, 1).pitch, 9);
    expect(framePose(phugoid, seconds + 0.5).pitch).toBeCloseTo(poseAt(phugoid.mode, phugoid.size, phugoid.to).pitch, 9);
  });

  test('says how fast it is', () => {
    expect([1 / 20, 1, 3].map(rateText)).toEqual(['20× slower than real', 'Real speed', '3× faster than real']);
  });
});
