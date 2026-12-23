import type { Design } from '../core/design.ts';
import { type SpanLoad, spanLoad } from '../core/flow.ts';
import { type Advice, advise } from '../core/advice.ts';
import { analyze, type Performance, type Sweep, sweepAlpha } from '../core/performance.ts';

/** Everything the graphs and the design sheet draw. */
export interface GraphData {
  sweep: Sweep;
  wing: SpanLoad;
  tail: SpanLoad | null;
  performance: Performance;
  advice: Advice[];
}

export type GraphReply = { data: GraphData } | { error: string };

self.onmessage = ({ data: design }: MessageEvent<Design>) => {
  let reply: GraphReply;
  try {
    const { flight, trial: _, ...performance } = analyze(design);
    const load = (surface: number) => spanLoad(flight, surface, flight.speed);
    reply = {
      data: {
        sweep: sweepAlpha(design),
        wing: load(0),
        tail: design.tail ? load(1) : null,
        performance,
        advice: advise(design, performance),
      },
    };
  } catch (error) {
    reply = { error: error instanceof Error ? error.message : String(error) };
  }
  self.postMessage(reply);
};
