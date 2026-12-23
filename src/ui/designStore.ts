import type { Design } from '../core/design.ts';

/**
 * The design on the screen, with undo and redo. Designs are never changed in place, every edit
 * makes a new one, so the history is only a list of them.
 */
export class DesignStore {
  #past: Design[] = [];
  #future: Design[] = [];
  #committed: Design;
  #current: Design;
  readonly #listeners = new Set<(design: Design) => void>();

  constructor(design: Design) {
    this.#committed = design;
    this.#current = design;
  }

  get design(): Design {
    return this.#current;
  }
  get canUndo(): boolean {
    return this.#past.length > 0;
  }
  get canRedo(): boolean {
    return this.#future.length > 0;
  }

  /** Calls the listener now and after every change. */
  subscribe(listener: (design: Design) => void): void {
    this.#listeners.add(listener);
    listener(this.#current);
  }

  /** Shows a design without a step in the history. Used many times during one drag. */
  preview(design: Design): void {
    this.#current = design;
    this.#notify();
  }

  /** Makes one step in the history from the last committed design to this one. */
  commit(design: Design = this.#current): void {
    this.#current = design;
    if (design !== this.#committed) {
      this.#past.push(this.#committed);
      if (this.#past.length > MOST_STEPS) this.#past.shift();
      this.#future = [];
      this.#committed = design;
    }
    this.#notify();
  }

  undo(): void {
    this.#travel(this.#past, this.#future);
  }
  redo(): void {
    this.#travel(this.#future, this.#past);
  }

  #travel(from: Design[], to: Design[]): void {
    const design = from.pop();
    if (!design) return;
    to.push(this.#committed);
    this.#committed = design;
    this.#current = design;
    this.#notify();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener(this.#current);
  }
}

const MOST_STEPS = 200;
