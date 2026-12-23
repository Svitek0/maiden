import { marginGoal } from '../core/advice.ts';
import type { Design } from '../core/design.ts';
import type { Performance } from '../core/performance.ts';
import { kgPerM2ToGPerDm2, kgToG, mToMm } from '../core/units.ts';
import type { AnalysisReply, Results } from '../workers/analysis.worker.ts';
import { el } from './dom.ts';
import { createLoadChart } from './loadChart.ts';
import type { ModesPanel } from './modesPanel.ts';

export interface ResultsPanel {
  element: HTMLElement;
  show(reply: AnalysisReply, design: Design): void;
}

export function createResultsPanel(modes: ModesPanel): ResultsPanel {
  const advice = el('div', { className: 'advice', ariaLive: 'polite' });
  const numbers = el('dl', { className: 'results' });
  const chart = createLoadChart();
  const element = el(
    'div',
    { className: 'panel results-panel' },
    advice,
    numbers,
    modes.element,
    chart.element,
    el(
      'p',
      { className: 'note' },
      'Estimates for a first design. The fuselage is not in the model. A real one moves the neutral point ' +
        'forward, so the true static margin is smaller. Check the balance and the controls on the ground before you fly.',
    ),
  );
  return {
    element,
    show(reply, design) {
      if ('error' in reply) {
        advice.replaceChildren(card('problem', 'This design cannot be calculated.', reply.error));
        numbers.replaceChildren();
        chart.show(null, 0);
        modes.element.hidden = true;
        return;
      }
      const { results } = reply;
      advice.replaceChildren(
        ...(results.advice.length > 0
          ? results.advice.map(({ text, reason }) => card('problem', text, reason))
          : [card('fine', 'Balanced.', marginText(results.performance, design))]),
      );
      numbers.replaceChildren(...rows(results, design));
      chart.show(results.airflow, design.wing.span);
      modes.element.hidden = false;
      modes.show(results.performance.dynamics);
    },
  };
}

/** Hard space between a number and its unit, so a line never breaks there. */
const keepUnits = (text: string) => text.replace(/(\d) (?=mm|g\b|%)/g, '$1\u00a0');

const card = (kind: 'problem' | 'fine', text: string, reason: string) =>
  el('div', { className: `card ${kind}` }, el('strong', {}, keepUnits(text)), el('span', {}, keepUnits(reason)));

const percent = (fraction: number) => `${(100 * fraction).toFixed(1)} %`;

function marginText({ staticMargin }: Performance, design: Design): string {
  const { low, high } = marginGoal(design);
  return `Static margin ${percent(staticMargin)}, good is ${100 * low} to ${100 * high} %`;
}

function rows({ performance, cautions }: Results, design: Design): HTMLElement[] {
  const { mass, centerOfGravity, neutralPoint, staticMargin, stall, balance, wingLoading } = performance;
  const speed = (value: number) => `${value.toFixed(1)} m/s`;
  const place = (x: number) => `${mToMm(x).toFixed(0)} mm`;
  const { low, high } = marginGoal(design);
  const released = {
    flies: () => (balance.kind === 'flies' ? speed(balance.speed) : ''),
    dives: () => 'dives',
    stalls: () => 'stalls',
    unstable: () => 'unstable',
  };
  return [
    result('Mass', `${kgToG(mass).toFixed(0)} g`),
    result('Center of gravity', place(centerOfGravity[0]), 'behind the leading edge of the wing root'),
    result('Neutral point', place(neutralPoint), 'behind the leading edge of the wing root', cautions.neutralPoint),
    result('Static margin', percent(staticMargin), `good is ${100 * low} to ${100 * high} %`),
    result('Stall speed', speed(stall.speed), `first at ${(100 * stall.position).toFixed(0)} % of the half span`, cautions.stall),
    result('Speed with the stick released', released[balance.kind](), '', cautions.balance),
    result('Wing loading', `${kgPerM2ToGPerDm2(wingLoading).toFixed(1)} g/dm²`),
  ];
}

function result(name: string, value: string, detail = '', caution = ''): HTMLElement {
  return el(
    'div',
    {},
    el('dt', {}, name),
    el('dd', {}, value),
    ...(detail ? [el('dd', { className: 'detail' }, detail)] : []),
    ...(caution ? [el('dd', { className: 'caution' }, caution)] : []),
  );
}
