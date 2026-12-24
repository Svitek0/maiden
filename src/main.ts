import './style.css';
import { reynoldsNumber } from './core/air.ts';
import { airfoilName, contourOf } from './core/airfoils.ts';
import type { Design } from './core/design.ts';
import { meanChord } from './core/designModel.ts';
import type { Mode, ModeName } from './core/modes.ts';
import type { Deflections } from './core/vlm.ts';
import { templates, trainer } from './core/templates.ts';
import { createThemeButton } from './theme.ts';
import { designFrom, linkTo } from './ui/designLink.ts';
import { createDesignPanel } from './ui/designPanel.ts';
import { DesignStore } from './ui/designStore.ts';
import { button, el, select } from './ui/dom.ts';
import { downloadDesign, openDesign, recallDesign, rememberDesign } from './ui/files.ts';
import { openExport } from './ui/exportDialog.ts';
import { FoilLibrary, isSameAirfoil, LIBRARY_KEY } from './ui/foilLibrary.ts';
import { createFoilScreen, type FoilPart } from './ui/foilScreen.ts';
import { createFlightScreen } from './ui/flightScreen.ts';
import { createGraphsScreen } from './ui/graphsScreen.ts';
import { createLogo } from './ui/logo.ts';
import { createModesPanel, modeSentence } from './ui/modesPanel.ts';
import { createResultsPanel } from './ui/resultsPanel.ts';
import { createSheetScreen } from './ui/sheetScreen.ts';
import { createThrowsScreen } from './ui/throwsScreen.ts';
import { createTour } from './ui/tour.ts';
import { createTunnelScreen } from './ui/tunnelScreen.ts';
import { createTrialPanel } from './ui/trialPanel.ts';
import { createValidationScreen } from './ui/validationScreen.ts';
import { AirplaneView, HAS_HANDLES } from './view/airplaneView.ts';
import { playbackOf, rateText } from './view/playback.ts';
import { AnalysisClient } from './workers/analysisClient.ts';
import { computePolars } from './workers/foilClient.ts';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('Missing #app element in index.html');

const recalled = recallDesign();
const store = new DesignStore(recalled ?? trainer);
const scene = el('div', { className: 'scene' });
const stage = el('main', { className: 'stage' }, scene);
const modes = createModesPanel((mode) => {
  play(mode.name === playing ? null : mode);
  scene.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); // on a phone the list is far below
});
const results = createResultsPanel(modes);
const message = el('p', { className: 'message', role: 'alert', hidden: true });
const notice = el('p', { className: 'notice', role: 'status' });
const themeButton = createThemeButton();
themeButton.classList.add('theme');

function complain(text: string, error?: unknown): void {
  message.textContent = `${text} ${error instanceof Error ? error.message : ''}`;
  message.hidden = false;
}

function load(design: Design): void {
  trial.release();
  play(null);
  store.commit(design);
  view.look('3d');
}

const startFrom = select(
  [['', 'Start from…'], ...templates.map(({ name }): [string, string] => [name, name])],
  (chosen) => {
    const template = templates.find(({ name }) => name === chosen);
    startFrom.value = '';
    if (template) load(template);
  },
);
startFrom.ariaLabel = 'Start from a template';

const name = el('input', { type: 'text', maxLength: 100, className: 'name', ariaLabel: 'Name of the design' });
name.onchange = () => store.commit({ ...store.design, name: name.value.trim() || 'My airplane' });
const undo = button('Undo', () => store.undo(), 'Ctrl or Cmd + Z');
const redo = button('Redo', () => store.redo(), 'Ctrl or Cmd + Shift + Z');
const open = button('Open', () => {
  message.hidden = true;
  openDesign().then(
    (design) => design && load(design),
    (error: unknown) => complain('The file was not opened.', error),
  );
}, 'A saved design, or a project from XFLR5 (.xfl)');

const copyLink = button(
  'Copy link',
  () => {
    message.hidden = true;
    const link = linkTo(store.design, location.origin + location.pathname);
    // Safari allows this only right after the click, so it gets a promise instead of waiting for the link.
    const copying = navigator.clipboard?.write([new ClipboardItem({ 'text/plain': link })]);
    (copying ?? Promise.reject(new Error('No clipboard without https'))).then(
      () => {
        copyLink.textContent = 'Copied';
        setTimeout(() => (copyLink.textContent = 'Copy link'), 2000);
      },
      async () => {
        history.replaceState(null, '', await link);
        complain('The browser did not allow copying. The link is in the address bar.');
      },
    );
  },
  'The whole airplane is in the link. Nothing is sent to a server.',
);

/** Opens the design from the address. It is a step in the history, so nobody loses their own airplane. */
async function openLink(): Promise<void> {
  try {
    const design = await designFrom(location.hash);
    if (!design) return;
    const hasOwn = recalled !== null || store.canUndo;
    load(design);
    if (hasOwn) notice.textContent = 'Opened from a link. Undo brings back your airplane.';
  } catch (error) {
    complain('The link was not opened.', error);
  }
  // Otherwise a reload would throw away the changes made since.
  history.replaceState(null, '', location.pathname);
}

const editor = el('div', { className: 'editor' });
/** Covers the editor with another screen. */
function cover(start: () => void): void {
  message.hidden = true;
  play(null);
  try {
    start();
    editor.inert = true; // nothing below the other screen may take keys or focus
  } catch (error) {
    complain('It cannot fly yet.', error);
  }
}
const opener = (label: string, title: string, start: () => void) => button(label, () => cover(start), title);
const backTo = (from: () => HTMLButtonElement) => () => {
  editor.inert = false;
  from().focus();
};
const backFromFlight = backTo(() => fly);
const flightScreen = createFlightScreen(() => {
  backFromFlight();
  tour.tell('landed');
});
const throwsScreen = createThrowsScreen(backTo(() => firstFlight));
const fly = opener('Fly', '', () => flightScreen.fly(store.design));
fly.className = 'fly';
const firstFlight = opener('First flight', 'Many throws with small errors in building and throwing', () =>
  throwsScreen.open(store.design),
);

const tour = createTour(store, { canDrag: HAS_HANDLES, load, fly: () => fly.click() });
stage.append(tour.element);

const graphsScreen = createGraphsScreen(backTo(() => graphs));
const graphs = opener('Graphs', 'Lift, drag and moment at every angle', () => graphsScreen.open(store.design));
/** Reynolds number of the wing in the last level flight. */
let wingReynolds: number | null = null;
const library = new FoilLibrary(localStorage, computePolars);
// The airplane carries its airfoils with it, so a changed one has to be handed over.
library.onReplace = (before, after) => {
  const parts = (['wing', 'tail', 'fin'] as const).flatMap((key) => {
    const part = store.design[key];
    return part && isSameAirfoil(part.airfoil, before) ? [[key, { ...part, airfoil: after }] as const] : [];
  });
  if (parts.length > 0) store.commit({ ...store.design, ...Object.fromEntries(parts) });
};
window.addEventListener('storage', ({ key }) => key === LIBRARY_KEY && library.refresh());
const tunnelScreen = createTunnelScreen(library);
const foilScreen = createFoilScreen(store, library, backTo(() => airfoils), (name, contour) => {
  foilScreen.element.inert = true;
  tunnelScreen.open({ name, contour }, wingReynolds, () => (foilScreen.element.inert = false));
});
const editAirfoil = (part: FoilPart | null) => cover(() => foilScreen.open(part, wingReynolds));
const airfoils = button('Airfoils', () => editAirfoil(null), 'Your own airfoils, their shape, polars and the air around them');
const tunnel = opener('Wind tunnel', 'Watch the air flow around the airfoil of the wing', () => {
  const { airfoil } = store.design.wing;
  tunnelScreen.open({ name: airfoilName(airfoil), contour: contourOf(airfoil) }, wingReynolds, backTo(() => tunnel));
});
const sheetScreen = createSheetScreen(backTo(() => exporting));
const exporting = button(
  'Export',
  () => openExport(store.design, () => cover(() => sheetScreen.open(store.design))),
  'Models for CAD and printing, a sheet with drawings',
);
const validationScreen = createValidationScreen(backTo(() => validation));
const validation = opener('Validation', 'A real airplane in XFLR5 and here', () => validationScreen.open());

app.append(editor, flightScreen.element, throwsScreen.element, graphsScreen.element, foilScreen.element, tunnelScreen.element, sheetScreen.element, validationScreen.element);
editor.append(
  el(
    'header',
    {},
    el('h1', {}, createLogo(), 'Wingmesh'),
    fly,
    firstFlight,
    graphs,
    airfoils,
    tunnel,
    name,
    startFrom,
    undo,
    redo,
    open,
    button('Save', () => downloadDesign(store.design), 'To a file'),
    exporting,
    copyLink,
    validation,
    button('Tour', () => tour.start(), 'A heavy tail in one minute'),
    message,
    notice,
    themeButton,
  ),
  createDesignPanel(store, library, editAirfoil),
  stage,
  results.element,
);

const view = new AirplaneView(scene, store.design, {
  preview: (design) => store.preview(design),
  commit: () => store.commit(),
});
const trial = createTrialPanel(() => update(store.design));
const airPanel = el(
  'section',
  { className: 'air-panel', hidden: true, ariaLabel: 'Airflow' },
  trial.element,
  el(
    'p',
    { className: 'air-key' },
    el('span', { className: 'above' }, 'Above the wing'),
    el('span', { className: 'below' }, 'Below it'),
    'Ideal flow, it never separates.',
  ),
);
function toggleAirflow(): void {
  airPanel.hidden = !airPanel.hidden;
  air.ariaPressed = String(!airPanel.hidden);
  trial.release(); // nothing may stay changed by sliders that are not visible
  update(store.design);
}
const air = button('Airflow', () => {
  play(null);
  toggleAirflow();
});
air.ariaPressed = 'false';

stage.append(
  el(
    'div',
    { className: 'views' },
    button('3D', () => view.look('3d')),
    button('Top', () => view.look('top')),
    button('Side', () => view.look('side')),
    air,
  ),
  airPanel,
);

const motionName = el('strong');
const motionText = el('span');
const motionRate = el('p');
const motionPanel = el(
  'section',
  { className: 'air-panel', hidden: true, ariaLabel: 'Motion' },
  el('p', {}, motionName, ' ', motionText),
  motionRate,
  button('Stop', () => play(null)),
);
stage.append(motionPanel);
let playing: ModeName | null = null;

/** Repeats one motion of the airplane, or stops it with null. */
function play(mode: Mode | null): void {
  playing = mode?.name ?? null;
  modes.mark(playing);
  motionPanel.hidden = mode === null;
  if (!mode) {
    view.play(null);
    return;
  }
  // Both use the same corner, and the air belongs to steady flight.
  if (!airPanel.hidden) toggleAirflow();
  const playback = playbackOf(mode, 0.4 * store.design.wing.span);
  motionName.textContent = `${mode.name}.`;
  motionText.textContent = modeSentence(mode);
  motionRate.textContent = `${rateText(playback.rate)}. The size is only for show.`;
  view.play(playback);
}

const analysis = new AnalysisClient((reply, design) => {
  results.show(reply, design);
  const speed = 'results' in reply ? reply.results.airflow.speed : null;
  const { rootChord, tipChord } = design.wing;
  wingReynolds = speed && reynoldsNumber(speed, meanChord(rootChord, tipChord));
  // An older design may still have been on its way here.
  if ('results' in reply && design === store.design) tour.tell(reply.results.advice.length === 0 ? 'balanced' : 'unbalanced');
  const airflow = 'results' in reply ? reply.results.airflow : null;
  trial.show(airflow, design);
  view.showBalance('results' in reply ? reply.results.performance : null);
  view.showStreamlines(airflow?.streamlines ?? []);
  view.deflect(deflections(store.design));
  if (playing) {
    // The design may have changed under the motion.
    const found = 'results' in reply ? reply.results.performance.dynamics?.modes.find(({ name }) => name === playing) : null;
    play(found ?? null);
  }
});

/** With the airflow the controls stand as in the flight that is shown, otherwise at rest. */
const deflections = (design: Design): Deflections => {
  if (airPanel.hidden) return { elevator: design.elevatorNeutral };
  const { elevator, aileron } = trial.angles;
  return { elevator, aileron };
};

function update(design: Design): void {
  view.deflect(deflections(design));
  analysis.request({ design, withStreamlines: !airPanel.hidden, angles: trial.chosen });
}

store.subscribe((design) => {
  message.hidden = true;
  notice.textContent = '';
  view.show(design);
  update(design);
  rememberDesign(design);
  if (document.activeElement !== name) name.value = design.name;
  undo.disabled = !store.canUndo;
  redo.disabled = !store.canRedo;
});

document.addEventListener('keydown', (event) => {
  if (editor.inert || !(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'z') return;
  // In a text the browser takes back the typing itself.
  if (event.target instanceof HTMLInputElement && event.target.type === 'text') return;
  event.preventDefault();
  if (event.shiftKey) store.redo();
  else store.undo();
});

window.addEventListener('hashchange', () => void openLink());
if (location.hash) void openLink();
else if (!recalled) tour.offer();
