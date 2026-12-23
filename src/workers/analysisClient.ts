import type { Design } from '../core/design.ts';
import type { AnalysisReply, AnalysisRequest } from './analysis.worker.ts';

interface Job extends AnalysisRequest {
  since: number;
}

/**
 * Sends designs to the worker one at a time. While it is busy only the newest design waits,
 * the older ones are skipped, so the results never lag behind a fast drag.
 */
export class AnalysisClient {
  readonly #worker = new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' });
  #running: Job | null = null;
  #waiting: Job | null = null;

  constructor(onReply: (reply: AnalysisReply, design: Design) => void) {
    this.#worker.onmessage = ({ data }: MessageEvent<AnalysisReply>) => {
      const done = this.#running;
      this.#running = null;
      if (this.#waiting) this.#start(this.#waiting);
      if (!done) return;
      onReply(data, done.design);
      // Visible in the browser profiler. The goal in SPEC.md is 50 ms.
      performance.measure('edit to results', { start: done.since });
    };
    this.#worker.onerror = ({ message }) => {
      const done = this.#running;
      this.#running = null;
      if (done) onReply({ error: message || 'The calculation could not start' }, done.design);
    };
  }

  request(request: AnalysisRequest): void {
    const job: Job = { ...request, since: performance.now() };
    if (this.#running) this.#waiting = job;
    else this.#start(job);
  }

  #start(job: Job): void {
    this.#waiting = null;
    this.#running = job;
    const { since: _, ...request } = job;
    this.#worker.postMessage(request satisfies AnalysisRequest);
  }
}
