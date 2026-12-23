import { type Advice, advise, type Cautions, cautions } from '../core/advice.ts';
import type { Design } from '../core/design.ts';
import { type SpanLoad, spanLoad } from '../core/flow.ts';
import { type Angles, analyze, type Performance, type ShownFlight, type Trial } from '../core/performance.ts';
import { type Streamline, streamlinesAroundWing } from '../core/streamlines.ts';

// Runs in its own thread, so a long calculation never freezes the page.

/** Lift and air in level flight, or at the angles chosen by the user. */
export interface Airflow {
  /** The chosen angles are tried at the speed of the level flight. */
  speed: number;
  wing: SpanLoad;
  tail: SpanLoad | null;
  streamlines: Streamline[];
  level: Angles & Pick<ShownFlight, 'CL' | 'isReleased'> & { wing: SpanLoad };
  trial: Pick<Trial, 'CL' | 'Cl' | 'Cm' | 'stalledShare' | 'isTailStalled'> | null;
}

export interface Results {
  performance: Performance;
  advice: Advice[];
  cautions: Cautions;
  airflow: Airflow;
}

export interface AnalysisRequest {
  design: Design;
  /** They take a quarter of the time, so they are traced only when they are on the screen. */
  withStreamlines: boolean;
  /** Null for level flight. */
  angles: Angles | null;
}

export type AnalysisReply = { results: Results } | { error: string };

function reply({ design, withStreamlines, angles }: AnalysisRequest): AnalysisReply {
  try {
    // Both flights hold the whole mesh. It stays here, only what is shown travels to the page.
    const { flight, trial, ...performance } = analyze(design, { angles });
    const { speed, CL, isReleased, alpha, elevator } = flight;
    const shown = trial ?? flight;
    const isSymmetric = !angles || angles.aileron === 0;
    const level = spanLoad(flight, 0, speed);
    return {
      results: {
        performance,
        advice: advise(design, performance),
        cautions: cautions(design, performance),
        airflow: {
          speed,
          wing: trial ? spanLoad(trial, 0, speed) : level,
          tail: design.tail ? spanLoad(shown, 1, speed) : null,
          streamlines: withStreamlines ? streamlinesAroundWing(design, shown, isSymmetric) : [],
          level: { alpha, elevator, aileron: 0, CL, isReleased, wing: level },
          trial: trial && {
            CL: trial.CL,
            Cl: trial.Cl,
            Cm: trial.Cm,
            stalledShare: trial.stalledShare,
            isTailStalled: trial.isTailStalled,
          },
        },
      },
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

self.onmessage = ({ data }: MessageEvent<AnalysisRequest>) => self.postMessage(reply(data));
