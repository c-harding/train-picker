import * as THREE from 'three';
import { bias, bisect, mat, mesh } from './util';
import { FLANGEWAY, RAIL_H, RAIL_TOP, RAIL_W, RAIL_Y } from './railway';
import { halfGauge, needs, platformHeight } from './lineNeeds';
import { grassTrack, GROUND_Y, RAMP_LEN } from './layout';

/**
 * A tram stop's surroundings, besides its platforms: between them a road surface level with the
 * rails' tops, each rail with a guard rail a flangeway in from it (as grooved rail in a street);
 * beyond each platform's ramps a crossing over the tracks, marked yellow on both sides.
 */

/** The road surface's colour: the platforms'. */
const ROAD_COLOR = 0xd8d2c4;
/**
 * Guard rails as at the points (see junction.ts): half a rail's width, their tops 0.5 mm below the
 * rails'; each end flared away from its rail to lead a flange in; on a steel plate from the rails'
 * foot up to 100 mm below their top, from just under the rail out under the guard.
 */
const GUARD_W = RAIL_W / 2;
const GUARD_TOP = RAIL_TOP - 0.0005;
const FLARE = { len: 0.4, angle: (10 * Math.PI) / 180 };
const BASE = RAIL_Y - RAIL_H / 2;
const PLATE_TOP = RAIL_TOP - 0.1;
const PLATE_TUCK = 0.005;
/** The platforms' yellow safety line: from this far in from their front edge to this far. */
const SAFETY_LINE = [0.041, 0.287];
/** The crossing beyond each end of the platforms' ramps: how wide (along the track), and its yellow lines' width (the safety line's). */
export const CROSSING = { w: 3.0, line: SAFETY_LINE[1] - SAFETY_LINE[0] };
/** The railing between the tracks (unit stopBarrier): rails with their tops this high above the road, posts about this far apart, the sections' sizes, how far short of each crossing it ends, its colour. */
const STOP_BARRIER = { rails: [0.5, 1.0], pitch: 2.0, rail: 0.04, post: 0.05, short: 0.5, color: 0x9aa3ab };

/**
 * Where a stop is: `at(u, o)` the ground point u along the train's track from the stop's middle and
 * o across from it; the tracks' offsets across; on each side (towards lower and higher o) its
 * platform's front edge at u and its back edge (both as offsets: with no platform on a side, the
 * other side's mirrored); how far the platforms reach along (their middle to their end); which side
 * the station building is on.
 */
interface StopFrame {
  at: (u: number, o: number) => THREE.Vector3;
  tracks: number[];
  low: { front: (u: number) => number; back: number };
  high: { front: (u: number) => number; back: number };
  half: number;
  building: 'low' | 'high';
  /** (two tracks) The middle of the clear space between the trams on them, at u (as an offset): round a curve they reach out unevenly. By default halfway between the tracks. */
  between?: (u: number) => number;
}

/** True when the current train's stations are tram stops. */
export const tramStops = (): boolean => needs().stations.tramStops;

/** Builds a stop's road surface, guard rails and crossings (see StopFrame). */
export function addTramStop(parent: THREE.Object3D, f: StopFrame): void {
  const hg = halfGauge();
  const E = f.half + RAMP_LEN;
  const C = CROSSING.w;
  /** The road's bands across between offsets lo(u) and hi(u): all but the rails, their flangeways and guard rails. */
  const bands = (lo: (u: number) => number, hi: (u: number) => number): [(u: number) => number, (u: number) => number][] => {
    const cuts: [number, number][] = [];
    for (const ot of f.tracks)
      for (const side of [-1, 1]) {
        const rail = ot + side * hg;
        // (from the rail's outer face in to the guard rail's inner face)
        const [a, b] = [rail + side * (RAIL_W / 2), rail - side * (RAIL_W / 2 + FLANGEWAY + GUARD_W)];
        cuts.push([Math.min(a, b), Math.max(a, b)]);
      }
    cuts.sort((p, q) => p[0] - q[0]);
    const out: [(u: number) => number, (u: number) => number][] = [];
    let from: (u: number) => number = lo;
    for (const [a, b] of cuts) {
      out.push([from, () => a]);
      from = () => b;
    }
    out.push([from, hi]);
    return out;
  };
  const pos: number[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, e: THREE.Vector3, facing: THREE.Vector3, list = pos) => {
    const flip = b.clone().sub(a).cross(c.clone().sub(a)).dot(facing) < 0;
    for (const v of flip ? [a, c, b, a, e, c] : [a, b, c, a, c, e]) list.push(v.x, v.y, v.z);
  };
  const up = new THREE.Vector3(0, 1, 0);
  type At = (u: number, o: number, y: number) => THREE.Vector3;
  const P: At = (u, o, y) => f.at(u, o).setY(y);
  /**
   * A crossing's points, at the end s (±1): d out from its inner edge (the platforms' ramps' feet,
   * square to the tracks there) and o across: its outer edge parallel to that, C further on (round a
   * curve the tracks' u there differs with o: found by halving).
   */
  const crossingAt = (s: 1 | -1): At => {
    const e = s * E;
    const t = P(e + s * 0.01, 0, 0).sub(P(e - s * 0.01, 0, 0)).setY(0).normalize();
    return (d, o, y) => {
      const p0 = P(e, o, 0);
      const [lo, hi] = bisect(e, e + s * (d + 2), (u) => P(u, o, 0).sub(p0).dot(t) < d);
      return P((lo + hi) / 2, o, y);
    };
  };
  const crossings = [crossingAt(-1), crossingAt(1)];
  /** A slab of road from u0 to u1 (as `at` maps them: by default along the track), between lo(u) and hi(u) across, from the ground up to the rails' tops. */
  const slab = (u0: number, u1: number, lo: (u: number) => number, hi: (u: number) => number, at: At = P) => {
    const P = at;
    // (either way along: the first crossing's runs back)
    const n = Math.max(1, Math.ceil(Math.abs(u1 - u0) / 0.5));
    const us = Array.from({ length: n + 1 }, (_, i) => u0 + ((u1 - u0) * i) / n);
    const across = (u: number, o: number) => P(u, o + 1, 0).sub(P(u, o, 0));
    for (let i = 1; i < us.length; i++) {
      const [a, b] = [us[i - 1], us[i]];
      if (hi(a) - lo(a) < 1e-4 && hi(b) - lo(b) < 1e-4) continue;
      quad(P(a, lo(a), RAIL_TOP), P(b, lo(b), RAIL_TOP), P(b, hi(b), RAIL_TOP), P(a, hi(a), RAIL_TOP), up);
      quad(P(a, lo(a), 0), P(b, lo(b), 0), P(b, lo(b), RAIL_TOP), P(a, lo(a), RAIL_TOP), across(a, lo(a)).negate());
      quad(P(a, hi(a), 0), P(b, hi(b), 0), P(b, hi(b), RAIL_TOP), P(a, hi(a), RAIL_TOP), across(a, hi(a)));
    }
    // (its ends)
    for (const [u, s] of [[u0, Math.sign(u0 - u1)], [u1, Math.sign(u1 - u0)]] as const) quad(P(u, lo(u), 0), P(u, hi(u), 0), P(u, hi(u), RAIL_TOP), P(u, lo(u), RAIL_TOP), P(u + s, lo(u), 0).sub(P(u, lo(u), 0)));
  };
  // Between the platforms (their fronts), alongside them and their ramps
  for (const [lo, hi] of bands((u) => f.low.front(u), (u) => f.high.front(u))) slab(-E, E, lo, hi);
  // The crossings beyond the ramps' feet, from one platform's back edge to the other's
  // (each d from 0 to C out from the inner edge: see crossingAt; the end at −E running the other way)
  for (const [k, at] of crossings.entries())
    for (const [lo, hi] of bands(() => f.low.back, () => f.high.back)) k === 0 ? slab(C, 0, lo, hi, at) : slab(0, C, lo, hi, at);
  // From each crossing down to the ground on the station building's side, as steep as the platforms'
  // ramps; with one track on the other side too (where there's no platform, the crossing's way on)
  const building = f.building === 'low' ? -1 : 1;
  for (const side of f.tracks.length === 1 ? [building, -building] : [building]) {
    const o0 = side < 0 ? f.low.back : f.high.back;
    const rise = RAIL_TOP - GROUND_Y;
    const run = (rise * RAMP_LEN) / (platformHeight() - RAIL_TOP);
    const o1 = o0 + side * run;
    for (const [k, P] of crossings.entries()) {
      const [u0, u1] = k === 0 ? [C, 0] : [0, C];
      // (in pieces along, so on a curve it follows the crossing's edge rather than cutting across it)
      const n = Math.max(1, Math.ceil(Math.abs(u1 - u0) / 0.5));
      for (let i = 0; i < n; i++) {
        const [a, b] = [u0 + ((u1 - u0) * i) / n, u0 + ((u1 - u0) * (i + 1)) / n];
        const towards = P(a, o1, 0).sub(P(a, o0, 0));
        const lift = new THREE.Vector3(0, 1, 0).multiplyScalar(run).add(towards.clone().normalize().multiplyScalar(rise));
        quad(P(a, o0, RAIL_TOP), P(b, o0, RAIL_TOP), P(b, o1, GROUND_Y), P(a, o1, GROUND_Y), lift);
      }
      // (its sides upright, facing out along: away from the other side, whichever way the crossing runs)
      for (const [u, s] of [[u0, Math.sign(u0 - u1)], [u1, Math.sign(u1 - u0)]] as const) {
        const [a, b, c] = [P(u, o0, GROUND_Y), P(u, o1, GROUND_Y), P(u, o0, RAIL_TOP)];
        const out = P(u + s, o0, 0).sub(P(u, o0, 0));
        const flip = b.clone().sub(a).cross(c.clone().sub(a)).dot(out) < 0;
        for (const v of flip ? [a, c, b] : [a, b, c]) pos.push(v.x, v.y, v.z);
      }
    }
  }
  const road = new THREE.BufferGeometry();
  road.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  road.computeVertexNormals();
  const roadMesh = mesh(road, mat(ROAD_COLOR));
  roadMesh.castShadow = false;
  parent.add(roadMesh);

  // The guard rails, all the way along both, flared at each end, each on its plate
  const guards: number[] = [];
  const plates: number[] = [];
  /** A solid standing from y0 to y1 on the outline (u, o) (convex, or a strip: its points in order round it), its top and sides. */
  const prism = (outline: [number, number][], y0: number, y1: number, list: number[]) => {
    const c = outline.reduce((s, [u, o]) => [s[0] + u / outline.length, s[1] + o / outline.length], [0, 0]);
    const mid = P(c[0], c[1], y1);
    for (let i = 0; i < outline.length; i++) {
      const [a, b] = [outline[i], outline[(i + 1) % outline.length]];
      const [pa, pb] = [P(a[0], a[1], y1), P(b[0], b[1], y1)];
      quad(mid, pa, pb, mid, up, list);
      quad(P(a[0], a[1], y0), P(b[0], b[1], y0), pb, pa, pa.clone().sub(mid).setY(0), list);
    }
  };
  /** A strip from u0 to u1 between offsets oa and ob, in pieces along (it may curve). */
  const strip = (u0: number, u1: number, oa: number, ob: number, y0: number, y1: number, list: number[]) => {
    const n = Math.max(1, Math.ceil((u1 - u0) / 0.5));
    for (let i = 0; i < n; i++) {
      const [a, b] = [u0 + ((u1 - u0) * i) / n, u0 + ((u1 - u0) * (i + 1)) / n];
      prism([[a, oa], [b, oa], [b, ob], [a, ob]], y0, y1, list);
    }
  };
  const L = E + C;
  const [fc, fs] = [Math.cos(FLARE.angle) * FLARE.len, Math.sin(FLARE.angle) * FLARE.len];
  // (on grass track the track has them all along already: see buildJunction)
  if (!grassTrack()) {
    for (const ot of f.tracks)
      for (const side of [-1, 1]) {
        // (in: towards the track's middle, away from the rail)
        const inn = -side;
        const face = ot + side * (hg - RAIL_W / 2);
        const [g0, g1] = [face + inn * FLANGEWAY, face + inn * (FLANGEWAY + GUARD_W)];
        strip(-L, L, g0, g1, BASE, GUARD_TOP, guards);
        strip(-L, L, face - inn * PLATE_TUCK, g1, BASE, PLATE_TOP, plates);
        // (each end bent away from the rail, a plate under it out from the rail)
        for (const e of [-1, 1]) {
          const u = e * L;
          prism([[u, g0], [u + e * fc, g0 + inn * fs], [u + e * fc, g1 + inn * fs], [u, g1]], BASE, GUARD_TOP, guards);
          prism([[u, face - inn * PLATE_TUCK], [u + e * fc, face - inn * PLATE_TUCK], [u + e * fc, g1 + inn * fs], [u, g1]], BASE, PLATE_TOP, plates);
        }
      }
  }
  // The railing down the middle between the tracks, from one crossing to the other
  const barrier: number[] = [];
  if (needs().stations.stopBarrier && f.tracks.length > 1) {
    const B = STOP_BARRIER;
    const mid = f.between ?? (() => (Math.min(...f.tracks) + Math.max(...f.tracks)) / 2);
    const end = E - B.short;
    // (the rails in pieces along, each following the middle)
    const pieces = Math.max(1, Math.ceil((2 * end) / 0.5));
    for (let i = 0; i < pieces; i++) {
      const [a, b] = [-end + (2 * end * i) / pieces, -end + (2 * end * (i + 1)) / pieces];
      const w = B.rail / 2;
      for (const top of B.rails) prism([[a, mid(a) - w], [b, mid(b) - w], [b, mid(b) + w], [a, mid(a) + w]], RAIL_TOP + top - B.rail, RAIL_TOP + top, barrier);
    }
    const n = Math.ceil((2 * end) / B.pitch);
    for (let i = 0; i <= n; i++) {
      const u = THREE.MathUtils.clamp(-end + (2 * end * i) / n, -end + B.post / 2, end - B.post / 2);
      const [a, b] = [u - B.post / 2, u + B.post / 2];
      const [lo, hi] = [mid(u) - B.post / 2, mid(u) + B.post / 2];
      prism([[a, lo], [b, lo], [b, hi], [a, hi]], RAIL_TOP, RAIL_TOP + Math.max(...B.rails), barrier);
    }
  }
  for (const [list, color, rough] of [[guards, 0x5d656c, 0.45], [plates, 0x9aa3ab, 0.35], [barrier, STOP_BARRIER.color, 0.4]] as const) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(list, 3));
    geo.computeVertexNormals();
    parent.add(mesh(geo, mat(color, { metalness: 0.8, roughness: rough })));
  }

  // The crossings' yellow lines, on both sides of each, painted flush on the road (not on the
  // rails), from one platform's safety line (coming down its ramp) to the other's (with no platform
  // on a side, to the crossing's edge)
  const lines: number[] = [];
  const w = CROSSING.line;
  for (const [k, P] of crossings.entries()) {
    const ue = (k === 0 ? -1 : 1) * E;
    for (const [d0, d1] of [[0, w], [C - w, C]])
      for (const [lo, hi] of bands(() => Math.max(f.low.back, f.low.front(ue) - SAFETY_LINE[1]), () => Math.min(f.high.back, f.high.front(ue) + SAFETY_LINE[1]))) {
        const y = RAIL_TOP + 0.0015;
        quad(P(d0, lo(ue), y), P(d1, lo(ue), y), P(d1, hi(ue), y), P(d0, hi(ue), y), up, lines);
      }
  }
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
  lineGeo.computeVertexNormals();
  const lineMesh = mesh(lineGeo, mat(0xf2c94c, { ...bias(4) }));
  lineMesh.castShadow = false;
  parent.add(lineMesh);
}
