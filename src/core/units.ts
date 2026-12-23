// The core works in SI units and radians. The UI shows mm, g and degrees.
// Convert only at that boundary, and only with these functions.

const RAD_PER_DEG = Math.PI / 180;

export const degToRad = (deg: number): number => deg * RAD_PER_DEG;
export const radToDeg = (rad: number): number => rad / RAD_PER_DEG;

export const mmToM = (mm: number): number => mm / 1000;
export const mToMm = (m: number): number => m * 1000;

export const gToKg = (g: number): number => g / 1000;
export const kgToG = (kg: number): number => kg * 1000;

/** Mass per area of a wing or a tail. */
export const gPerDm2ToKgPerM2 = (value: number): number => value / 10;
export const kgPerM2ToGPerDm2 = (value: number): number => value * 10;
