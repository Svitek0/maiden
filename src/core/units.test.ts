import { describe, expect, test } from 'vitest';
import { degToRad, gPerDm2ToKgPerM2, gToKg, kgPerM2ToGPerDm2, kgToG, mmToM, mToMm, radToDeg } from './units.ts';

describe('units', () => {
  test('converts UI units to SI', () => {
    expect(degToRad(180)).toBeCloseTo(Math.PI, 12);
    expect(mmToM(1200)).toBeCloseTo(1.2, 12);
    expect(gToKg(900)).toBeCloseTo(0.9, 12);
    // 1 dm2 is 0.01 m2, so 6 g on it are 0.006 kg / 0.01 m2.
    expect(gPerDm2ToKgPerM2(6)).toBeCloseTo(0.006 / 0.01, 12);
  });

  test('converts SI to UI units', () => {
    expect(radToDeg(Math.PI / 2)).toBeCloseTo(90, 12);
    expect(mToMm(0.018)).toBeCloseTo(18, 12);
    expect(kgToG(0.02)).toBeCloseTo(20, 12);
    expect(kgPerM2ToGPerDm2(0.6)).toBeCloseTo(6, 12);
  });
});
