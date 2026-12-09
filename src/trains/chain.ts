import { trackPose } from '../layout';
import { type ChainBody, type ChainJoint, type Laid, layChainOn } from '../bodies';
import { consist } from './consist';
import type { Car } from './types';

/** The train laid on the track as a chain of rigid bodies from its middle (see layChainOn). */
export interface Chain {
  /** Each car's front and back pivots' track distances (null: a car hung between its neighbours). */
  cars: (Laid | null)[];
  /** Track distances of the train's front and rear (its couplers' or buffers' faces). */
  front: number;
  rear: number;
  /** The track distance for x along the train as built (from the front vehicle's centre), from the car there or nearest. */
  at(x: number): number;
}

interface Body extends ChainBody {
  /** Index in the train. */
  k: number;
  offset: number;
}

/** The chain for cars (the train's, as built) with its middle at s. */
export function layChain(cars: Car[], s: number): Chain {
  const hung = (k: number) => k < consist.unitCars.length && !!consist.unitCars[k].hung;
  // (a locomotive's train: it, then its coaches; a unit's: its cars, then any coaches)
  const lenOf = (k: number) => (!consist.unit ? (k === 0 ? consist.leadLength : consist.coaches[k - 1].len) : (k < consist.unitCars.length ? consist.unitCars[k] : consist.coaches[k - consist.unitCars.length]).len);
  const bodies: Body[] = cars.flatMap((c, k) => (hung(k) ? [] : [{ k, offset: c.offset, len: lenOf(k), pf: c.pivotFront ?? c.pivot, pb: c.pivotBack ?? c.pivot }]));
  // (the bodies' gaps as built, hung cars and all; a bogie shared where the pivots facing each other meet)
  const joints: ChainJoint[] = bodies.slice(1).map((b, i) => {
    const a = bodies[i];
    return { gap: a.offset - a.len / 2 - (b.offset + b.len / 2), shared: b.k === a.k + 1 && Math.abs(a.offset - a.pb - (b.offset + b.pf)) < 1e-6 };
  });
  // (s is the train's middle; the cars' offsets are from the front vehicle's centre, leadAhead ahead of it)
  const lead = s + consist.leadAhead;
  const mid = -consist.leadAhead;
  const gapTo = (b: Body) => Math.max(0, Math.abs(mid - b.offset) - b.len / 2);
  const ai = bodies.reduce((p, b, i) => (gapTo(b) < gapTo(bodies[p]) ? i : p), 0);
  const laid = layChainOn(trackPose, bodies, joints, { k: ai, x: mid - bodies[ai].offset, u: s });
  const place = new Map(bodies.map((b, i) => [b.k, laid[i]]));
  const [first, last] = [bodies[0], bodies[bodies.length - 1]];
  const [pf0, pl] = [laid[0], laid[laid.length - 1]];
  const at = (x: number) => {
    const i = bodies.reduce((p, q, j) => (Math.max(0, Math.abs(x - q.offset) - q.len / 2) < Math.max(0, Math.abs(x - bodies[p].offset) - bodies[p].len / 2) ? j : p), 0);
    const [b, { uf, ub }] = [bodies[i], laid[i]];
    const D = b.pf + b.pb;
    return D ? ub + ((x - (b.offset - b.pb)) * (uf - ub)) / D : lead + x;
  };
  return {
    cars: cars.map((_, k) => place.get(k) ?? null),
    front: pf0.uf + (consist.front - (first.offset + first.pf)),
    rear: pl.ub - (last.offset - last.pb + consist.tail),
    at,
  };
}
