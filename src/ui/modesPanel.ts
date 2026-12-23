import { dampingRatio, halvingTime, type Mode, type ModeName, period } from '../core/modes.ts';
import type { Dynamics } from '../core/performance.ts';
import { el } from './dom.ts';

export interface ModesPanel {
  element: HTMLElement;
  show(dynamics: Dynamics | null): void;
  /** Marks the mode that is playing. */
  mark(name: ModeName | null): void;
}

/** List of the natural motions. A click plays one of them on the airplane. */
export function createModesPanel(onToggle: (mode: Mode) => void): ModesPanel {
  const list = el('div', { className: 'modes' });
  const note = el('p', { className: 'note' });
  let playing: ModeName | null = null;

  const mark = (name: ModeName | null) => {
    playing = name;
    for (const row of list.querySelectorAll('button')) row.ariaPressed = String(row.name === playing);
  };
  return {
    element: el('section', { className: 'chart' }, el('h2', {}, 'After a gust ', el('span', {}, 'click to play')), list, note),
    show(dynamics) {
      list.replaceChildren(...(dynamics?.modes ?? []).map((mode) => row(mode, () => onToggle(mode))));
      note.textContent = noteText(dynamics);
      mark(playing);
    },
    mark,
  };
}

function row(mode: Mode, onclick: () => void): HTMLButtonElement {
  const { main, detail } = modeNumbers(mode);
  // A growing spiral is common and slow enough to correct, so it gets no warning color.
  const isBad = mode.value.re > 0 && mode.name !== 'Spiral';
  return el(
    'button',
    { type: 'button', name: mode.name, className: isBad ? 'growing' : '', onclick },
    el('span', {}, mode.name),
    el('strong', {}, main),
    ...(detail ? [el('small', {}, detail)] : []),
  );
}

const seconds = (value: number) => `${value.toFixed(value < 0.1 ? 2 : 1)} s`;

export function modeNumbers(mode: Mode): { main: string; detail: string } {
  const swing = period(mode);
  const change = `${mode.value.re > 0 ? 'doubles' : 'halves'} in ${seconds(halvingTime(mode))}`;
  if (swing === null) return { main: change, detail: '' };
  return { main: `${seconds(swing)} per swing`, detail: `${change}, damping ${dampingRatio(mode).toFixed(2)}` };
}

export function noteText(dynamics: Dynamics | null): string {
  if (!dynamics) return 'Nothing can balance this airplane, so there is no flight to disturb.';
  const { speed, isReleased, glideRatio } = dynamics;
  const flight = `Small motions around level flight at ${speed.toFixed(1)} m/s${isReleased ? '' : ', held by the elevator'}.`;
  return `${flight} Constant thrust, drag is an estimate (glide ratio ${glideRatio.toFixed(0)}). The spiral is the least certain.`;
}

/** An average pilot answers after this long [s]. */
const REACTION = 0.3;

/** How the pilot notices it. */
export function modeSentence(mode: Mode): string {
  const grows = mode.value.re > 0;
  const swings = period(mode) !== null;
  const sentences: Record<ModeName, string> = {
    'Short period':
      swings && dampingRatio(mode) < 0.35
        ? 'After a gust the nose bobs up and down a few times.'
        : 'After a gust the nose is back before you can react.',
    Phugoid: grows
      ? 'Hands off, it climbs and dives in ever bigger waves.'
      : 'Hands off, it slowly climbs and slows down, then dives and speeds up.',
    Roll: 'Center the ailerons and the roll stops almost at once.',
    'Dutch roll': grows
      ? 'The tail wags and the wings rock more and more.'
      : 'After a gust the tail wags and the wings rock.',
    Spiral: grows
      ? 'Hands off, a small bank slowly grows into a tightening turn. Common and easy to correct.'
      : 'Hands off, it slowly levels out of a turn by itself.',
    'Pitch divergence':
      halvingTime(mode) < REACTION
        ? 'The nose runs away faster than you can react. Nobody can fly this by hand.'
        : 'The nose runs away and you have to keep catching it.',
    'Yaw divergence': 'The tail wants to fly first and the airplane swaps ends.',
    'Roll swing': 'It slowly rolls from side to side by itself.',
  };
  return sentences[mode.name];
}
