import { describe, expect, test } from 'vitest';
import type { Mode, ModeName } from '../core/modes.ts';
import { modeNumbers, modeSentence, noteText } from './modesPanel.ts';

const zero = { re: 0, im: 0 };
const shape = { roll: zero, pitch: { re: 1, im: 0 }, yaw: zero, forward: zero, up: zero };
const mode = (name: ModeName, re: number, im = 0): Mode => ({ name, value: { re, im }, shape });

describe('modes in words', () => {
  test('a swing has a period and damping, a plain motion only a half', () => {
    expect(modeNumbers(mode('Phugoid', -0.06, 0.9))).toEqual({
      main: '7.0 s per swing',
      detail: 'halves in 11.6 s, damping 0.07',
    });
    expect(modeNumbers(mode('Roll', -21.8))).toEqual({ main: 'halves in 0.03 s', detail: '' });
    expect(modeNumbers(mode('Spiral', 0.14)).main).toBe('doubles in 5.0 s');
  });

  test('the sentence follows the stability', () => {
    expect(modeSentence(mode('Spiral', 0.1))).toContain('grows');
    expect(modeSentence(mode('Spiral', -0.1))).toContain('levels out');
    expect(modeSentence(mode('Short period', -1, 6))).toContain('bobs');
    expect(modeSentence(mode('Short period', -9, 6))).toContain('before you can react');
    expect(modeSentence(mode('Short period', -9))).toContain('before you can react');
    expect(modeSentence(mode('Pitch divergence', 1))).toContain('keep catching');
    expect(modeSentence(mode('Pitch divergence', 14))).toContain('Nobody can fly this');
  });

  test('says which flight it belongs to', () => {
    const dynamics = { modes: [], speed: 9.12, glideRatio: 14.4, isReleased: true };
    expect(noteText(dynamics)).toContain('level flight at 9.1 m/s.');
    expect(noteText({ ...dynamics, isReleased: false })).toContain('held by the elevator');
    expect(noteText(null)).toContain('Nothing can balance');
  });
});
