import type { ThrowsReply } from './throws.worker.ts';
import { type Series, ThrowsQueue } from './throwsQueue.ts';

/** More threads than this hardly help, and the page needs some of the computer too. */
const MOST_WORKERS = 8;

/** Shares the throws among several threads and reports whenever some of them land. */
export class ThrowsClient {
  readonly #queue = new ThrowsQueue();
  readonly #onResults: () => void;
  /** Made with the first request, then they wait for more. */
  #workers: Worker[] = [];
  readonly #idle: Worker[] = [];

  constructor(onResults: () => void) {
    this.#onResults = onResults;
  }

  want(list: readonly Series[], count: number): void {
    this.#queue.want(list, count);
    if (this.#workers.length === 0) {
      const count = Math.max(1, Math.min(MOST_WORKERS, navigator.hardwareConcurrency - 1));
      this.#workers = Array.from(
        { length: count },
        () => new Worker(new URL('./throws.worker.ts', import.meta.url), { type: 'module' }),
      );
      this.#idle.push(...this.#workers);
    }
    for (const worker of this.#idle.splice(0)) this.#feed(worker);
  }

  results(series: Series): ReturnType<ThrowsQueue['results']> {
    return this.#queue.results(series);
  }

  #feed(worker: Worker): void {
    const work = this.#queue.next();
    if (!work) {
      this.#idle.push(worker);
      return;
    }
    const finish = (reply: ThrowsReply) => {
      work.done(reply);
      this.#feed(worker);
      this.#onResults();
    };
    worker.onmessage = ({ data }: MessageEvent<ThrowsReply>) => finish(data);
    worker.onerror = ({ message }) => finish({ error: message || 'The calculation could not start' });
    worker.postMessage(work.request);
  }
}
