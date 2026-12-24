import { type Contour, REYNOLDS } from '../core/airfoils.ts';
import type { FoilPicture, LostPicture } from '../core/foil/picture.ts';
import type { PolarRow } from '../core/foil/polar.ts';
import type { FoilReply, FoilRequest } from './foil.worker.ts';

const start = () => new Worker(new URL('./foil.worker.ts', import.meta.url), { type: 'module' });

/** Draws one angle after another. While it is busy only the newest request waits. */
export class FoilPainter {
  #worker: Worker | null = null;
  #isBusy = false;
  #waiting: FoilRequest | null = null;
  readonly #onPicture: (picture: FoilPicture | LostPicture | null) => void;

  /** Null comes only when the calculation itself broke. */
  constructor(onPicture: (picture: FoilPicture | LostPicture | null) => void) {
    this.#onPicture = onPicture;
  }

  /** The last picture is not the one that was asked for last. */
  get isBusy(): boolean {
    return this.#isBusy;
  }

  request(request: Extract<FoilRequest, { alpha: number }>): void {
    if (this.#isBusy) this.#waiting = request;
    else this.#send(request);
  }

  stop(): void {
    this.#worker?.terminate();
    [this.#worker, this.#isBusy, this.#waiting] = [null, false, null];
  }

  #send(request: FoilRequest): void {
    this.#worker ??= this.#create();
    this.#isBusy = true;
    this.#worker.postMessage(request);
  }

  #create(): Worker {
    const worker = start();
    const done = (picture: FoilPicture | LostPicture | null) => {
      const next = this.#waiting;
      [this.#isBusy, this.#waiting] = [false, null];
      if (next) this.#send(next);
      this.#onPicture(picture);
    };
    worker.onmessage = ({ data }: MessageEvent<FoilReply>) => done('picture' in data ? data.picture : null);
    worker.onerror = () => done(null);
    return worker;
  }
}

/** One of the threads stays free for the page. */
const MOST_WORKERS = 6;
const workerCount = () => Math.max(1, Math.min(MOST_WORKERS, (navigator.hardwareConcurrency || 4) - 1));

/**
 * Polars of one airfoil for every Reynolds number of the table, those closest to `first` before the
 * others. Every row comes as soon as it is ready. Returns a function that stops the work.
 */
export function computePolars(
  contour: Contour,
  critical: number,
  first: number,
  onRow: (index: number, row: PolarRow) => void,
  onError: (message: string) => void,
): () => void {
  const distance = (index: number) => Math.abs(Math.log(REYNOLDS[index] / first));
  const queue = REYNOLDS.map((_, index) => index).sort((a, b) => distance(a) - distance(b));
  const workers = Array.from({ length: Math.min(workerCount(), queue.length) }, start);
  const stop = () => workers.forEach((worker) => worker.terminate());
  for (const worker of workers) {
    let index: number | undefined;
    const next = () => {
      index = queue.shift();
      if (index === undefined) worker.terminate();
      else worker.postMessage({ contour, air: { reynolds: REYNOLDS[index], critical } } satisfies FoilRequest);
    };
    worker.onmessage = ({ data }: MessageEvent<FoilReply>) => {
      if ('row' in data) onRow(index!, data.row);
      else if ('error' in data) {
        stop();
        onError(data.error);
        return;
      }
      next();
    };
    worker.onerror = ({ message }) => {
      stop();
      onError(message || 'The calculation could not start');
    };
    next();
  }
  return stop;
}
