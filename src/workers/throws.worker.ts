import type { Design } from '../core/design.ts';
import type { PilotName } from '../core/pilot.ts';
import { prepare, type Spread, type Thrown, throwOnce, type ThrowResult } from '../core/throws.ts';

// One of several threads that share the throws. Each gets a few at a time.

export interface ThrowsRequest {
  design: Design;
  spread: Spread;
  pilot: PilotName;
  seeds: number[];
}
export type ThrowsReply = { throws: ThrowResult[] } | { error: string };

/** Designs come in turns, so the last few stay ready. */
const KEPT = 4;
const ready = new Map<string, Thrown>();

function thrown(design: Design): Thrown {
  const key = JSON.stringify(design);
  const known = ready.get(key);
  if (known) return known;
  const made = prepare(design);
  if (ready.size >= KEPT) ready.delete(ready.keys().next().value!);
  ready.set(key, made);
  return made;
}

self.onmessage = ({ data: { design, spread, pilot, seeds } }: MessageEvent<ThrowsRequest>) => {
  let reply: ThrowsReply;
  try {
    const airplane = thrown(design);
    reply = { throws: seeds.map((seed) => throwOnce(airplane, spread, pilot, seed)) };
  } catch (error) {
    reply = { error: error instanceof Error ? error.message : String(error) };
  }
  self.postMessage(reply);
};
