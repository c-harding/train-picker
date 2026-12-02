import * as THREE from 'three';
import { arcSlabGeometry, mod, TAU } from './util';

/**
 * The loop the stations stand on: a circle, or (?stations=straight) a rounded polygon with a
 * straight for each station (and one for the junction). Distances along it (d) are along the
 * train's own track (offset 0) from the main points' toe, going the way trains run; other tracks
 * run parallel at an offset outwards, and a d on them is where they're level with that point
 * (the same line across the tracks).
 *
 * The toe is at (0, −h), h being the distance from the loop's centre to each straight (its
 * apothem), heading +x: the lead-in carries straight on behind it. The centre is at (L / 2, 0).
 */

/** Straight stations (?stations=straight): a rounded polygon instead of a circle. */
export const STRAIGHT_STATIONS = new URLSearchParams(location.search).get('stations') === 'straight';

/** The loop's shape: its number of sides, each a straight then a corner turning 2π / sides; the circle is one side with no straight. */
interface LoopShape {
  sides: number;
  straight: number;
  corner: number;
}
let shape: LoopShape = { sides: 1, straight: 0, corner: 20 };
export const loopShape = () => shape;

/** A stretch of the loop: a straight (r 0) or a corner of radius r (on the train's track), from d0 for len, starting at (x, z) heading psi (+x turning towards +z). */
interface Segment {
  d0: number;
  len: number;
  x: number;
  z: number;
  psi: number;
  r: number;
  /** A corner's centre (shared by every track's). */
  cx: number;
  cz: number;
}
let segments: Segment[] = [];
let length = 0;

const turn = (s = shape) => TAU / s.sides;
/** The distance from the loop's centre to each straight (the circle's radius). */
export const apothem = (s = shape) => (s.sides < 2 ? s.corner : s.corner + s.straight / (2 * Math.tan(Math.PI / s.sides)));

export function setLoop(v: LoopShape): void {
  shape = v;
  segments = [];
  let [x, z, psi, d] = [0, -apothem(v), 0, 0];
  for (let i = 0; i < v.sides; i++) {
    if (v.straight > 0) {
      segments.push({ d0: d, len: v.straight, x, z, psi, r: 0, cx: NaN, cz: NaN });
      [x, z, d] = [x + v.straight * Math.cos(psi), z + v.straight * Math.sin(psi), d + v.straight];
    }
    const [cx, cz] = [x - v.corner * Math.sin(psi), z + v.corner * Math.cos(psi)];
    segments.push({ d0: d, len: v.corner * turn(v), x, z, psi, r: v.corner, cx, cz });
    psi += turn(v);
    [x, z, d] = [cx + v.corner * Math.sin(psi), cz - v.corner * Math.cos(psi), d + v.corner * turn(v)];
  }
  length = d;
}
/** The loop's length along the train's track. */
export const loopLength = () => length;

/** The segment at d (wrapped round the loop), and how far along it. */
function segmentAt(d: number): { g: Segment; u: number } {
  const w = mod(d, length);
  let g = segments[0];
  for (const s of segments) if (s.d0 <= w) g = s;
  return { g, u: Math.min(w - g.d0, g.len) };
}

/** The point level with d, offset o outwards from the train's track, and the heading there (psi; the yaw facing along it is −psi). */
export function loopPoint(d: number, o = 0): { x: number; z: number; psi: number } {
  const { g, u } = segmentAt(d);
  if (!g.r) return { x: g.x + u * Math.cos(g.psi) + o * Math.sin(g.psi), z: g.z + u * Math.sin(g.psi) - o * Math.cos(g.psi), psi: g.psi };
  const psi = g.psi + u / g.r;
  return { x: g.cx + (g.r + o) * Math.sin(psi), z: g.cz - (g.r + o) * Math.cos(psi), psi };
}
/** The loop's radius at d: its corner's, or 0 on a straight. */
export const loopRadius = (d: number) => segmentAt(d).g.r;
/** Rotation that points an object's local +X along the loop at d. */
export const loopYaw = (d: number) => -loopPoint(d).psi;
/** The outward direction at d, as (x, z). */
export function loopOut(d: number): [number, number] {
  const { psi } = loopPoint(d);
  return [Math.sin(psi), -Math.cos(psi)];
}

/** Where (x, z) is relative to the loop: level with d on the train's track, o outwards from it (the nearest stretch's). */
export function loopNearest(x: number, z: number): { d: number; o: number } {
  let best = { d: 0, o: Infinity };
  for (const g of segments) {
    let [u, o] = [0, 0];
    if (!g.r) {
      const [dx, dz] = [x - g.x, z - g.z];
      u = dx * Math.cos(g.psi) + dz * Math.sin(g.psi);
      o = dx * Math.sin(g.psi) - dz * Math.cos(g.psi);
      if (u < -1e-9 || u > g.len + 1e-9) continue;
    } else {
      const [dx, dz] = [x - g.cx, z - g.cz];
      o = Math.hypot(dx, dz) - g.r;
      u = g.r * mod(Math.atan2(dx, -dz) - g.psi, TAU);
      if (u > g.len + 1e-6) continue;
    }
    if (Math.abs(o) < Math.abs(best.o)) best = { d: g.d0 + Math.min(Math.max(u, 0), g.len), o };
  }
  return best;
}

/** Length from d0 to d1 (d0 < d1) along a track o out from the train's: longer round corners further out. */
export const loopTrackLength = (d0: number, d1: number, o = 0) => loopParts(d0, d1).reduce((sum, p) => sum + (p.d1 - p.d0) * (p.r ? (p.r + o) / p.r : 1), 0);

/** The d level with t along a track o out from the train's (from the toe; wrapped round it). */
export function loopDAt(t: number, o = 0): number {
  let w = mod(t, loopTrackLength(0, length, o));
  for (const g of segments) {
    const own = g.r ? (g.len * (g.r + o)) / g.r : g.len;
    if (w <= own) return g.d0 + (w * g.len) / own;
    w -= own;
  }
  return length;
}

/** A flat band following the loop all the way round, from offset o0(d) to o1(d), at height y (sampled about every half metre). */
export function loopBandGeometry(o0: (d: number) => number, o1: (d: number) => number, y = 0): THREE.BufferGeometry {
  const ds = loopParts(0, length).flatMap(({ d0, d1 }) => {
    const n = Math.max(2, Math.ceil((d1 - d0) / 0.5));
    return Array.from({ length: n }, (_, i) => d0 + ((d1 - d0) * i) / n);
  });
  const pos: number[] = [];
  const idx: number[] = [];
  ds.forEach((d, i) => {
    const [a, b] = [loopPoint(d, o0(d)), loopPoint(d, o1(d))];
    pos.push(a.x, y, a.z, b.x, y, b.z);
    const j = (i + 1) % ds.length;
    idx.push(2 * i, 2 * j, 2 * i + 1, 2 * i + 1, 2 * j, 2 * j + 1); // (facing up)
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** The loop's stretches between d0 and d1 (d0 < d1, either may be past the wrap), each as its own part: straights and corners. */
export function loopParts(d0: number, d1: number): { d0: number; d1: number; r: number }[] {
  const parts: { d0: number; d1: number; r: number }[] = [];
  const base = Math.floor(d0 / length) * length;
  for (let lap = base; lap < d1; lap += length)
    for (const g of segments) {
      const [a, b] = [Math.max(d0, lap + g.d0), Math.min(d1, lap + g.d0 + g.len)];
      if (b > a + 1e-9) parts.push({ d0: a, d1: b, r: g.r });
    }
  return parts;
}

/**
 * A slab following the loop from d0 to d1, from offset o0 to o1, `height` tall from y (a curved one
 * round the corners, a box along the straights).
 */
export function loopSlabGeometry(d0: number, d1: number, o0: number, o1: number, height: number, y = 0, caps = true): THREE.BufferGeometry[] {
  return loopParts(d0, d1).map((p) => {
    const a = loopPoint(p.d0);
    if (!p.r) {
      const len = p.d1 - p.d0;
      const mid = loopPoint((p.d0 + p.d1) / 2, (o0 + o1) / 2);
      // (no texture coordinates: as the curved ones, so they can be merged)
      return new THREE.BoxGeometry(len, height, o1 - o0).deleteAttribute('uv').rotateY(-a.psi).translate(mid.x, y + height / 2, mid.z);
    }
    const { g } = segmentAt((p.d0 + p.d1) / 2);
    const [a0, a1] = [a.psi - Math.PI / 2, a.psi - Math.PI / 2 + (p.d1 - p.d0) / p.r];
    return arcSlabGeometry(p.r + o0, p.r + o1, a0, a1, height, y, caps).translate(g.cx, 0, g.cz);
  });
}
