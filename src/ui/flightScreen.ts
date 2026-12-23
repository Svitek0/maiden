import type { Design } from '../core/design.ts';
import { createFlightModel, Flight, type FlightModel, handLaunch, STEP } from '../core/flight.ts';
import { analyze } from '../core/performance.ts';
import { rotate } from '../core/quaternion.ts';
import { degToRad } from '../core/units.ts';
import type { Vec3 } from '../core/vec3.ts';
import { changeWind, createWind, type WindField } from '../core/wind.ts';
import { type CameraName, FlightView } from '../view/flightView.ts';
import { el } from './dom.ts';
import { type FlightCommand, FlightControls } from './flightControls.ts';
import { createFlightHud, FIRST_WEATHER } from './flightHud.ts';

/** North is along the runway. The wind comes a little from the side, as it usually does. */
const HEADING = 0;
const WIND_FROM = degToRad(20);
const WIND_SOCK: Vec3 = [0, 0, -3];
/** After a pause of the browser the flight goes on, it does not jump ahead [s]. */
const LONGEST_FRAME = 0.1;

export interface FlightScreen {
  element: HTMLElement;
  /** Throws the airplane. Fails when the design cannot fly at all. */
  fly(design: Design): void;
}

/** The whole window for flying. It covers the editor, which waits below as it was. */
export function createFlightScreen(onEdit: () => void): FlightScreen {
  const scene = el('div', { className: 'flight-scene' });
  const element = el('div', { className: 'flight', hidden: true });
  let view: FlightView | null = null;
  let airplane: { model: FlightModel; launch: ReturnType<typeof handLaunch>; stallSpeed: number } | null = null;
  let flight: Flight | null = null;
  let camera: CameraName = 'chase';
  let isPaused = false;
  /** Nobody can press a button and hold the sticks at the same moment, so on a touch screen the flight waits. */
  let isWaiting = false;
  let weather: { speed: number; gusts: number } = FIRST_WEATHER;
  let weatherTimer = 0;
  let frame = 0;
  let last = 0;
  /** Time that passed on the screen but not yet in the flight [s]. */
  let behind = 0;
  let stall = new Float64Array();

  /** From a key, a gamepad or a button on the screen. */
  function command(name: FlightCommand): void {
    if (name === 'restart') restart();
    else if (name === 'edit') leave();
    else if (name === 'camera') camera = camera === 'pilot' ? 'chase' : 'pilot';
    else if (isWaiting) isWaiting = false;
    else if (flight?.outcome === 'flying') {
      isPaused = !isPaused;
      isWaiting = !isPaused && controls.source === 'touch';
    }
  }
  const controls = new FlightControls(command, matchMedia('(pointer: coarse)').matches ? 'touch' : 'keyboard');
  const hud = createFlightHud({
    command,
    weather(speed, gusts) {
      weather = { speed, gusts };
      // A slider that is being dragged would make a new wind many times a second.
      clearTimeout(weatherTimer);
      weatherTimer = window.setTimeout(() => {
        if (flight) flight.wind = changeWind(flight.wind, newWind(), flight.state.time);
      }, 200);
    },
  });
  controls.watchThumbs(hud.zones);
  element.append(scene, hud.element);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !isWaiting && flight?.outcome === 'flying') isPaused = true;
  });

  const newWind = (): WindField | null =>
    createWind({ ...weather, from: WIND_FROM, seed: Math.floor(Math.random() * 2 ** 32) });

  function restart(): void {
    if (!airplane) return;
    flight = new Flight(airplane.model, airplane.launch, newWind());
    clearTimeout(weatherTimer);
    isPaused = false;
    behind = 0;
    view?.start(airplane.model, HEADING);
    controls.start(airplane.launch.throttle);
    isWaiting = controls.source === 'touch';
  }

  function leave(): void {
    cancelAnimationFrame(frame);
    controls.stop();
    clearTimeout(weatherTimer);
    flight = null;
    element.hidden = true;
    onEdit();
  }

  function draw(now: number): void {
    frame = requestAnimationFrame(draw);
    const elapsed = Math.min(LONGEST_FRAME, Math.max(0, (now - last) / 1000));
    last = now;
    const thumbs = { left: controls.thumb('left'), right: controls.thumb('right') };
    if (controls.source !== 'touch' || thumbs.left || thumbs.right) isWaiting = false;
    const dt = isPaused || isWaiting ? 0 : elapsed;
    const sticks = controls.read(dt); // may restart the flight or leave it
    if (!flight || !airplane) return;

    behind += dt;
    for (; behind >= STEP; behind -= STEP) flight.step(sticks);

    const { state } = flight;
    // On the grass every strip is stalled, which means nothing. A wreck keeps the colors of its fall.
    if (!flight.touching) stall = flight.stall.slice();
    else if (flight.outcome !== 'crashed') stall.fill(0);
    const { surfaceOfStrip } = airplane.model.strips.mesh;
    const wing = surfaceOfStrip.lastIndexOf(0) + 1; // strips from the left tip to the right one
    const worst = (from: number, to: number) => stall.subarray(from, to).reduce((a, b) => Math.max(a, b), 0);
    view?.draw({
      state,
      stall,
      throttle: flight.outcome === 'flying' ? sticks.throttle : 0,
      wind: flight.wind?.at(WIND_SOCK, state.time) ?? [0, 0, 0],
      camera,
      dt,
    });
    hud.show({
      airspeed: flight.airspeed,
      stallSpeed: airplane.stallSpeed,
      height: -state.position[2],
      climb: -rotate(state.attitude, state.velocity)[2],
      loadFactor: flight.loadFactor,
      sticks,
      stallLeft: worst(0, wing / 2),
      stallRight: worst(wing / 2, wing),
      windSpeed: weather.speed,
      outcome: flight.outcome,
      isPaused,
      isWaiting,
      source: controls.source,
      thumbs,
      camera,
    });
  }

  return {
    element,
    fly(design) {
      const { stall } = analyze(design);
      const model = createFlightModel(design);
      airplane = { model, launch: handLaunch(model, stall.speed, HEADING), stallSpeed: stall.speed };
      view ??= new FlightView(scene); // fails without WebGL, so the editor has to stay in sight until here
      element.hidden = false;
      restart();
      last = performance.now();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    },
  };
}
