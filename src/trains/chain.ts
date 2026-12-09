import { trackPose } from '../layout';
import { consist } from './consist';
import type { Car } from './types';

/**
 * The train laid on the track as a chain of rigid bodies, from its middle at s outwards: each
 * body's two pivots on the track exactly their spacing apart in a straight line, each joint's
 * facing body ends (their centres, on the bodies' axes) as far apart, along the joint, as on
 * straight track; at a bogie two bodies share, the same point. On a curve the track between pivots
 * is longer than the straight line, so the train takes up more of it than on the straight.
 */
export interface Chain {
  /** Each car's front and back pivots' track distances (null: a car hung between its neighbours). */
  cars: ({ uf: number; ub: number } | null)[];
  /** Track distances of the train's front and rear (its couplers' or buffers' faces). */
  front: number;
  rear: number;
  /** The track distance for x along the train as built (from the front vehicle's centre), from the car there or nearest. */
  at(x: number): number;
}

interface Body {
  /** Index in the train. */
  k: number;
  offset: number;
  len: number;
  pf: number;
  pb: number;
}

const near = 1e-9;
const pt = (u: number) => trackPose(u);
const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

/** The track distance d away from u0 in a straight line, onwards (dir +1) or back (−1). */
function chordFrom(u0: number, d: number, dir: 1 | -1): number {
  if (d <= 0) return u0;
  const p0 = pt(u0);
  let u = u0 + dir * d;
  // (the straight line grows almost as fast as the track: each step closes nearly all the gap left)
  for (let i = 0; i < 40; i++) {
    const e = d - dist(pt(u), p0);
    if (Math.abs(e) < near) break;
    u += dir * e;
  }
  return u;
}

/** A body's axis (unit, forward) and its end centres, for its pivots at uf and ub. */
function ends(b: Body, uf: number, ub: number) {
  const [f, r] = [pt(uf), pt(ub)];
  const L = dist(f, r) || 1;
  const [dx, dz] = [(f.x - r.x) / L, (f.z - r.z) / L];
  const over = (a: { x: number; z: number }, s: number) => ({ x: a.x + dx * s, z: a.z + dz * s });
  return { dx, dz, front: over(f, b.len / 2 - b.pf), rear: over(r, -(b.len / 2 - b.pb)) };
}

/** The chain for cars (the train's, as built) with its middle at s. */
export function layChain(cars: Car[], s: number): Chain {
  const hung = (k: number) => k < consist.unitCars.length && !!consist.unitCars[k].hung;
  // (a locomotive's train: it, then its coaches; a unit's: its cars, then any coaches)
  const lenOf = (k: number) => (!consist.unit ? (k === 0 ? consist.leadLength : consist.coaches[k - 1].len) : (k < consist.unitCars.length ? consist.unitCars[k] : consist.coaches[k - consist.unitCars.length]).len);
  const bodies: Body[] = cars.flatMap((c, k) => (hung(k) ? [] : [{ k, offset: c.offset, len: lenOf(k), pf: c.pivotFront ?? c.pivot, pb: c.pivotBack ?? c.pivot }]));
  const place = new Map<number, { uf: number; ub: number }>();
  // (s is the train's middle; the cars' offsets are from the front vehicle's centre, leadAhead ahead of it)
  const lead = s + consist.leadAhead;
  const mid = -consist.leadAhead;
  // The body at the middle (or nearest it): its pivots spaced right, the middle's place on it at s,
  // shared out between them as on the straight
  const gapTo = (b: Body) => Math.max(0, Math.abs(mid - b.offset) - b.len / 2);
  const a = bodies.reduce((p, b) => (gapTo(b) < gapTo(p) ? b : p), bodies[0]);
  {
    const D = a.pf + a.pb;
    const t = D ? (a.pb + (mid - a.offset)) / D : 0.5;
    let arc = D;
    let ub = 0;
    let uf = 0;
    for (let i = 0; i < 40; i++) {
      ub = s - t * arc;
      uf = chordFrom(ub, D, 1);
      if (Math.abs(uf - ub - arc) < near) break;
      arc = uf - ub;
    }
    place.set(a.k, { uf, ub });
  }
  const ai = bodies.indexOf(a);
  // Outwards from it, a body at a time: ahead (dir +1) and behind (−1)
  for (const dir of [1, -1] as const) {
    for (let i = ai; ; i -= dir) {
      const known = bodies[i];
      const next = bodies[i - dir];
      if (!next) break;
      const k = place.get(known.k)!;
      const [ahead, behind] = dir > 0 ? [next, known] : [known, next];
      const D = next.pf + next.pb;
      // (the pivots facing each other across the joint, as built)
      const facing = (ahead.offset - ahead.pb) - (behind.offset + behind.pf);
      const shared = Math.abs(facing) < 1e-6 && ahead.k === behind.k - 1;
      const lay = (u: number) => (dir > 0 ? { ub: u, uf: chordFrom(u, D, 1) } : { uf: u, ub: chordFrom(u, D, -1) });
      if (shared) {
        place.set(next.k, lay(dir > 0 ? k.uf : k.ub));
        continue;
      }
      // (the bodies' facing ends as far apart along the joint as built: the gap, hung cars and all)
      const gap = (ahead.offset - ahead.len / 2) - (behind.offset + behind.len / 2);
      const E = ends(known, k.uf, k.ub);
      const across = (u: number) => {
        const n = lay(u);
        const N = ends(next, n.uf, n.ub);
        const [mx, mz] = [E.dx + N.dx, E.dz + N.dz];
        const m = Math.hypot(mx, mz) || 1;
        const [r, f] = dir > 0 ? [N.rear, E.front] : [E.rear, N.front];
        return ((r.x - f.x) * mx + (r.z - f.z) * mz) / m;
      };
      let u = dir > 0 ? k.uf + facing : k.ub - facing;
      for (let j = 0; j < 40; j++) {
        const e = gap - across(u);
        if (Math.abs(e) < near) break;
        u += dir * e;
      }
      place.set(next.k, lay(u));
    }
  }
  const first = bodies[0];
  const last = bodies[bodies.length - 1];
  const pf0 = place.get(first.k)!;
  const pl = place.get(last.k)!;
  const at = (x: number) => {
    const b = bodies.reduce((p, q) => (Math.max(0, Math.abs(x - q.offset) - q.len / 2) < Math.max(0, Math.abs(x - p.offset) - p.len / 2) ? q : p), bodies[0]);
    const { uf, ub } = place.get(b.k)!;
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
