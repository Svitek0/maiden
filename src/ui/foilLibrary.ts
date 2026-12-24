import { type Airfoil, airfoilIds, airfoilName, CHORD_POINTS, type Contour, type OwnAirfoil, REYNOLDS } from '../core/airfoils.ts';
import { parseOwnAirfoil, parseShape } from '../core/design.ts';
import { ownAirfoil, type PolarRow } from '../core/foil/polar.ts';

// Airfoils made by the user. They stay in the browser and every design can use them.

export interface LibraryFoil {
  readonly name: string;
  readonly contour: Contour;
  /** The last version that has polars. While new ones are computed it is older than the contour, for a new airfoil it is null. */
  readonly airfoil: OwnAirfoil | null;
  /** Polars that are ready so far, one for every Reynolds number. */
  readonly rows: readonly (PolarRow | null)[];
  /** Why there are no polars. */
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
export const isReady = ({ airfoil, contour }: LibraryFoil): boolean => airfoil !== null && isSameShape(airfoil, contour);
/** Designs come from files and links, so the same airfoil can be there twice. */
export const isSameAirfoil = (a: Airfoil, b: Airfoil): boolean =>
  a === b || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));

const noRows = () => REYNOLDS.map(() => null);

export class FoilLibrary {
  /** Told when an airfoil gets new polars or a name, so that airplanes with the old one can follow. */
  onReplace: (before: OwnAirfoil, after: OwnAirfoil) => void = () => {};
  /** The Reynolds number whose polars come first. */
  first = 100_000;
  /** False when the browser refused to keep the airfoils. */
  isKept = true;

  #foils: Editable[];
  /** Airfoils without current polars, the last changed one first. */
  #waiting: Editable[];
  #running: { foil: Editable; stop: () => void } | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #storage: Pick<Storage, 'getItem' | 'setItem'>;
  readonly #compute: Compute;
  readonly #listeners = new Set<() => void>();

  constructor(storage: Pick<Storage, 'getItem' | 'setItem'>, compute: Compute) {
    this.#storage = storage;
    this.#compute = compute;
    this.#foils = this.#read();
    this.#waiting = this.#foils.filter((foil) => !isReady(foil));
    this.#plan(); // whatever was not finished the last time
  }

  get foils(): readonly LibraryFoil[] {
    return this.#foils;
  }
  get isBusy(): boolean {
    return this.#waiting.length > 0;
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
    let free = name;
    for (let i = 2; taken.has(free.toLowerCase()); i++) free = `${name.slice(0, LONGEST_NAME - 4)} ${i}`;
    return free;
  }

  /** `airfoil` is given when its polars are known already. */
  add(name: string, contour: Contour, airfoil: OwnAirfoil | null = null): LibraryFoil {
    const free = this.freeName(name);
    const foil: Editable = { name: free, contour, airfoil: airfoil && { ...airfoil, name: free }, rows: noRows(), problem: '' };
    this.#foils.unshift(foil);
    this.#changed(foil);
    return foil;
  }

  reshape(target: LibraryFoil, contour: Contour): void {
    const foil = this.#own(target);
    if (!foil || isSameShape(foil.contour, contour)) return;
    foil.contour = contour;
    this.#changed(foil);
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
    this.#forget(foil);
    this.#keep();
    this.#tell();
    return () => {
      foil.name = this.freeName(foil.name);
      this.#foils.splice(place, 0, foil);
      this.#changed(foil);
    };
  }

  /** Takes over what another tab of the browser has kept. Edits that are not finished here stay. */
  refresh(): void {
    const kept = this.#read();
    const mine = new Map(this.#foils.map((foil) => [foil.name, foil]));
    const unfinished = this.#waiting.filter((foil) => !kept.some(({ name }) => name === foil.name));
    this.#foils = [
      ...unfinished,
      ...kept.map((foil) => {
        const old = mine.get(foil.name);
        return old ? (this.#waiting.includes(old) ? old : Object.assign(old, foil)) : foil;
      }),
    ];
    this.#tell();
  }

  #own(foil: LibraryFoil): Editable | undefined {
    return this.#foils.find((one) => one === foil);
  }

  #changed(foil: Editable): void {
    this.#forget(foil);
    [foil.rows, foil.problem] = [noRows(), ''];
    if (!isReady(foil)) this.#waiting.unshift(foil);
    this.#keep();
    this.#plan();
    this.#tell();
  }

  #forget(foil: Editable): void {
    // The one that is changed now goes first, so any other work waits.
    this.#running?.stop();
    if (this.#running) this.#running.foil.rows = noRows();
    this.#running = null;
    this.#waiting = this.#waiting.filter((one) => one !== foil);
  }

  #plan(): void {
    clearTimeout(this.#timer);
    if (this.#waiting.length > 0) this.#timer = setTimeout(() => this.#start(), PATIENCE);
  }

  #start(): void {
    const foil = this.#waiting[0];
    if (!foil || this.#running) return;
    const rows: (PolarRow | null)[] = noRows();
    const done = (problem: string) => {
      this.#running = null;
      this.#waiting = this.#waiting.filter((one) => one !== foil);
      foil.problem = problem;
      if (problem === '') {
        const before = foil.airfoil;
        try {
          foil.airfoil = ownAirfoil(foil.name, foil.contour, rows as PolarRow[]);
          this.#keep();
          if (before) this.onReplace(before, foil.airfoil);
        } catch (error) {
          foil.problem = error instanceof Error ? error.message : String(error);
        }
      }
      this.#tell();
      this.#start();
    };
    this.#running = { foil, stop: () => {} };
    this.#running.stop = this.#compute(
      foil.contour,
      CALM_AIR,
      this.first,
      (index, row) => {
        rows[index] = row;
        foil.rows = [...rows];
        if (rows.includes(null)) this.#tell();
        else done('');
      },
      done,
    );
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
