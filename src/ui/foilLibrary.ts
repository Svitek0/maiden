import { type Airfoil, airfoilIds, airfoilName, CHORD_POINTS, type Contour, type OwnAirfoil, REYNOLDS } from '../core/airfoils.ts';
import { parseOwnAirfoil, parseShape } from '../core/design.ts';
import { ownAirfoil, type PolarRow } from '../core/foil/polar.ts';

// Airfoils made by the user. Each has a drawing and a saved version. The drawing is kept in the browser
// with every change, so nothing is ever lost. Airplanes use only the saved version, and only a drawing
// that has polars can be saved.

export interface LibraryFoil {
  readonly name: string;
  /** The drawing. */
  readonly contour: Contour;
  /** The saved version with its polars. Null until the first save. */
  readonly airfoil: OwnAirfoil | null;
  /** Polars of the drawing that are ready so far, one for every Reynolds number. */
  readonly rows: readonly (PolarRow | null)[];
  /** Why the drawing cannot be saved. Empty when it can, or when it is not known yet. */
  readonly problem: string;
}

type Editable = { -readonly [key in keyof LibraryFoil]: LibraryFoil[key] };

/** Computes the polars of one airfoil and returns a function that stops it. */
export type Compute = (
  contour: Contour,
  critical: number,
  first: number,
  onRow: (index: number, row: PolarRow) => void,
  onError: (message: string) => void,
) => () => void;

export const LIBRARY_KEY = 'wingmesh.airfoils';
const FORMAT = 'wingmesh-airfoils';
/** The table and all airplanes use calm air. */
export const CALM_AIR = 9;
/** Edits come one after another. The polars wait until they stop [ms]. */
const PATIENCE = 500;
export const LONGEST_NAME = 60;

const isEqual = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((value, i) => value === b[i]);
export const isSameShape = (a: Pick<Contour, 'upper' | 'lower'>, b: Pick<Contour, 'upper' | 'lower'>): boolean =>
  isEqual(a.upper, b.upper) && isEqual(a.lower, b.lower);
export const isSaved = ({ airfoil, contour }: LibraryFoil): boolean => airfoil !== null && isSameShape(airfoil, contour);
/** Designs come from files and links, so the same airfoil can be there twice. */
export const isSameAirfoil = (a: Airfoil, b: Airfoil): boolean =>
  a === b || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));

const noRows = () => REYNOLDS.map(() => null);

/** Polars of one shape that are being computed or wait for their turn. */
interface Job {
  foil: Editable;
  contour: Contour;
  rows: (PolarRow | null)[];
  /** Those who asked for a save. Without them the polars are only to look at. */
  askers: ((isSaved: boolean) => void)[];
}

export class FoilLibrary {
  /** Told when an airfoil is saved again or gets a new name, so that airplanes with the old one can follow. */
  onReplace: (before: OwnAirfoil, after: OwnAirfoil) => void = () => {};
  /** The Reynolds number whose polars come first. */
  first = 100_000;
  /** False when the browser refused to keep the airfoils. */
  isKept = true;

  #foils: Editable[];
  /** The one on the screen. Its polars are computed without asking. */
  #open: Editable | null = null;
  #saves: Job[] = [];
  #running: (Job & { stop: () => void }) | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #storage: Pick<Storage, 'getItem' | 'setItem'>;
  readonly #compute: Compute;
  readonly #listeners = new Set<() => void>();

  constructor(storage: Pick<Storage, 'getItem' | 'setItem'>, compute: Compute) {
    this.#storage = storage;
    this.#compute = compute;
    this.#foils = this.#read();
  }

  get foils(): readonly LibraryFoil[] {
    return this.#foils;
  }
  get isBusy(): boolean {
    return this.#running !== null || this.#saves.length > 0 || this.#isLookWanted();
  }
  isSaving(foil: LibraryFoil): boolean {
    return this.#jobs().some((job) => job.foil === foil && job.askers.length > 0);
  }

  subscribe(listener: () => void): void {
    this.#listeners.add(listener);
  }

  /** The name with a number behind it when there already is such an airfoil. */
  freeName(wanted: string, self: LibraryFoil | null = null): string {
    const name = wanted.trim().slice(0, LONGEST_NAME) || 'My airfoil';
    const taken = new Set([
      ...airfoilIds.map(airfoilName),
      ...this.#foils.filter((foil) => foil !== self).map((foil) => foil.name),
    ].map((other) => other.toLowerCase()));
    // A copy of "Mine 2" is "Mine 3", but NACA 2412 is not the airfoil number 2412 of its kind.
    const [, base, number] = /^(.*) (\d+)$/.exec(name) ?? [];
    const isNumbered = base !== undefined && taken.has(base.toLowerCase());
    let free = name;
    for (let i = isNumbered ? Number(number) : 2; taken.has(free.toLowerCase()); i++) free = `${(isNumbered ? base : name).slice(0, LONGEST_NAME - 4)} ${i}`;
    return free;
  }

  /** Tells which airfoil is on the screen, null for none. */
  open(target: LibraryFoil | null): void {
    const foil = target ? (this.#own(target) ?? null) : null;
    if (foil === this.#open) return;
    this.#open = foil;
    this.#dropLook();
    this.#plan();
  }

  /** A new drawing. `airfoil` is its saved version, when it has one from the start. */
  add(name: string, contour: Contour, airfoil: OwnAirfoil | null = null): LibraryFoil {
    const free = this.freeName(name);
    const foil: Editable = { name: free, contour, airfoil: airfoil && { ...airfoil, name: free }, rows: noRows(), problem: '' };
    this.#foils.unshift(foil);
    this.#keep();
    this.#tell();
    return foil;
  }

  reshape(target: LibraryFoil, contour: Contour): void {
    const foil = this.#own(target);
    if (!foil || isSameShape(foil.contour, contour)) return;
    [foil.contour, foil.rows, foil.problem] = [contour, noRows(), ''];
    this.#dropLook();
    this.#keep();
    this.#plan();
    this.#tell();
  }

  /**
   * Makes the drawing as it is now the version that airplanes use. That may take a while, because first it
   * needs polars. The answer is false when it has none, then `problem` says why, and the last version stays.
   */
  save(target: LibraryFoil): Promise<boolean> {
    const foil = this.#own(target);
    if (!foil || foil.problem !== '') return Promise.resolve(false);
    if (isSaved(foil)) return Promise.resolve(true);
    return new Promise((resolve) => {
      const known = this.#jobs().find((job) => job.foil === foil && isSameShape(job.contour, foil.contour));
      if (known) {
        known.askers.push(resolve); // the polars that were only to look at are to be saved now
        this.#tell();
        return;
      }
      const job: Job = { foil, contour: foil.contour, rows: [...foil.rows], askers: [resolve] };
      if (!job.rows.includes(null)) {
        this.#finish(job, '');
        return;
      }
      this.#saves.push({ ...job, rows: noRows() });
      this.#dropLook();
      this.#start();
      this.#tell();
    });
  }

  rename(target: LibraryFoil, name: string): void {
    const foil = this.#own(target);
    if (!foil) return;
    foil.name = this.freeName(name, foil);
    const before = foil.airfoil;
    if (before) {
      foil.airfoil = { ...before, name: foil.name };
      this.onReplace(before, foil.airfoil);
    }
    this.#keep();
    this.#tell();
  }

  /** Returns a function that puts it back. */
  remove(target: LibraryFoil): () => void {
    const foil = this.#own(target);
    if (!foil) return () => {};
    const place = this.#foils.indexOf(foil);
    this.#foils.splice(place, 1);
    if (this.#open === foil) this.#open = null;
    const gone = this.#jobs().filter((job) => job.foil === foil);
    if (this.#running?.foil === foil) this.#stop();
    this.#saves = this.#saves.filter((job) => job.foil !== foil);
    for (const { askers } of gone) for (const answer of askers) answer(false);
    this.#plan();
    this.#keep();
    this.#tell();
    return () => {
      foil.name = this.freeName(foil.name);
      this.#foils.splice(place, 0, foil);
      this.#keep();
      this.#tell();
    };
  }

  /** Takes over what another tab of the browser has kept. The airfoils that are worked on here stay. */
  refresh(): void {
    const kept = this.#read();
    const mine = new Map(this.#foils.map((foil) => [foil.name, foil]));
    const isMine = (foil: Editable) => (foil === this.#open && !isSaved(foil)) || this.isSaving(foil);
    const unfinished = this.#foils.filter((foil) => isMine(foil) && !kept.some(({ name }) => name === foil.name));
    this.#foils = [
      ...unfinished,
      ...kept.map((foil) => {
        const old = mine.get(foil.name);
        return old ? (isMine(old) ? old : Object.assign(old, foil)) : foil;
      }),
    ];
    this.#tell();
  }

  #own(foil: LibraryFoil): Editable | undefined {
    return this.#foils.find((one) => one === foil);
  }

  #jobs(): Job[] {
    return this.#running ? [this.#running, ...this.#saves] : this.#saves;
  }

  #isLookWanted(): boolean {
    return this.#open !== null && !isSaved(this.#open) && this.#open.problem === '' && this.#open.rows.includes(null);
  }

  #stop(): void {
    this.#running?.stop();
    this.#running = null;
  }

  /** Stops polars that nobody waits for: of another shape, or when there is something to save. */
  #dropLook(): void {
    const look = this.#running;
    if (!look || look.askers.length > 0) return;
    if (look.foil === this.#open && isSameShape(look.contour, look.foil.contour) && this.#saves.length === 0) return;
    if (isSameShape(look.contour, look.foil.contour)) look.foil.rows = noRows();
    this.#stop();
  }

  /** Edits come one after another, so the look waits until they stop. */
  #plan(): void {
    clearTimeout(this.#timer);
    if (this.#running || !(this.#saves.length > 0 || this.#isLookWanted())) return;
    this.#timer = setTimeout(() => this.#start(), PATIENCE);
  }

  /** Saves go first, one after another. */
  #start(): void {
    if (this.#running) return;
    const look = (): Job | undefined => (this.#isLookWanted() ? { foil: this.#open!, contour: this.#open!.contour, rows: noRows(), askers: [] } : undefined);
    const job = this.#saves.shift() ?? look();
    if (!job) return;
    clearTimeout(this.#timer);
    const running = Object.assign(job, { stop: () => {} });
    this.#running = running;
    const done = (problem: string) => {
      this.#running = null;
      this.#finish(running, problem);
    };
    running.stop = this.#compute(
      job.contour,
      CALM_AIR,
      this.first,
      (index, row) => {
        job.rows[index] = row;
        if (isSameShape(job.contour, job.foil.contour)) job.foil.rows = [...job.rows];
        if (job.rows.includes(null)) this.#tell();
        else done('');
      },
      done,
    );
  }

  #finish({ foil, contour, rows, askers }: Job, broken: string): void {
    let [made, problem]: [OwnAirfoil | null, string] = [null, broken];
    try {
      if (!problem) made = ownAirfoil(foil.name, contour, rows as PolarRow[]);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
    if (isSameShape(contour, foil.contour)) foil.problem = problem;
    if (made && askers.length > 0) {
      const before = foil.airfoil;
      foil.airfoil = made;
      this.#keep();
      if (before) this.onReplace(before, made);
    }
    this.#tell();
    for (const answer of askers) answer(made !== null);
    this.#plan();
  }

  #tell(): void {
    for (const listener of this.#listeners) listener();
  }

  #keep(): void {
    const airfoils = this.#foils.map(({ name, contour: { upper, lower }, airfoil }) => ({ name, upper, lower, airfoil }));
    try {
      this.#storage.setItem(LIBRARY_KEY, JSON.stringify({ format: FORMAT, version: 1, airfoils }));
      this.isKept = true;
    } catch (error) {
      console.warn('The airfoils were not saved in the browser', error);
      this.isKept = false;
    }
  }

  #read(): Editable[] {
    let saved: unknown;
    try {
      saved = JSON.parse(this.#storage.getItem(LIBRARY_KEY) ?? 'null');
    } catch (error) {
      console.warn('The saved airfoils could not be read', error);
    }
    const list = typeof saved === 'object' && saved !== null && 'airfoils' in saved && Array.isArray(saved.airfoils) ? saved.airfoils : [];
    return list.flatMap((item: unknown, i): Editable[] => {
      try {
        const { name, upper, lower } = parseShape(item, `airfoils[${i}]`);
        const known = (item as { airfoil?: unknown }).airfoil;
        const airfoil = known ? parseOwnAirfoil(known, `airfoils[${i}].airfoil`) : null;
        return [{ name, contour: { x: CHORD_POINTS, upper, lower }, airfoil, rows: noRows(), problem: '' }];
      } catch (error) {
        console.warn('One saved airfoil could not be read', error); // the others are fine
        return [];
      }
    });
  }
}
