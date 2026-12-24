import { airfoilName, contourOf, datFile } from '../core/airfoils.ts';
import type { Design } from '../core/design.ts';
import { type Body, isAnyControl, type SolidOptions, solidsOf } from '../core/solids.ts';
import { stepFile } from '../core/step.ts';
import { stlFile } from '../core/stl.ts';
import { mmToM, mToMm } from '../core/units.ts';
import { SolidsView } from '../view/solidsView.ts';
import { button, el } from './dom.ts';
import { download } from './files.ts';

/** What was chosen last time, until the page is closed. */
let chosen: SolidOptions = {
  wing: true,
  tail: true,
  fin: true,
  areControlsSeparate: true,
  isHalf: false,
  gap: mmToM(1),
  trailingEdge: mmToM(0.8),
};

/** Choice of parts and files. The fuselage is only a rough shape here, so it is not among them. */
export function openExport(design: Design, onSheet: () => void): void {
  let bodies: Body[] = [];
  const scene = el('div', { className: 'export-scene' });
  const summary = el('p', { className: 'export-summary', role: 'status' });
  const set = (change: Partial<SolidOptions>) => {
    chosen = { ...chosen, ...change };
    update();
  };

  const part = (key: 'wing' | 'tail' | 'fin', label: string) => {
    if (design[key] === null) return [];
    const box = el('input', { type: 'checkbox', checked: chosen[key] });
    box.onchange = () => set({ [key]: box.checked });
    return [el('label', { className: 'toggle' }, box, label)];
  };
  /** Two buttons, one of them pressed. */
  const either = (label: string, key: 'isHalf' | 'areControlsSeparate', options: [value: boolean, label: string][]) => {
    const buttons = options.map(([value, text]) => {
      const choice = button(text, () => {
        set({ [key]: value });
        for (const other of buttons) other.ariaPressed = String(other === choice);
      });
      choice.ariaPressed = String(chosen[key] === value);
      return choice;
    });
    const group = el('div', { role: 'group', ariaLabel: label }, ...buttons);
    return el('div', { className: 'export-row' }, el('span', {}, label), group);
  };
  const size = (label: string, key: 'gap' | 'trailingEdge', [min, max]: [number, number], title: string) => {
    const input = el('input', { type: 'number', min: String(min), max: String(max), step: '0.1' });
    const show = () => (input.value = String(Number(mToMm(chosen[key]).toFixed(2))));
    show();
    input.oninput = () => {
      const value = input.valueAsNumber; // NaN when empty, which fails both comparisons
      if (value >= min && value <= max) set({ [key]: mmToM(value) });
    };
    input.onchange = () => {
      const value = input.valueAsNumber;
      if (!Number.isNaN(value)) set({ [key]: mmToM(Math.min(max, Math.max(min, value))) });
      show();
    };
    // A millimetre is nothing on a whole wing, so the preview goes close while the number is edited.
    input.onfocus = () => view.look(key);
    input.onblur = () => view.look(null);
    return el('label', { className: 'export-row', title }, label, el('span', {}, input, ' mm'));
  };

  const step = button('Save STEP for CAD', () => download(design, 'surfaces.step', stepFile(design.name, bodies, new Date()), 'model/step'));
  step.className = 'main';
  const stl = button('Save STL for printing', () => download(design, 'surfaces.stl', stlFile(bodies), 'model/stl'));
  const gap = size('Gap around controls', 'gap', [0, 5], 'The least one. It grows with the chord, so that the hinge stays straight.');
  const airfoils = el('div', { className: 'export-row' });

  function update(): void {
    bodies = solidsOf(design, chosen);
    view.show(bodies);
    summary.textContent =
      bodies.length === 0
        ? 'Choose at least one part.'
        : `${bodies.length} solid ${bodies.length === 1 ? 'body' : 'bodies'}: ${bodies.map(({ name }) => name).join(', ')}.`;
    step.disabled = stl.disabled = bodies.length === 0;
    gap.querySelector('input')!.disabled = !bodies.some(({ isControl }) => isControl);
    // An own airfoil on two parts is there twice, but it has one name.
    const used = new Map((['wing', 'tail', 'fin'] as const).flatMap((key) => (design[key] ? [[airfoilName(design[key].airfoil), design[key].airfoil]] : [])));
    airfoils.replaceChildren(
      el('span', {}, 'Airfoil points'),
      el(
        'div',
        {},
        ...[...used].map(([name, airfoil]) =>
          button(`${name} .dat`, () => download({ name }, 'airfoil.dat', datFile(name, contourOf(airfoil)), 'text/plain')),
        ),
      ),
    );
  }

  const dialog = el(
    'dialog',
    { className: 'dialog export', ariaLabel: 'Export' },
    el('div', { className: 'export-head' }, el('h2', {}, 'Export'), button('Close', () => dialog.close())),
    el(
      'div',
      { className: 'export-model' },
      el('div', {}, scene, summary),
      el(
        'div',
        { className: 'export-menu' },
        el('div', { className: 'export-parts' }, ...part('wing', 'Wing'), ...part('tail', 'Horizontal tail'), ...part('fin', 'Fin')),
        either(design.tail ? 'Wing and tail' : 'Wing', 'isHalf', [
          [false, 'Whole'],
          [true, 'Right half'],
        ]),
        ...(isAnyControl(design)
          ? [
              either('Controls', 'areControlsSeparate', [
                [true, 'Separate'],
                [false, 'In one piece'],
              ]),
              gap,
            ]
          : []),
        size('Trailing edge', 'trailingEdge', [0.2, 5], 'The least thickness. A sharp one cannot be printed.'),
        el('div', { className: 'export-save' }, step, stl),
      ),
    ),
    el(
      'div',
      { className: 'export-others' },
      airfoils,
      el(
        'div',
        { className: 'export-row' },
        el('span', {}, 'Drawing, numbers and graphs on A4'),
        button('Design sheet', () => {
          dialog.close();
          onSheet();
        }),
      ),
    ),
  );
  document.body.append(dialog);
  const view = new SolidsView(scene);
  dialog.onclose = () => {
    view.dispose();
    dialog.remove();
  };
  update();
  dialog.showModal();
}
