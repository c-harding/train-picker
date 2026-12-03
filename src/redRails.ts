import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { arcSlabGeometry, mod, TAU } from './util';
import { FLANGEWAY, RAIL_TOP, RAIL_W } from './railway';
import { consist } from './trains/consist';
import { bladeLength, TUNNEL_BEND } from './layout';
import { loopLength, loopShape, loopSlabGeometry, STRAIGHT_STATIONS } from './loop';
import { type JunctionRail } from './junction';
import { type Link, type LinkEnd } from './track';
import { JOIN_OVERLAP } from './railMaterials';

// ---------------------------------------------------------------------------
// (?debug=red-rail) The space the wheels' flanges need, drawn in red.
// ---------------------------------------------------------------------------

/** (?debug=red-rail) The red bars' depth, and their bottom: from 5 mm below the rail top. */
const RED_H = 0.03;
const RED_BOTTOM = RAIL_TOP - 0.005 - RED_H;

/** (?debug=red-rail) The red flange space along the route of rail r and its partner, from x0 to x1 (see buildRedRails). */
export function redRoute(r: JunctionRail, x0: number, x1: number, p0 = x0, p1 = x1, joins: [{ x: number; z: (x: number) => number }, { x: number; z: (x: number) => number }] | null = null): THREE.Mesh {
  // (the rail from x0 to x1, its partner from p0 to p1; each ending square to the rail it runs on onto, if given)
  const strip = (q: JunctionRail, a: number, b: number, join?: { x: number; z: (x: number) => number }) => redStrip(q.z, a, b, q.flange * (RAIL_W / 2 + FLANGEWAY / 2), join);
  const parts = [strip(r, x0, x1, joins?.[0]), strip(r.partner!, p0, p1, joins?.[1])];
  const m = new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshBasicMaterial({ color: 0xff0000 }));
  parts.forEach((p) => p.dispose());
  return m;
}

/**
 * (?debug=red-rail) A red bar along the line z(x) set off by o along its normal, from x0 to x1: one
 * strip, each section square to the line, so it neither cracks round a curve nor ends askew.
 */
export function redStrip(z: (x: number) => number, x0: number, x1: number, o: number, join?: { x: number; z: (x: number) => number }): THREE.BufferGeometry {
  const n = Math.max(1, Math.ceil((x1 - x0) / 0.25));
  const pos: number[] = [];
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    // (at the end where it runs on onto another rail, `join`: its section square to that rail, as
    // that rail's own red starts there, so the two meet without a step)
    const zz = join && Math.abs(x - join.x) < 1e-9 ? join.z : z;
    const k = (zz(x + 1e-4) - zz(x - 1e-4)) / 2e-4;
    const l = Math.hypot(1, k);
    const [nx, nz] = [-k / l, 1 / l];
    for (const side of [-1, 1]) {
      const w = o + (side * FLANGEWAY) / 2;
      for (const y of [RED_BOTTOM, RED_BOTTOM + RED_H]) pos.push(x + nx * w, y, zz(x) + nz * w);
    }
  }
  // (four corners per section: inner bottom, inner top, outer bottom, outer top)
  const idx: number[] = [];
  const quad = (a: number, b: number, c: number, d: number) => idx.push(a, b, c, a, c, d);
  for (let i = 0; i < n; i++) {
    const [s, t] = [4 * i, 4 * (i + 1)];
    quad(s + 1, s + 3, t + 3, t + 1); // top
    quad(s, t, t + 2, s + 2); // bottom
    quad(s, s + 1, t + 1, t); // inner side
    quad(s + 2, t + 2, t + 3, s + 3); // outer side
  }
  quad(0, 2, 3, 1);
  const e = 4 * n;
  quad(e, e + 1, e + 3, e + 2);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  return geo;
}

/**
 * Debug (?debug=red-rail): the space the wheels' flanges need, as a red bar against the inner
 * face of each running rail: across the whole 50 mm flangeway (a real flange is 32 mm thick) and
 * 30 mm deep, from 5 mm below the rail top. Anything touching it is in a wheel's way. Built along each track's centre line: the
 * train's (ring radius R, lead-in along z = −R, tunnel curve) and with two tracks the outer one
 * and the crossover. Along switch blades each switch has its own, per route (see redRoute).
 */
export function buildRedRails(R: number, leadStart: number, outer: { R2: number; links: Link[] } | null): THREE.Group {
  const g = new THREE.Group();
  const material = new THREE.MeshBasicMaterial({ color: 0xff0000 });
  const W = FLANGEWAY; // (from the rail's face across the whole flangeway)
  const H = RED_H;
  const bottom = RED_BOTTOM;
  const d = consist.halfGauge - RAIL_W / 2 - W / 2; // each red rail's centre from the track's
  /** A mesh of both red rails round an arc about (cx, cz) of radius r, between angles a0 < a1. */
  const arc = (cx: number, cz: number, r: number, a0: number, a1: number) =>
    new THREE.Mesh(
      mergeGeometries([-d, d].map((o) => arcSlabGeometry(r + o - W / 2, r + o + W / 2, a0, a1, H, bottom).translate(cx, 0, cz)))!,
      material,
    );
  /** Both red rails along a straight lead-in at z, from x0 to x1. */
  const line = (z: number, x0: number, x1: number) =>
    new THREE.Mesh(mergeGeometries([-d, d].map((o) => new THREE.BoxGeometry(x1 - x0, H, W).translate((x0 + x1) / 2, bottom + H / 2, z + o)))!, material);
  /**
   * Both red rails round the loop track whose lead-in is along z = −r, from x = x0 forwards (round
   * the loop) to x = x1, both near the points: each ending level with its rail's point at that x
   * (a blade's section, set off from the rail along its normal, takes over there: on a curve that
   * keeps the angle). Near the points the loop is its corner behind them, and the corner or (straight
   * stations) a straight ahead.
   */
  const rc = loopShape().corner;
  /** (only the inner rail, side 0, or the outer, side 1, if given) */
  const ring = (r: number, x0: number, x1: number, side?: 0 | 1) =>
    new THREE.Mesh(
      mergeGeometries((side === undefined ? [-d, d] : [side ? d : -d]).flatMap((o) => {
        const rr = rc + r - R + Math.sign(o) * consist.halfGauge;
        const at = (x: number) => mod(x > 0 && STRAIGHT_STATIONS ? x : rc * Math.asin(x / rr), loopLength());
        // (run on a little into the next red at each end, so no crack shows between them: see JOIN_OVERLAP)
        const d0 = at(x0);
        return loopSlabGeometry(d0 - JOIN_OVERLAP, at(x1) + (at(x1) <= d0 ? loopLength() : 0) + JOIN_OVERLAP, r - R + o - W / 2, r - R + o + W / 2, H, bottom);
      }))!,
      material,
    );
  // Each track: its ring and lead-in, and round the tunnel's curve; up to the blades of its
  // points, and of the links' where they join it (between a toe and its heel)
  const links = outer?.links ?? [];
  /** The links' blades on a track, as x spans in order along it (round a ring from its points: x > 0 first). */
  const order = ([u]: number[]) => (u < 0 ? TAU * R : 0) + u;
  const gaps = (track: LinkEnd, side?: 0 | 1) => links.flatMap((l) => l.ends.flatMap((e, i) => (e !== track ? [] : [i === 1 && side !== undefined && l.farRails ? l.farRails[side] : l.spans[i]]))).sort((u, v) => order(u) - order(v));
  /** The pieces from x0 to x1 between the gaps, each added as piece(from, to). */
  const between = (spans: number[][], x0: number, x1: number, piece: (a: number, b: number) => THREE.Object3D) => {
    let at = x0;
    for (const [u, v] of spans) {
      // (none where a gap starts right where the last ended: round a ring that would be all the way round)
      if (u - at > 1e-6) g.add(piece(at, u));
      at = v;
    }
    g.add(piece(at, x1));
  };
  // (round the ring from the points, broken at every link's blades on it: each rail at its own)
  for (const side of [0, 1] as const) between(gaps('ring1', side), 0, -bladeLength(R), (a, b) => ring(R, a, b, side));
  between(gaps('lead1'), leadStart, -bladeLength(R), (a, b) => line(-R, a, b));
  g.add(arc(leadStart, 0, R, -Math.PI / 2 - TUNNEL_BEND, -Math.PI / 2));
  if (outer) {
    const { R2 } = outer;
    // (round the ring from the points, so the gaps short of it come in order along it)
    for (const side of [0, 1] as const) between(gaps('ring2', side), 0, -bladeLength(R2), (a, b) => ring(R2, a, b, side));
    between(gaps('lead2'), leadStart, -bladeLength(R2), (a, b) => line(-R2, a, b));
    g.add(arc(leadStart, 0, R2, -Math.PI / 2 - TUNNEL_BEND, -Math.PI / 2));
  }
  return g;
}
