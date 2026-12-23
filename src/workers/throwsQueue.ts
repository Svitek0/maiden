import type { ThrowResult } from '../core/throws.ts';
import type { ThrowsReply, ThrowsRequest } from './throws.worker.ts';

// Decides which throws come next and keeps the results. Knows nothing about threads, so it can be tested.

/** Everything that decides about the result, apart from the luck. */
export type Series = Omit<ThrowsRequest, 'seeds'>;

/** Throws in one message. Few, so that a change does not wait for old work. */
const BATCH = 4;
/** Every series gets this many throws before the first one gets more. */
const ROUND = 20;
/** Old results stay for a quick way back [series]. */
const KEPT = 60;

interface Entry {
  series: Series;
  /** By the seed, which starts at 1. Holes are still in the air. */
  results: (ThrowResult | undefined)[];
  started: number;
  error: string | null;
}

export class ThrowsQueue {
  readonly #entries = new Map<string, Entry>();
  #wanted: Entry[] = [];
  #count = 0;

  /** The first series are the most urgent. What is not in the list waits. */
  want(list: readonly Series[], count: number): void {
    this.#wanted = list.map((series) => this.#entry(series));
    this.#count = count;
    for (const [key, entry] of this.#entries) {
      if (this.#entries.size <= KEPT) break;
      if (!this.#wanted.includes(entry)) this.#entries.delete(key);
    }
  }

  /** The work for a free thread, or null when all is started. */
  next(): { request: ThrowsRequest; done(reply: ThrowsReply): void } | null {
    let best: Entry | null = null;
    const round = ({ started }: Entry) => Math.floor(started / ROUND);
    for (const entry of this.#wanted) {
      if (entry.error !== null || entry.started >= this.#count) continue;
      if (!best || round(entry) < round(best)) best = entry;
    }
    if (!best) return null;
    const entry = best;
    const size = Math.min(BATCH, this.#count - entry.started);
    const seeds = Array.from({ length: size }, (_, i) => entry.started + i + 1);
    entry.started += size;
    return {
      request: { ...entry.series, seeds },
      done(reply) {
        if ('error' in reply) entry.error = reply.error;
        else for (const result of reply.throws) entry.results[result.seed - 1] = result;
      },
    };
  }

  /** Finished throws by their seed, with holes. */
  results(series: Series): Pick<Entry, 'results' | 'error'> {
    return this.#entry(series);
  }

  #entry(series: Series): Entry {
    const key = JSON.stringify([{ ...series.design, name: '' }, series.spread, series.pilot]);
    let entry = this.#entries.get(key);
    if (!entry) this.#entries.set(key, (entry = { series, results: [], started: 0, error: null }));
    return entry;
  }
}
