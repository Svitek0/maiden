import type { Design } from '../core/design.ts';
import { trainer } from '../core/templates.ts';
import type { DesignStore } from './designStore.ts';
import { button, el } from './dom.ts';

// One minute for somebody new: an airplane falls, its battery moves forward, and it flies.

export type Step = 'offer' | 'heavy' | 'fix' | 'again' | 'end';
export type TourEvent = 'balanced' | 'unbalanced' | 'landed';

/** What the pilot does moves the tour on, there is no button for the next page. */
const NEXT: Record<Step, Partial<Record<TourEvent, Step>>> = {
  offer: {},
  heavy: { landed: 'fix', balanced: 'again' },
  fix: { balanced: 'again' },
  again: { landed: 'end', unbalanced: 'fix' },
  end: {},
};
export const after = (step: Step, event: TourEvent): Step => NEXT[step][event] ?? step;

/** Far enough to make the trainer unstable [m]. */
const TOO_FAR_BACK = 0.17;

const batteryOf = ({ parts }: Design) => parts.find(({ kind }) => kind === 'battery');

/** The same design with its battery somewhere else along the fuselage. */
export const withBatteryAt = (design: Design, x: number): Design => ({
  ...design,
  parts: design.parts.map((part) =>
    part === batteryOf(design) ? { ...part, position: [x, part.position[1], part.position[2]] } : part,
  ),
});

const GOOD_PLACE = batteryOf(trainer)!.position[0];
export const heavyTrainer = withBatteryAt(trainer, GOOD_PLACE + TOO_FAR_BACK);

/** How long the battery slides when the tour moves it [ms]. */
const SLIDE = 900;

export interface Tour {
  element: HTMLElement;
  /** For somebody who is here for the first time. */
  offer(): void;
  start(): void;
  tell(event: TourEvent): void;
}

export function createTour(
  store: DesignStore,
  { canDrag, load, fly }: { canDrag: boolean; load(design: Design): void; fly(): void },
): Tour {
  let step: Step | null = null;
  let isSliding = false;
  const element = el('section', { className: 'tour', hidden: true, ariaLabel: 'Tour' });
  element.ariaLive = 'polite';

  function show(next: Step | null): void {
    if (next === step) return;
    step = next;
    element.hidden = step === null;
    if (step) element.replaceChildren(...pages[step]());
  }
  const page = (title: string, text: string, ...buttons: HTMLElement[]) => [
    el('h2', {}, title),
    el('p', {}, text),
    el('div', { className: 'tour-buttons' }, ...buttons, button(step === 'end' ? 'Done' : 'Close', () => show(null))),
  ];
  const main = (label: string, onclick: () => void) => {
    const element = button(label, onclick);
    element.className = 'main';
    return element;
  };
  const pages: Record<Step, () => HTMLElement[]> = {
    offer: () =>
      page('Design an RC airplane and fly it', 'See if it is stable before you build it.', main('One-minute tour', start)),
    heavy: () => page('Will it fly?', 'This trainer has its battery too far back. Throw it and see.', main('Fly it', fly)),
    fix: () =>
      page(
        'The tail is too heavy',
        canDrag ? 'Drag the orange battery forward until it says Balanced.' : 'The battery has to go forward.',
        main('Move it for me', slide),
      ),
    again: () => page('Balanced', 'The same airplane, only the battery moved. Fly it again.', main('Fly it', fly)),
    end: () =>
      page('Now make it yours', 'Change any number or start from another airplane. First flight shows how the first throw may end.'),
  };

  function start(): void {
    load(heavyTrainer);
    show('heavy');
  }

  /** Moves the battery slowly enough to see the CG go with it. */
  function slide(): void {
    const from = batteryOf(store.design)?.position[0];
    if (from === undefined || isSliding) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return store.commit(withBatteryAt(store.design, GOOD_PLACE));
    isSliding = true;
    const began = performance.now();
    const move = (now: number) => {
      const t = Math.min(1, Math.max(0, now - began) / SLIDE);
      const x = from + (GOOD_PLACE - from) * t * t * (3 - 2 * t);
      store.preview(withBatteryAt(store.design, x));
      if (t < 1) return void requestAnimationFrame(move);
      store.commit();
      isSliding = false;
    };
    requestAnimationFrame(move);
  }

  return {
    element,
    offer: () => show('offer'),
    start,
    tell: (event) => step && show(after(step, event)),
  };
}
