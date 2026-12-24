import { airfoilIds, airfoilName, isAirfoilId } from '../core/airfoils.ts';
import { type Design, PART_KINDS } from '../core/design.ts';
import { surfaceMasses } from '../core/designModel.ts';
import { trainer } from '../core/templates.ts';
import { kgToG } from '../core/units.ts';
import { createAbout } from './about.ts';
import type { DesignStore } from './designStore.ts';
import { button, el, select } from './dom.ts';
import { type FoilLibrary, isSameAirfoil } from './foilLibrary.ts';
import type { FoilPart } from './foilScreen.ts';
import {
  aileronFields,
  elevatorField,
  type Field,
  finFields,
  fuselageFields,
  motorFields,
  partFields,
  tailFields,
  wingFields,
} from './fields.ts';

/** Refreshes one control after the design changed somewhere else. */
type Update = (design: Design) => void;

/** All numbers of the design. `onAirfoil` opens the screen with the airfoil of one part. */
export function createDesignPanel(store: DesignStore, library: FoilLibrary, onAirfoil: (part: FoilPart) => void): HTMLElement {
  const panel = el('div', { className: 'panel' });
  const about = createAbout();
  let updates: Update[] = [];
  let builtFor = '';

  store.subscribe((design) => {
    // Numbers only update the inputs, so the one being typed in keeps the focus.
    // Everything is built again only when a part appears or disappears.
    const { wing, tail, fin, parts } = design;
    const structure = [wing.aileron !== null, tail !== null, fin?.place, hasMotor(design), parts.length].join();
    if (structure !== builtFor) {
      builtFor = structure;
      const open = new Set([...panel.querySelectorAll('details[open]')].map(({ id }) => id));
      if (updates.length === 0) open.add('wing');
      updates = [];
      panel.replaceChildren(...build(store, library, design, updates, onAirfoil), about);
      for (const group of panel.querySelectorAll('details')) group.open = open.has(group.id);
    }
    for (const update of updates) update(design);
  });
  library.subscribe(() => {
    for (const update of updates) update(store.design);
  });
  return panel;
}

/** Values of the choices that are not in the table. */
const OWN = 'own';
const MINE = 'mine:';

const hasMotor = ({ parts }: Design) => parts.some(({ kind }) => kind === 'motor');

function build(store: DesignStore, library: FoilLibrary, design: Design, updates: Update[], onAirfoil: (part: FoilPart) => void): HTMLElement[] {
  const { wing, tail, fin, parts } = design;
  const rows = (fields: Field[]) => fields.map((field) => numberRow(store, field, updates));
  const change = (edit: (design: Design) => Design) => () => store.commit(edit(store.design));
  const weight = (part: 'wing' | 'tail' | 'fin') => {
    const text = el('output');
    updates.push((design) => (text.textContent = `${Math.round(kgToG(surfaceMasses(design)[part]))} g`));
    return row('Total weight', text);
  };
  const airfoil = (part: 'wing' | 'tail' | 'fin') => {
    const list = el('select');
    list.onchange = () => {
      const [kind, id] = [list.value.slice(0, MINE.length), list.value.slice(MINE.length)];
      const airfoil = kind === MINE ? library.foils.find(({ name }) => name === id)?.airfoil : isAirfoilId(list.value) ? list.value : null;
      if (airfoil) store.commit({ ...store.design, [part]: { ...store.design[part], airfoil } });
    };
    updates.push((design) => {
      const airfoil = design[part]?.airfoil;
      if (!airfoil) return;
      const mine = library.foils.map((foil) => ({ foil, isHere: foil.airfoil !== null && isSameAirfoil(foil.airfoil, airfoil) }));
      const here = mine.find(({ isHere }) => isHere);
      const group = (label: string, options: HTMLOptionElement[]) => (options.length > 0 ? [el('optgroup', { label }, ...options)] : []);
      list.replaceChildren(
        // It came with the design, or the one in the library has changed since.
        ...(typeof airfoil !== 'string' && !here ? [el('option', { value: OWN }, airfoilName(airfoil) + (mine.some(({ foil }) => foil.name === airfoil.name) ? ' (older)' : ''))] : []),
        ...group('My airfoils', mine.map(({ foil }) =>
          el('option', { value: MINE + foil.name, disabled: foil.airfoil === null }, foil.airfoil ? foil.name : `${foil.name}, ${library.isSaving(foil) ? 'computing…' : 'not saved'}`))),
        ...group('Ready made', airfoilIds.map((id) => el('option', { value: id }, airfoilName(id)))),
      );
      list.value = here ? MINE + here.foil.name : typeof airfoil === 'string' ? airfoil : OWN;
    });
    return row('Airfoil', list, button('Edit', () => onAirfoil(part), 'Shape, pressure and polars'));
  };
  /** Box that adds or removes a part. A new one starts with the shape from the trainer. */
  const toggle = (label: string, isOn: boolean, edit: (design: Design, isOn: boolean) => Design) => {
    const box = el('input', { type: 'checkbox', checked: isOn });
    box.onchange = () => store.commit(edit(store.design, box.checked));
    return el('label', { className: 'toggle' }, box, label);
  };

  const place = select(
    [
      ['fuselage', 'On the fuselage'],
      ['wingtips', 'On the wing tips'],
    ],
    (to) => {
      const { fin } = store.design;
      // Positions are measured from different places, so the old ones make no sense.
      const x = to === 'fuselage' ? trainer.fin!.x : 0;
      if (fin) store.commit({ ...store.design, fin: { ...fin, place: to, x, z: 0 } });
    },
  );
  updates.push(({ fin }) => (place.value = fin?.place ?? ''));

  return [
    group(
      'wing',
      'Wing',
      ...rows(wingFields),
      airfoil('wing'),
      weight('wing'),
      toggle(tail ? 'Ailerons' : 'Elevons', wing.aileron !== null, (design, isOn) => ({
        ...design,
        wing: { ...design.wing, aileron: isOn ? trainer.wing.aileron : null },
      })),
      ...(wing.aileron ? rows(aileronFields) : []),
    ),
    group(
      'tail',
      'Horizontal tail',
      toggle('Has a tail', tail !== null, (design, isOn) => ({ ...design, tail: isOn ? trainer.tail : null })),
      ...(tail ? [...rows(tailFields), airfoil('tail'), weight('tail')] : []),
    ),
    group(
      'fin',
      'Fin',
      toggle('Has a fin', fin !== null, (design, isOn) => ({ ...design, fin: isOn ? trainer.fin : null })),
      ...(fin ? [row('Place', place), ...rows(finFields[fin.place]), airfoil('fin'), weight('fin')] : []),
    ),
    group('trim', 'Trim', ...rows([elevatorField])),
    group('fuselage', 'Fuselage', ...rows(fuselageFields)),
    ...(hasMotor(design) ? [group('motor', 'Motor', ...rows(motorFields))] : []),
    group(
      'parts',
      'Equipment',
      ...parts.map((_, index) => partGroup(store, index, updates)),
      button(
        'Add a part',
        change((design) => ({
          ...design,
          parts: [
            ...design.parts,
            { name: 'New part', kind: 'other', mass: 0.01, position: [0, 0, design.fuselage.z], size: [0.03, 0.02, 0.02] },
          ],
        })),
      ),
    ),
  ];
}

function partGroup(store: DesignStore, index: number, updates: Update[]): HTMLElement {
  const edit = (values: Partial<Design['parts'][number]>) =>
    store.commit({
      ...store.design,
      parts: store.design.parts.map((part, i) => (i === index ? { ...part, ...values } : part)),
    });
  const title = el('span');
  const name = el('input', { type: 'text', maxLength: 100 });
  name.onchange = () => edit({ name: name.value.trim() || 'Part' });
  const kind = select(
    PART_KINDS.map((id): [typeof id, string] => [id, id.charAt(0).toUpperCase() + id.slice(1)]),
    (id) => edit({ kind: id }),
  );
  updates.push(({ parts }) => {
    const part = parts[index];
    title.textContent = `${part.name}, ${Math.round(kgToG(part.mass))} g`;
    name.value = part.name;
    kind.value = part.kind;
  });
  const remove = button('Remove', () =>
    store.commit({ ...store.design, parts: store.design.parts.filter((_, i) => i !== index) }),
  );
  const box = group(
    `part-${index}`,
    title,
    row('Name', name),
    row('Kind', kind),
    ...partFields(index).map((field) => numberRow(store, field, updates)),
    remove,
  );
  box.classList.add('nested');
  return box;
}

function numberRow(store: DesignStore, field: Field, updates: Update[]): HTMLElement {
  const { unit, range } = field;
  const [min, max] = range.map((value) => Number(unit.fromSi(value).toFixed(unit.digits)));
  const input = el('input', { type: 'number', step: String(unit.step), min: String(min), max: String(max) });
  // 'input' comes with every key, 'change' when the number is finished.
  const read = () => {
    const value = input.valueAsNumber; // NaN when empty, which fails both comparisons
    return value >= min && value <= max ? value : null;
  };
  input.oninput = () => {
    const value = read();
    input.classList.toggle('invalid', value === null);
    if (value !== null) store.preview(field.set(store.design, unit.toSi(value)));
  };
  input.onchange = () => {
    input.classList.remove('invalid');
    store.commit();
    show(store.design);
  };
  const show = (design: Design) => {
    // Rounding -0.04 to one digit would show "-0.0".
    input.value = String(Number(unit.fromSi(field.get(design)).toFixed(unit.digits)) + 0);
  };
  updates.push((design) => {
    if (document.activeElement !== input) show(design);
  });
  const limits = `${min} to ${max} ${unit.label}`;
  return row(field.label, input, el('span', { className: 'unit' }, unit.label), limits);
}

function row(label: string, control: HTMLElement, unit: HTMLElement | null = null, title = ''): HTMLElement {
  return el('label', { className: 'row', title }, el('span', {}, label), control, ...(unit ? [unit] : []));
}

function group(id: string, title: string | HTMLElement, ...children: HTMLElement[]): HTMLDetailsElement {
  return el('details', { id }, el('summary', {}, title), ...children);
}
