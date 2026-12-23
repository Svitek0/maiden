import type { Design } from '../core/design.ts';
import type { GraphData, GraphReply } from './graphs.worker.ts';

/** Computes the curves in a thread of its own, which ends with the answer. */
export function graphsOf(design: Design): Promise<GraphData> {
  const worker = new Worker(new URL('./graphs.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<GraphData>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<GraphReply>) => ('data' in data ? resolve(data.data) : reject(new Error(data.error)));
    worker.onerror = ({ message }) => reject(new Error(message || 'The calculation could not start'));
    worker.postMessage(design);
  }).finally(() => worker.terminate());
}
