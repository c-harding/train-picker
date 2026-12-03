import * as THREE from 'three';
import { state } from './state';
import { loopNearest, loopPoint, STRAIGHT_STATIONS } from './loop';

// ---------------------------------------------------------------------------
// Where the tracks run near the junction, in its frame, and distances to their centre lines.
// ---------------------------------------------------------------------------

/**
 * The junction is built about the centre of the loop's corner behind the points (the circle's
 * centre): its tracks' curves there are circles about the origin, radius R for the train's track,
 * and its lead-ins run along z = −R. Ahead of the toe (x > 0) the loop is a straight along the
 * lead-in's line with straight stations. The junction's frame is moved by this much in z, to
 * where the loop is.
 */
export const junctionShift = (R: number) => R - state.radius;
/** z of a loop track of radius r (in the junction's frame) at x near the toe: on its corner behind it, ahead the corner or the straight. */
export const ringZ = (r: number, x: number) => (x > 0 && STRAIGHT_STATIONS ? -r : -Math.sqrt(r * r - x * x));
/**
 * A line laid round the loop off(d) out from the train's track, from d0 to d1 round from the points,
 * in the junction's frame (built about a corner of radius R: see junctionShift): its z at x (x along
 * the lead-in's line: level with d, it only grows along it this near the points), and its x level
 * with d.
 */
export function loopLine(R: number, off: (d: number) => number, d0: number, d1: number): { z: (x: number) => number; x: (d: number) => number } {
  const dz = junctionShift(R);
  const n = Math.max(2, Math.ceil((d1 - d0) / 0.05));
  const pts = Array.from({ length: n + 1 }, (_, i) => {
    const d = d0 + ((d1 - d0) * i) / n;
    const q = loopPoint(d, off(d));
    return [q.x, q.z - dz];
  });
  const z = (x: number) => {
    let [lo, hi] = [0, n];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pts[mid][0] < x) lo = mid;
      else hi = mid;
    }
    const [[x0, z0], [x1, z1]] = [pts[lo], pts[hi]];
    return z0 + ((z1 - z0) * THREE.MathUtils.clamp((x - x0) / (x1 - x0 || 1), 0, 1));
  };
  return { z, x: (d) => loopPoint(d, off(d)).x };
}
/** How far (x, z) is from that track, near the toe. */
export const ringGap = (r: number, x: number, z: number) => (x > 0 && STRAIGHT_STATIONS ? Math.abs(z + r) : Math.abs(Math.hypot(x, z) - r));

/** A track's centre line, for keeping a third rail clear of it: a loop track (o out from the train's), a lead-in along z (x ≤ 0), or a polyline. */
export type CentreLine = { loop: number } | { lead: number } | { pts: [number, number][] };

/** Distance from (x, z) to a centre line. */
export function distanceTo(line: CentreLine, x: number, z: number): number {
  if ('loop' in line) return Math.abs(loopNearest(x, z).o - line.loop);
  if ('lead' in line) return x <= 0 ? Math.abs(z - line.lead) : Math.hypot(x, z - line.lead);
  let d = Infinity;
  for (let i = 1; i < line.pts.length; i++) {
    const [ax, az] = line.pts[i - 1];
    const [bx, bz] = line.pts[i];
    const t = THREE.MathUtils.clamp(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2), 0, 1);
    d = Math.min(d, Math.hypot(x - ax - t * (bx - ax), z - az - t * (bz - az)));
  }
  return d;
}
