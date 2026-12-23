import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import type { Airflow } from '../workers/analysis.worker.ts';
import { el } from './dom.ts';
import { loadTable } from './loadTable.ts';
import { onThemeChange, styleOf } from '../theme.ts';

const HEIGHT = 170;

export interface LoadChart {
  element: HTMLElement;
  show(airflow: Airflow | null, span: number): void;
}

/** Lift along the span of the wing and the tail, seen from behind: left wing on the left. */
export function createLoadChart(): LoadChart {
  const plotHost = el('div');
  const caption = el('p', { className: 'note' });
  const element = el('section', { className: 'chart', hidden: true }, el('h2', {}, 'Lift along the span ', el('span', {}, 'in g/cm')), plotHost, caption);

  // Without the sum a tiny negative number would show as "-0.0".
  const value = (_: uPlot, load: number | null) => (load == null ? '' : (Math.round(load * 10) / 10 + 0).toFixed(1));
  const plain = (_: uPlot, ticks: number[]) => ticks.map(String); // uPlot would follow the language of the browser
  const axis: uPlot.Axis = {
    stroke: () => styleOf('quiet'),
    font: '11px system-ui, sans-serif',
    grid: { stroke: () => styleOf('chart-grid'), width: 1 },
    ticks: { show: false },
  };
  // Only one of them is shown at a time, so they can look the same.
  const compare: uPlot.Series = { stroke: () => styleOf('quiet'), width: 1.5, dash: [5, 4], points: { show: false }, value };
  const plot = new uPlot(
    {
      width: 270,
      height: HEIGHT,
      scales: { x: { time: false } },
      axes: [
        { ...axis, size: 24, values: plain },
        { ...axis, size: 30, values: plain },
      ],
      series: [
        { label: 'From the middle', value: (_, x: number | null) => (x == null ? '' : `${x.toFixed(0)} mm`) },
        { label: 'Wing', stroke: () => styleOf('wing'), width: 2, points: { show: false }, value },
        { label: 'Tail', stroke: () => styleOf('tail'), width: 2, points: { show: false }, value },
        { label: 'Ellipse, least drag', ...compare },
        { label: 'Wing in level flight', ...compare },
      ],
      cursor: { y: false, drag: { x: false, y: false } },
      legend: { markers: { stroke: (_, i) => `var(--${['', 'wing', 'tail'][i] ?? 'quiet'})` } },
    },
    [[0], [null], [null], [null], [null]],
    plotHost,
  );
  onThemeChange(() => plot.redraw());
  new ResizeObserver(([{ contentRect }]) => {
    if (contentRect.width > 0) plot.setSize({ width: contentRect.width, height: HEIGHT });
  }).observe(plotHost);

  return {
    element,
    show(airflow, span) {
      element.hidden = airflow === null;
      if (!airflow) return;
      const { x, wing, tail, ellipse, level } = loadTable(airflow, span);
      const isTrial = airflow.trial !== null;
      plot.setSeries(2, { show: airflow.tail !== null });
      plot.setSeries(3, { show: !isTrial });
      plot.setSeries(4, { show: isTrial });
      plot.setData([x, wing, tail, ellipse, level]);
      caption.textContent = captionFor(airflow);
    },
  };
}

function captionFor({ speed, level, trial }: Airflow): string {
  const at = `${speed.toFixed(1)} m/s`;
  if (trial) return `Held at your angles at ${at}, as in a wind tunnel.`;
  return level.isReleased
    ? `Level flight at ${at}, stick released.`
    : `Level flight at CL ${level.CL.toFixed(1)}, ${at}. It would not stay there with the stick released.`;
}
