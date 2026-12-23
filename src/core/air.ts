// Standard atmosphere at sea level, 15 degrees C.

/** Density [kg/m^3]. */
export const AIR_DENSITY = 1.225;
/** Kinematic viscosity [m^2/s]. */
export const AIR_VISCOSITY = 1.46e-5;
export const GRAVITY = 9.80665;

/** Speed at which the lift carries the weight [m/s]. */
export const speedForLift = (mass: number, area: number, CL: number): number =>
  Math.sqrt((2 * mass * GRAVITY) / (AIR_DENSITY * area * CL));

export const reynoldsNumber = (speed: number, length: number): number => (speed * length) / AIR_VISCOSITY;
