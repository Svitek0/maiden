import { describe, expect, test } from 'vitest';
import { flyingWing, trainer } from '../core/templates.ts';
import { degToRad } from '../core/units.ts';
import { cautionText, stateText } from './trialPanel.ts';

const level = { alpha: 0, elevator: 0, aileron: 0, CL: 0.5, isReleased: true, wing: { y: [], width: [], load: [] } };
const calm = { CL: 0.5, Cl: 0, Cm: 0, stalledShare: 0, isTailStalled: false };
const state = (trial: Partial<typeof calm> | null) =>
  stateText({ level, trial: trial && { ...calm, ...trial } });

describe('what the airplane would do', () => {
  test('level flight', () => {
    expect(state(null)).toBe('Level flight, stick released');
    expect(stateText({ level: { ...level, isReleased: false }, trial: null })).toBe('Level flight at CL 0.5');
  });

  test('lift, pitch and roll, always with the number', () => {
    expect(state({ CL: 0.9, Cm: -0.1, Cl: 0.05 })).toBe(
      'Lift 1.8 × weight (CL 0.90), nose down (Cm -0.10), rolls right (Cl 0.050)',
    );
    expect(state({ Cm: 0.02, Cl: -0.05 })).toContain('nose up (Cm 0.02), rolls left (Cl -0.050)');
  });

  test('numerical dust is not a motion', () => {
    expect(state({ CL: -1e-9, Cm: -1e-6, Cl: 1e-9 })).toBe('Lift 0.0 × weight (CL 0.00), in balance');
  });
});

describe('cautions', () => {
  const caution = (trial: Partial<typeof calm>, degrees: [number, number] = [0, 0], design = trainer) => {
    const [elevator, aileron] = degrees.map(degToRad);
    return cautionText({ trial: { ...calm, ...trial } }, { alpha: 0, elevator, aileron }, design);
  };

  test('none in ordinary flight', () => {
    expect(caution({}, [10, -10])).toBe('');
    expect(cautionText({ trial: null }, null, trainer)).toBe('');
  });

  test('stalled wing, stalled tail and large deflections', () => {
    expect(caution({ stalledShare: 0.21 })).toContain('21 % of the wing is stalled');
    expect(caution({ isTailStalled: true })).toContain('The tail');
    expect(caution({}, [0, -20])).toContain('Past 15°');
  });

  test('nothing about ailerons the airplane no longer has', () => {
    expect(caution({}, [0, 25], { ...trainer, wing: { ...trainer.wing, aileron: null } })).toBe('');
  });

  test('elevons add up', () => {
    expect(caution({}, [10, 10], flyingWing)).toContain('Past 15°');
  });
});
