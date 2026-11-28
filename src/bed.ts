import * as THREE from 'three';
import { CLEARANCE_MARGIN, outlinePieces, pieceSide } from './layout';

/**
 * The bed beside switches: where vehicles running any way through them stand out beyond the
 * tracks' own beds. Along each way through (`paths`: points every half metre, see junctionPaths),
 * how far the bodies reach either side of it (in pieces, see outlinePieces), each a chord between
 * its pivots (as for the tracks' beds, see runOffReach) with the margin either side; a strip that wide along it wherever it reaches
 * past those beds (`onBed`), so its edges follow the reach smoothly.
 */
export function junctionBedGeometry(paths: [number, number][][], onBed: (x: number, z: number) => boolean, y: number): THREE.BufferGeometry | null {
  // (the bodies' pieces that can stand out, the margin either side)
  const pieces = outlinePieces().map((q) => ({ ...q, width: q.width + 2 * CLEARANCE_MARGIN }));
  const pos: number[] = [];
  for (const path of paths) {
    const n = path.length;
    if (n < 3) continue;
    // (the length so far at each point, and the direction there with the normal to its left)
    const at: number[] = [0];
    for (let i = 1; i < n; i++) at.push(at[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
    const normal = path.map((_, i) => {
      const [a, b] = [path[Math.max(0, i - 1)], path[Math.min(n - 1, i + 1)]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
    });
    let k = 1;
    const point = (s: number): [number, number] => {
      while (k > 1 && at[k - 1] > s) k--;
      while (k < n - 1 && at[k] < s) k++;
      const f = (s - at[k - 1]) / (at[k] - at[k - 1] || 1);
      return [path[k - 1][0] + (path[k][0] - path[k - 1][0]) * f, path[k - 1][1] + (path[k][1] - path[k - 1][1]) * f];
    };
    const left = new Array<number>(n).fill(-Infinity);
    const right = new Array<number>(n).fill(-Infinity);
    for (const piece of pieces)
      // (a middle is the same either way; an end, ahead going either way)
      for (const dir of piece.end ? [1, -1] : [1])
        for (let mid = piece.spacing / 2; mid <= at[n - 1] - piece.spacing / 2; mid += 0.5) {
          const [a, b] = [point(mid - (dir * piece.spacing) / 2), point(mid + (dir * piece.spacing) / 2)];
          // Each side, along the piece, against the nearest point of the path (in order along it)
          for (const side of [1, -1] as const) {
            let j = k;
            pieceSide(piece, a, b, side, 0.5, (x, z) => {
              const d2 = (i: number) => (path[i][0] - x) ** 2 + (path[i][1] - z) ** 2;
              while (j > 0 && d2(j - 1) < d2(j)) j--;
              while (j < n - 1 && d2(j + 1) <= d2(j)) j++;
              const off = (x - path[j][0]) * normal[j][0] + (z - path[j][1]) * normal[j][1];
              if (off >= 0) left[j] = Math.max(left[j], off);
              else right[j] = Math.max(right[j], -off);
            });
          }
        }
    // Each side: how far it stands out past the tracks' beds (negative: inside them), as a shoulder
    // of ballast rather than the bodies' outline: nowhere less than a neighbour's less
    // SHOULDER_SLOPE for each metre apart (filling dips between bulges, tapering into and out of
    // each); where it stands out, the strip reaches that far past the beds' edge, and a little way
    // on either side it runs in just inside it (no step where it ends)
    const SHOULDER_SLOPE = 0.05;
    const edge = (i: number, w: number, s: 1 | -1): [number, number] => [path[i][0] + s * normal[i][0] * w, path[i][1] + s * normal[i][1] * w];
    const covered = (i: number) => left[i] > -Infinity && right[i] > -Infinity;
    /** How far out from the path the beds reach at point i on side s (searching in from w). */
    const bedEdge = (i: number, s: 1 | -1, w: number) => {
      let [lo, hi] = [0, Math.max(w, 0) + 1];
      while (hi < 12 && onBed(...edge(i, hi, s))) [lo, hi] = [hi, hi * 2];
      for (let k = 0; k < 12; k++) {
        const mid = (lo + hi) / 2;
        if (onBed(...edge(i, mid, s))) lo = mid;
        else hi = mid;
      }
      return lo;
    };
    const keep = new Array<boolean>(n).fill(false);
    for (const [reach, s] of [[left, 1], [right, -1]] as const) {
      const bed = path.map((_, i) => (covered(i) ? bedEdge(i, s, reach[i]) : 0));
      const past = path.map((_, i) => (covered(i) ? reach[i] - bed[i] : -Infinity));
      const shoulder = [...past];
      for (let i = 0; i < n; i++)
        for (let j = i - 1; j >= 0 && at[i] - at[j] < 10; j--) {
          shoulder[i] = Math.max(shoulder[i], past[j] - SHOULDER_SLOPE * (at[i] - at[j]));
          shoulder[j] = Math.max(shoulder[j], past[i] - SHOULDER_SLOPE * (at[i] - at[j]));
        }
      const stands = shoulder.map((e, i) => covered(i) && e > 0);
      for (let i = 0; i < n; i++) {
        const runIn = !stands[i] && stands.slice(Math.max(0, i - 2), i + 3).some(Boolean);
        if (stands[i]) reach[i] = bed[i] + shoulder[i];
        else reach[i] = Math.min(reach[i], bed[i] - 0.05);
        if (stands[i] || (runIn && covered(i))) keep[i] = true;
      }
    }
    for (let i = 1; i < n; i++) {
      if (!keep[i - 1] || !keep[i]) continue;
      const [a, b, c, d] = [edge(i - 1, right[i - 1], -1), edge(i, right[i], -1), edge(i, left[i], 1), edge(i - 1, left[i - 1], 1)];
      // (facing up: anticlockwise seen from above)
      const up = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0;
      for (const [x, z] of up ? [a, b, c, a, c, d] : [a, c, b, a, d, c]) pos.push(x, y, z);
    }
  }
  if (!pos.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}
