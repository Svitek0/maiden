import type { Design } from '../core/design.ts';
import type { XflrProject } from '../core/xflr5.ts';
import { type Imported, importPlane } from '../core/xflr5Design.ts';
import { button, el, select } from './dom.ts';

/**
 * Shows what changes on the way from XFLR5, before the current design is replaced. The user
 * picks an airplane when the project has more of them. Null when they change their mind.
 */
export function chooseImport(project: XflrProject): Promise<Design | null> {
  if (project.planes.length === 0) throw new Error('There is no airplane in this project.');

  let chosen: Imported | null = null;
  const notes = el('ul');
  const problem = el('p', { className: 'message', role: 'alert' });
  const accept = button('Open this airplane', () => dialog.close('open'));
  accept.className = 'fly';

  const show = (index: number) => {
    chosen = null;
    problem.textContent = '';
    try {
      chosen = importPlane(project, project.planes[index]);
    } catch (error) {
      problem.textContent = `This airplane cannot be opened. ${error instanceof Error ? error.message : ''}`;
    }
    notes.replaceChildren(...(chosen?.notes ?? []).map((note) => el('li', {}, note)));
    accept.disabled = chosen === null;
  };

  // Names can repeat, so the airplanes go by their order.
  const planes = select(
    project.planes.map(({ name }, i): [string, string] => [String(i), name || `Airplane ${i + 1}`]),
    (index) => show(Number(index)),
  );
  planes.ariaLabel = 'Airplane from the project';

  const dialog = el(
    'dialog',
    { className: 'dialog', ariaLabel: 'Airplane from XFLR5' },
    el('h2', {}, 'From XFLR5'),
    project.planes.length > 1 ? planes : el('p', {}, el('strong', {}, project.planes[0].name)),
    notes,
    problem,
    el('div', { className: 'dialog-buttons' }, accept, button('Cancel', () => dialog.close(''))),
  );
  document.body.append(dialog);
  show(0);

  return new Promise((resolve) => {
    // Escape closes it too, and then the return value stays empty.
    dialog.onclose = () => {
      dialog.remove();
      resolve(dialog.returnValue === 'open' && chosen ? chosen.design : null);
    };
    dialog.showModal();
  });
}
