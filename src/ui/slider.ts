import { el } from './dom.ts';

/** A slider with a number next to it. `onEnd` comes when the user lets go. */
export function slider(label: string, [least, most]: readonly [number, number], step: number, unit: string, onInput: (value: number) => void, onEnd = () => {}) {
  const limits = { min: String(least), max: String(most), step: String(step) };
  const input = el('input', { type: 'range', ...limits, ariaLabel: label });
  const typed = el('input', { type: 'number', ...limits, ariaLabel: `${label}, number` });
  input.oninput = () => onInput(input.valueAsNumber);
  input.onchange = onEnd;
  typed.onchange = () => {
    if (!Number.isFinite(typed.valueAsNumber)) return;
    onInput(Math.min(most, Math.max(least, typed.valueAsNumber)));
    onEnd();
  };
  return {
    element: el('div', { className: 'foil-slider' }, el('span', {}, label), input, typed, el('span', { className: 'unit' }, unit.trim())),
    show(value: number) {
      input.value = String(value);
      typed.value = value.toFixed(step < 1 ? 1 : 0);
    },
  };
}
