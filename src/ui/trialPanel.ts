import type { Design } from '../core/design.ts';
import { ALPHA_RANGE, type Angles, CONTROL_RANGE } from '../core/performance.ts';
import { degToRad, radToDeg } from '../core/units.ts';
import type { Airflow } from '../workers/analysis.worker.ts';
import { button, el } from './dom.ts';

export interface TrialPanel {
  element: HTMLElement;
  /** Angles set by the user. Null means level flight. */
  readonly chosen: Angles | null;
  /** The chosen angles, or those of the last level flight. */
  readonly angles: Angles;
  show(airflow: Airflow | null, design: Design): void;
  /** Forgets the chosen angles. */
  release(): void;
}

/** Sliders that hold the airplane at any angle with any controls, like in a wind tunnel. */
export function createTrialPanel(onChange: () => void): TrialPanel {
  let level: Angles = { alpha: 0, elevator: 0, aileron: 0 };
  let chosen: Angles | null = null;

  const alpha = slider('Angle of attack', ALPHA_RANGE, (value) => degrees(value));
  alpha.element.title = 'Measured on the fuselage. The wing adds its own incidence.';
  const elevator = slider('Elevator', CONTROL_RANGE, (value) => degrees(value, 'down', 'up'));
  const aileron = slider('Aileron', CONTROL_RANGE, (value) => degrees(value, 'right', 'left'));
  const sliders = { alpha, elevator, aileron };
  const state = el('p', { className: 'state', ariaLive: 'polite' });
  const caution = el('p', { className: 'caution' });
  const back = button('Back to level flight', () => {
    release();
    onChange();
  });

  const showAngles = () => {
    for (const key of ['alpha', 'elevator', 'aileron'] as const) sliders[key].show((chosen ?? level)[key]);
    back.disabled = chosen === null;
  };
  const release = () => {
    chosen = null;
    showAngles();
  };
  for (const key of ['alpha', 'elevator', 'aileron'] as const) {
    sliders[key].input.oninput = () => {
      // The other two stay where they are, so the first move starts from the level flight.
      chosen = { ...(chosen ?? level), [key]: degToRad(sliders[key].input.valueAsNumber) };
      showAngles();
      onChange();
    };
  }
  release();

  return {
    element: el(
      'div',
      { className: 'trial' },
      // The texts change their height. They stand on top, so the sliders never move under the pointer.
      state,
      caution,
      alpha.element,
      elevator.element,
      aileron.element,
      back,
    ),
    get chosen() {
      return chosen;
    },
    get angles() {
      return chosen ?? level;
    },
    show(airflow, design) {
      aileron.element.hidden = design.wing.aileron === null;
      elevator.element.hidden = design.tail === null && design.wing.aileron === null;
      state.textContent = airflow ? stateText(airflow) : '';
      caution.textContent = airflow ? cautionText(airflow, chosen, design) : '';
      if (airflow) level = airflow.level;
      showAngles();
    },
    release,
  };
}

function slider(label: string, [least, most]: readonly [number, number], text: (value: number) => string) {
  const input = el('input', {
    type: 'range',
    min: String(Math.round(radToDeg(least))),
    max: String(Math.round(radToDeg(most))),
    step: '0.5',
    ariaLabel: label,
  });
  const output = el('output');
  return {
    element: el('label', {}, el('span', {}, label), input, output),
    input,
    show(value: number) {
      input.value = String(radToDeg(value));
      input.ariaValueText = output.textContent = text(value);
    },
  };
}

/** Without the sum a tiny negative number would show as "-0.0". */
const fixed = (value: number, digits: number) => (Number(value.toFixed(digits)) + 0).toFixed(digits);

function degrees(angle: number, positive = '', negative = ''): string {
  const value = fixed(radToDeg(angle), 1);
  if (!positive || Number(value) === 0) return `${value}°`;
  return `${value.replace('-', '')}° ${Number(value) > 0 ? positive : negative}`;
}

/** Smaller moments than these are not worth a word. */
const STILL = { Cl: 0.002, Cm: 0.01 };

/** What the airplane would do if it were let go. */
export function stateText({ trial, level }: Pick<Airflow, 'trial' | 'level'>): string {
  if (!trial) return level.isReleased ? 'Level flight, stick released' : `Level flight at CL ${fixed(level.CL, 1)}`;
  const { CL, Cl, Cm } = trial;
  const lift = `Lift ${fixed(CL / level.CL, 1)} × weight (CL ${fixed(CL, 2)})`;
  const pitch = Math.abs(Cm) < STILL.Cm ? 'in balance' : `nose ${Cm > 0 ? 'up' : 'down'} (Cm ${fixed(Cm, 2)})`;
  const roll = Math.abs(Cl) < STILL.Cl ? [] : [`rolls ${Cl > 0 ? 'right' : 'left'} (Cl ${fixed(Cl, 3)})`];
  return [lift, pitch, ...roll].join(', ');
}

/** Real flow leaves the hinge somewhere here and the control does less than the ideal one. */
const LARGE_DEFLECTION = degToRad(15);

export function cautionText({ trial }: Pick<Airflow, 'trial'>, angles: Angles | null, design: Design): string {
  if (!trial || !angles) return '';
  const elevator = design.tail || design.wing.aileron ? angles.elevator : 0;
  const aileron = design.wing.aileron ? angles.aileron : 0; // may be left from before the ailerons were removed
  // Elevons do both jobs at once.
  const deflection = design.tail
    ? Math.max(Math.abs(elevator), Math.abs(aileron))
    : Math.abs(elevator) + Math.abs(aileron);
  const share = Math.round(100 * trial.stalledShare);
  return [
    share > 0 ? `${share} % of the wing is stalled, so the numbers are rough.` : '',
    trial.isTailStalled ? 'The tail is stalled.' : '',
    deflection > LARGE_DEFLECTION ? 'Past 15° a real control does less.' : '',
  ]
    .filter(Boolean)
    .join(' ');
}
