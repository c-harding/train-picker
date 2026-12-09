import * as THREE from 'three';
import { trainOnLine } from './lineNeeds';
import { CROSSOVER_RADIUS, JOIN_ANGLE, scissorsOffset, leadAt, leadDist, leadMarks, posToMid, ringAt, ringDist, runTrack, setTrackPath, type Slip, slipZ, TRACK_SPACING, TUNNEL_BEND } from './layout';
import { loopLength, loopParts, loopPoint } from './loop';
import { onSwitchChange, type SwitchId, switchRoute } from './switches';
import { state, type TrainPos } from './state';
import { mod } from './util';

/**
 * The track as a network: pieces of track (each a line or an arc, with a length and a pose at
 * any distance along it) joined end to end, or at switches. The train runs along a route through
 * it: the pieces it has come along, and ahead those the switches send it onto.
 */

type Pose = { x: number; z: number; yaw: number };
/** A piece of track: its length, and its centre line's pose at u along it (extrapolated past either end). */
interface Piece {
  id: string;
  len: number;
  at: (u: number) => Pose;
  /** A piece of a loop track: level with d0 to d1 round the loop (on the train's track), o outwards from it. */
  ring?: { d0: number; d1: number; o: number };
}
/** One end of a piece: its start (0) or its end (1). */
type End = `${string}:${0 | 1}`;
/** A switch: the end at its toe (trunk), and those of its two routes (a: route 0, b: route 1); the route it rests at, for the usual path, if not as restRoute has it. */
interface Junction {
  id: SwitchId;
  trunk: End;
  a: End;
  b: End;
  rest?: 0 | 1;
}

const yawOf = (dx: number, dz: number) => Math.atan2(-dz, dx);
function line(id: string, x0: number, z0: number, x1: number, z1: number): Piece {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const [ux, uz] = [(x1 - x0) / len, (z1 - z0) / len];
  const yaw = yawOf(ux, uz);
  return { id, len, at: (u) => ({ x: x0 + ux * u, z: z0 + uz * u, yaw }) };
}
/** An arc about (cx, cz) of radius r, from angle a0 to a1 (either way round). */
function arc(id: string, cx: number, cz: number, r: number, a0: number, a1: number): Piece {
  const sgn = Math.sign(a1 - a0) || 1;
  return {
    id,
    len: r * Math.abs(a1 - a0),
    at: (u) => {
      const a = a0 + (sgn * u) / r;
      return { x: cx + r * Math.cos(a), z: cz + r * Math.sin(a), yaw: yawOf(-sgn * Math.sin(a), sgn * Math.cos(a)) };
    },
  };
}
/** A piece following the loop from d0 to d1 (round from the points, on the train's track), off(d) out from the train's track: as points every 0.25 m along it. */
function alongLoop(id: string, off: (d: number) => number, d0: number, d1: number): Piece {
  const n = Math.max(2, Math.ceil((d1 - d0) / 0.25));
  const pts = Array.from({ length: n + 1 }, (_, i) => loopPoint(d0 + ((d1 - d0) * i) / n, off(d0 + ((d1 - d0) * i) / n)));
  const at0 = [0];
  for (let i = 1; i <= n; i++) at0.push(at0[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  return {
    id,
    len: at0[n],
    at: (u) => {
      let i = 1;
      while (i < n && at0[i] < u) i++;
      const [p, q] = [pts[i - 1], pts[i]];
      const k = THREE.MathUtils.clamp((u - at0[i - 1]) / (at0[i] - at0[i - 1] || 1), 0, 1);
      return { x: p.x + (q.x - p.x) * k, z: p.z + (q.z - p.z) * k, yaw: yawOf(q.x - p.x, q.z - p.z) };
    },
  };
}
/** A zero-length piece joining two switches toe to toe. */
const joint = (id: string, x: number, z: number): Piece => ({ id, len: 0, at: () => ({ x, z, yaw: 0 }) });

interface Network {
  pieces: Map<string, Piece>;
  /** Plain joins, both ways round. */
  joins: Map<End, End>;
  junctions: Junction[];
  /** The piece the train enters the layout on (out of the tunnel) and the ring it goes round: the run track's. */
  start: string;
  ring: string;
  /** Where the lead-ins' tunnel curves meet their straights (x), and the ring's station count: to read positions against. */
  tunnelX: number;
  stations: number;
}

/**
 * The layout's network: for each track its tunnel curve (centred on (tunnelX, 0)), its straight
 * lead-in (z = −r, up to the points at x = 0) and its ring; with two tracks, the slips (the
 * inner one's mirror past the points) or the crossover between them, or (straight stations) the
 * double crossover of that length on the straight ahead of the points. Pieces are split at each
 * switch's toe (its centre line's).
 */
export function buildNetwork(R: number, tunnelX: number, stations: number, two: { R2: number; slip: Slip | null; slip2: Slip | null; crossover: { from: number; to: number } | null; scissors: { length: number; radius: number } | null } | null): Network {
  const pieces = new Map<string, Piece>();
  const joins = new Map<End, End>();
  const junctions: Junction[] = [];
  const add = (p: Piece) => (pieces.set(p.id, p), p);
  const join = (a: End, b: End) => (joins.set(a, b), joins.set(b, a));
  /** (the circle) How far round from its join a ring of radius r is level with x on its far side (z < 0), on the train's ring. */
  const ringD = (r: number, x: number) => R * mod(Math.atan2(-Math.sqrt(r * r - x * x), x) - JOIN_ANGLE, 2 * Math.PI);
  /** A track's tunnel curve, then its lead-in split at the given x: their ids in order. */
  const track = (name: string, r: number, splits: number[]) => {
    add(arc(`${name}.tunnel`, tunnelX, 0, r, -Math.PI / 2 - TUNNEL_BEND, -Math.PI / 2));
    const xs = [tunnelX, ...splits.sort((u, v) => u - v), 0];
    const ids = xs.slice(1).map((x, i) => add(line(`${name}.lead${i}`, xs[i], -r, x, -r)).id);
    // (each split is at a switch's toe: the switch joins the pieces either side)
    join(`${name}.tunnel:1`, `${ids[0]}:0`);
    return ids;
  };
  /**
   * A loop track o outwards from the train's, as a piece for each straight and corner, split also
   * level with the given distances round the loop: its pieces' ids in order from its join, and
   * those starting and ending at one of those distances.
   */
  const ring = (name: string, o: number, splits: number[]) => {
    const parts = loopParts(0, loopLength()).flatMap(({ d0, d1, r }) => {
      const ds = [d0, ...splits.filter((d) => d > d0 && d < d1).sort((u, v) => u - v), d1];
      return ds.slice(1).map((d, i) => ({ d0: ds[i], d1: d, r }));
    });
    const cuts = parts.map((q) => q.d0);
    const ids = parts.map(({ d0, d1, r }, i) => {
      const a = loopPoint(d0, o);
      const b = loopPoint(d1, o);
      // (a corner round its centre, in from the track by its radius there)
      const [cx, cz] = [a.x - (r + o) * Math.sin(a.psi), a.z + (r + o) * Math.cos(a.psi)];
      const p = r ? arc(`${name}${i}`, cx, cz, r + o, a.psi - Math.PI / 2, a.psi - Math.PI / 2 + (d1 - d0) / r) : line(`${name}${i}`, a.x, a.z, b.x, b.z);
      return add({ ...p, ring: { d0, d1, o } }).id;
    });
    // (each piece runs into the next, except at the splits: those are switches' toes, which join them)
    for (let i = 1; i < ids.length; i++) if (!splits.includes(cuts[i])) join(`${ids[i - 1]}:1`, `${ids[i]}:0`);
    return { ids, from: (d: number) => ids[cuts.indexOf(d)], to: (d: number) => ids[cuts.indexOf(d) - 1] };
  };
  /** A slip's curve as an arc, from x0 to x1 (x increasing). */
  const slipArc = (id: string, sl: Slip, x0: number, x1: number) => {
    const [cx, cz] = sl.centre;
    const ang = (x: number) => Math.atan2(slipZ(sl, x) - cz, x - cx);
    return add(arc(id, cx, cz, sl.radius, ang(x0), ang(x1)));
  };
  /** The piece of a split track whose start is at x (pieces in order along x). */
  const startingAt = (ids: string[], x: number) => ids.find((id) => Math.abs(pieces.get(id)!.at(0).x - x) < 1e-6)!;
  const endingAt = (ids: string[], x: number) => ids.find((id) => Math.abs(pieces.get(id)!.at(pieces.get(id)!.len).x - x) < 1e-6)!;

  const sl = two?.slip ?? null;
  const sl2 = two?.slip2 ?? null;
  const xo = two?.crossover ?? null;
  const lead1 = track('t1', R, [...(sl ? [sl.from] : []), ...(sl2 ? [sl2.to] : []), ...(xo ? [xo.from] : [])]);
  const sc = two?.scissors?.length ?? 0;
  const loop1 = ring('r1', 0, sc ? [sc] : []);
  const ring1 = loop1.ids;
  let [start, ringStart] = ['t1.tunnel', ring1[0]];
  // The train's points at x = 0, their routes back towards −x: the lead-in (a) and the ring's end (b);
  // with the mirror, toe to toe with its points, whose routes run on: the mirror (a) and the ring (b)
  if (sl2) {
    add(joint('j', 0, -R));
    junctions.push({ id: 'main', trunk: 'j:0', a: `${lead1.at(-1)}:1`, b: `${ring1.at(-1)}:1` });
    add(line('m.straight', 0, -R, -sl2.to, -R));
    const [cx, cz] = sl2.centre;
    const mirrored = { ...sl2, centre: [-cx, cz] as [number, number] };
    const ang = (x: number) => Math.atan2(slipZ(mirrored, x) - cz, x + cx);
    add(arc('m.curve', -cx, cz, sl2.radius, ang(-sl2.to), ang(-sl2.from)));
    join('m.straight:1', 'm.curve:0');
    junctions.push({ id: 'mirror', trunk: 'j:1', a: 'm.straight:0', b: `${ring1[0]}:0` });
  } else if (sc) {
    // (the double crossover's facing switch on the train's track, toe to toe with its points)
    add(joint('j', 0, -R));
    junctions.push({ id: 'main', trunk: 'j:0', a: `${lead1.at(-1)}:1`, b: `${ring1.at(-1)}:1` });
    junctions.push({ id: 'mirror', trunk: 'j:1', a: `${ring1[0]}:0`, b: 'xA1:0', rest: 0 });
  } else junctions.push({ id: 'main', trunk: `${ring1[0]}:0`, a: `${lead1.at(-1)}:1`, b: `${ring1.at(-1)}:1` });

  if (two) {
    const { R2 } = two;
    const lead2 = track('t2', R2, xo ? [xo.to] : []);
    // The outer ring, split where the slips (and the mirror) touch it
    const toes = { slip: sl && ringD(R2, sl.to), slip2: sl2 && ringD(R2, sl2.from), mirror: sl2 && ringD(R2, -sl2.from) };
    const ring2 = ring('r2', R2 - R, [...Object.values(toes).filter((d): d is number => d !== null), ...(sc ? [sc] : [])]);
    if (runTrack() === 2) [start, ringStart] = ['t2.tunnel', ring2.ids[0]];
    // (the piece starting (0) or ending (1) level with d)
    const ringAt = (d: number, end: 0 | 1) => (end ? ring2.to(d) : ring2.from(d));
    if (sc) {
      // The double crossover: toe to toe with each track's points, a diagonal off each, outwards
      // from the train's track and inwards from the outer one, each two arcs of the same radius
      // reversing halfway; they cross in the middle, and join the other track at x = sc
      add(joint('j2', 0, -R2));
      junctions.push({ id: 'main2', trunk: 'j2:0', a: `${lead2.at(-1)}:1`, b: `${ring2.ids.at(-1)}:1` });
      junctions.push({ id: 'xoLead2', trunk: 'j2:1', a: `${ring2.ids[0]}:0`, b: 'xB1:0' });
      // (each diagonal laid round the loop, how far out it is d along from the toes (see
      // scissorsOffset); in halves either side of where its curves reverse; the other's out from
      // the outer track inwards, its mirror image across the middle between the tracks)
      const s = R2 - R;
      const off = (d: number) => scissorsOffset(s, sc, two.scissors!.radius, d);
      add(alongLoop('xA1', off, 0, sc / 2));
      add(alongLoop('xA2', off, sc / 2, sc));
      join('xA1:1', 'xA2:0');
      add(alongLoop('xB1', (d) => s - off(d), 0, sc / 2));
      add(alongLoop('xB2', (d) => s - off(d), sc / 2, sc));
      join('xB1:1', 'xB2:0');
      junctions.push({ id: 'mirrorRing', trunk: `${ring2.from(sc)}:0`, a: `${ring2.to(sc)}:1`, b: 'xA2:1' });
      junctions.push({ id: 'xoLead', trunk: `${loop1.from(sc)}:0`, a: `${loop1.to(sc)}:1`, b: 'xB2:1' });
    } else junctions.push({ id: 'main2', trunk: `${ring2.ids[0]}:0`, a: `${lead2.at(-1)}:1`, b: `${ring2.ids.at(-1)}:1` });
    if (sl && toes.slip !== null) {
      // Leaving the train's lead-in at sl.from (its routes on towards +x), onto the outer ring at
      // sl.to (its routes back towards −x)
      slipArc('s1', sl, sl.from, sl.to);
      junctions.push({ id: 'slipLead', trunk: `${endingAt(lead1, sl.from)}:1`, a: `${startingAt(lead1, sl.from)}:0`, b: 's1:0' });
      junctions.push({ id: 'slipRing', trunk: `${ringAt(toes.slip, 0)}:0`, a: 's1:1', b: `${ringAt(toes.slip, 1)}:1` });
    }
    if (sl2 && toes.slip2 !== null && toes.mirror !== null) {
      // Leaving the outer ring at sl2.from (routes on towards +x), onto the train's lead-in at
      // sl2.to (routes back towards −x); its mirror onto the outer ring (routes back towards −x)
      slipArc('s2', sl2, sl2.from, sl2.to);
      junctions.push({ id: 'slip2Ring', trunk: `${ringAt(toes.slip2, 1)}:1`, a: `${ringAt(toes.slip2, 0)}:0`, b: 's2:0' });
      junctions.push({ id: 'slip2Lead', trunk: `${startingAt(lead1, sl2.to)}:0`, a: `${endingAt(lead1, sl2.to)}:1`, b: 's2:1' });
      junctions.push({ id: 'mirrorRing', trunk: `${ringAt(toes.mirror, 0)}:0`, a: `${ringAt(toes.mirror, 1)}:1`, b: 'm.curve:1' });
    }
    if (xo) {
      // Two arcs reversing halfway: off the train's lead-in at xo.from, onto the outer one's at xo.to
      const Rc = CROSSOVER_RADIUS;
      const mid = (xo.from + xo.to) / 2;
      const zMid = -R - Rc + Math.sqrt(Rc * Rc - (mid - xo.from) ** 2);
      add(arc('x1', xo.from, -R - Rc, Rc, Math.PI / 2, Math.atan2(zMid + R + Rc, mid - xo.from)));
      add(arc('x2', xo.to, -R - TRACK_SPACING + Rc, Rc, Math.atan2(zMid + R + TRACK_SPACING - Rc, mid - xo.to), -Math.PI / 2));
      join('x1:1', 'x2:0');
      junctions.push({ id: 'xoLead', trunk: `${endingAt(lead1, xo.from)}:1`, a: `${startingAt(lead1, xo.from)}:0`, b: 'x1:0' });
      junctions.push({ id: 'xoLead2', trunk: `${startingAt(lead2, xo.to)}:0`, a: `${endingAt(lead2, xo.to)}:1`, b: 'x2:1' });
    }
  }
  return { pieces, joins, junctions, start, ring: ringStart, tunnelX, stations };
}

/**
 * Every way through the switches: for each switch and each of its routes, the track from `reach`
 * back beyond its toe to `reach` along that route (every way on, both ways at a facing switch), as
 * points every `step` along it.
 */
export function junctionPaths(net: Network, reach: number, step = 0.5): [number, number][][] {
  type Run = { p: Piece; rev: boolean; upTo: number }[];
  /** The ways on from entering a piece at `end`, as far as `dist` (only so far along the last piece). */
  const enter = (end: End, dist: number): Run[] => {
    const [id, k] = end.split(':');
    const p = net.pieces.get(id)!;
    const seg = { p, rev: k === '1', upTo: Math.min(p.len, dist) };
    if (p.len >= dist) return [[seg]];
    const on = beyond(`${id}:${k === '1' ? 0 : 1}`, dist - p.len);
    return on.length ? on.map((run) => [seg, ...run]) : [[seg]];
  };
  /** The ways on beyond leaving a piece at `out`. */
  const beyond = (out: End, dist: number): Run[] => {
    const plain = net.joins.get(out);
    if (plain) return enter(plain, dist);
    for (const j of net.junctions) {
      if (j.trunk === out) return [...enter(j.a, dist), ...enter(j.b, dist)];
      if (j.a === out || j.b === out) return enter(j.trunk, dist);
    }
    return [];
  };
  /** A run's points every step, from where it starts. */
  const points = (run: Run): [number, number][] =>
    run.flatMap(({ p, rev, upTo }) => {
      const n = Math.max(1, Math.ceil(upTo / step));
      return Array.from({ length: n }, (_, i) => {
        const q = p.at(rev ? p.len - (upTo * i) / n : (upTo * i) / n);
        return [q.x, q.z] as [number, number];
      });
    });
  const paths: [number, number][][] = [];
  for (const j of net.junctions)
    for (const route of [j.a, j.b])
      for (const back of enter(j.trunk, reach))
        for (const on of enter(route, reach)) {
          // (each point once: pieces meet end to end, and a joint between switches has no length)
          const pts = [...points(back).reverse(), ...points(on)];
          paths.push(pts.filter((q, i) => !i || Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) > 1e-6));
        }
  return paths;
}

/** A switch passed on entering a segment (going forwards): which, whether facing (choosing a route) or trailing, and the route taken. */
type Passage = { id: SwitchId; facing: boolean; route: 0 | 1 };
/** Where leaving a piece at end `out` leads: the end of the next piece entered there, and any switch passed. */
function follow(net: Network, out: End, rest = false): { into: End; passage: Passage | null } | null {
  const plain = net.joins.get(out);
  if (plain) return { into: plain, passage: null };
  for (const j of net.junctions) {
    if (j.trunk === out) {
      const route = rest ? (j.rest ?? restRoute(j.id)) : switchRoute(j.id);
      const into = route ? j.b : j.a;
      // (toe to toe: through the joint into the next switch)
      return { into, passage: { id: j.id, facing: true, route } };
    }
    if (j.a === out || j.b === out) return { into: j.trunk, passage: { id: j.id, facing: false, route: j.a === out ? 0 : 1 } };
  }
  return null;
}
/** Each switch's resting route, for laying the train's usual path. */
const restRoute = (id: SwitchId): 0 | 1 => (id === 'main' || id === 'main2' || id === 'slipRing' || id === 'mirror' ? 1 : 0);

type Segment = { p: Piece; rev: boolean; s0: number; passage: Passage | null };
const endOf = (g: Segment) => g.s0 + g.p.len;
const pieceEnd = (g: Segment, side: 'out' | 'in'): End => `${g.p.id}:${(side === 'out') !== g.rev ? 1 : 0}`;

/**
 * The train's route: segments of pieces in order, each at a distance s along it, extended either
 * way as far as asked (ahead as the switches are set, behind as they were). Its usual layout puts
 * s = 0 at the train's points, out of the tunnel and along the lead-in before, round the ring after.
 */
class Route {
  private segs: Segment[] = [];
  constructor(private net: Network) {
    this.reset();
  }
  /** Back to the usual path: out of the tunnel, along the lead-in, round the ring, s = 0 at the points. */
  reset(): void {
    const start = this.net.pieces.get(this.net.start)!;
    this.segs = [{ p: start, rev: false, s0: 0, passage: null }];
    // (with every switch at rest as far as the ring, then the ring starts at s = 0)
    while (this.segs.at(-1)!.p.id !== this.net.ring && this.extend(1, true));
    const shift = -this.segs.at(-1)!.s0;
    for (const g of this.segs) g.s0 += shift;
  }
  /** Adds the next segment ahead (dir 1) or behind (−1); false at a dead end. */
  private extend(dir: 1 | -1, rest = false): boolean {
    const edge = dir > 0 ? this.segs.at(-1)! : this.segs[0];
    const next = follow(this.net, pieceEnd(edge, dir > 0 ? 'out' : 'in'), rest);
    if (!next) return false;
    const [id, end] = next.into.split(':');
    const p = this.net.pieces.get(id)!;
    if (dir > 0) this.segs.push({ p, rev: end === '1', s0: endOf(edge), passage: next.passage });
    else {
      // (entered backwards: the segment behind ends where this one starts; its switch facing or
      // trailing as seen going forwards)
      edge.passage = next.passage && { ...next.passage, facing: !next.passage.facing };
      this.segs.unshift({ p, rev: end === '0', s0: edge.s0 - p.len, passage: null });
    }
    return true;
  }
  /** The segment at s, extending the route to reach it (its first or last at a dead end). */
  private at(s: number): Segment {
    while (s >= endOf(this.segs.at(-1)!) && this.extend(1));
    while (s < this.segs[0].s0 && this.extend(-1));
    let [lo, hi] = [0, this.segs.length - 1];
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.segs[mid].s0 <= s) lo = mid;
      else hi = mid - 1;
    }
    return this.segs[lo];
  }
  pose(s: number): Pose {
    const g = this.at(s);
    const u = s - g.s0;
    if (!g.rev) return g.p.at(u);
    const q = g.p.at(g.p.len - u);
    return { x: q.x, z: q.z, yaw: q.yaw + Math.PI };
  }
  /** The pieces' ids and the s range each covers, from s0 to s1 (extending as needed). */
  span(s0: number, s1: number): { id: string; rev: boolean; s0: number; s1: number; passage: Passage | null }[] {
    this.at(s0);
    this.at(s1);
    return this.segs.filter((g) => endOf(g) >= s0 && g.s0 <= s1).map((g) => ({ id: g.p.id, rev: g.rev, s0: g.s0, s1: endOf(g), passage: g.passage }));
  }
  /** Where s is: on which piece, which way round (rev: s runs against the piece's own way), and how far along it (in its own way). */
  locate(s: number): { p: Piece; rev: boolean; u: number } {
    const g = this.at(s);
    return { p: g.p, rev: g.rev, u: g.rev ? g.p.len - (s - g.s0) : s - g.s0 };
  }
  /** Lays the route afresh from a point u along a piece (in its own way), put at s, running against the piece's way if rev. */
  placeOn(p: Piece, u: number, rev: boolean, s: number): void {
    this.segs = [{ p, rev, s0: s - (rev ? p.len - u : u), passage: null }];
  }
  get network(): Network {
    return this.net;
  }
  /** Forgets the route beyond s0 (behind) and s1 (ahead), to be laid again from the switches as they're now set. */
  forgetBeyond(s0: number, s1: number): void {
    this.segs = this.segs.filter((g) => endOf(g) >= s0 && g.s0 <= s1);
    if (!this.segs.length) this.reset();
  }
}

/** The train's route, once the layout is built: trackPose follows it. */
export let route: Route | null = null;
export function layRoute(net: Network): void {
  route = new Route(net);
  setTrackPath((s) => route!.pose(s));
}
const RING = /^r([12])\d+$/;
const LEAD = /^t([12])\.(?:lead\d+|tunnel)$/;
/** A track's radius (its ring's, and its tunnel curve's). */
const trackRadius = (track: 1 | 2) => state.radius + (track === 2 ? TRACK_SPACING : 0);

/** Where on the network s is (the train's middle, say), as a position (see TrainPos), read against the layout the route was laid on. */
export function posAt(s: number): TrainPos {
  const { p, rev, u } = route!.locate(s);
  const ring = RING.exec(p.id);
  if (ring && p.ring) {
    const { d0, d1 } = p.ring;
    return { on: 'ring', track: ring[1] === '2' ? 2 : 1, at: ringAt(d0 + ((d1 - d0) * u) / p.len), n: route!.network.stations, rev };
  }
  const lead = LEAD.exec(p.id);
  if (lead) {
    const track = lead[1] === '2' ? 2 : 1;
    // (the distance back from the points: on the straight its x, round the tunnel curve on from where that starts)
    const d = p.id.endsWith('tunnel') ? route!.network.tunnelX - (p.len - u) : p.at(u).x;
    return { on: 'lead', track, b: leadAt(d, leadMarks(trackRadius(track))), rev };
  }
  return { on: 'piece', id: p.id, u: p.len ? u / p.len : 0, rev };
}
/**
 * Lays the route afresh with the train's middle at a position, on the layout as it's built now, s
 * along it; returns that s. On the usual path (not off it), it's the usual route (on the run track)
 * with its own s; else a route through that piece at the given s (an outer track's place on the
 * train's own if this layout has only that). Null if there's no such place (a junction piece this
 * layout lacks).
 */
export function layAt(pos: TrainPos, s: number): number | null {
  const r = route!;
  const net = r.network;
  // (on the usual path whichever track it recorded: a change of stock may have moved that path)
  if (!state.offRoute && pos.on !== 'piece') {
    r.reset();
    return posToMid(pos);
  }
  const pieces = [...net.pieces.values()];
  if (pos.on === 'ring') {
    const ofTrack = (t: number) => pieces.filter((p) => RING.exec(p.id)?.[1] === String(t));
    const ring = ofTrack(pos.track).length ? ofTrack(pos.track) : ofTrack(1);
    const d = ringDist(pos.at, pos.n);
    for (const p of ring) {
      const { d0, d1 } = p.ring!;
      const k = mod(d - d0, loopLength());
      if (k > d1 - d0 + 1e-9) continue;
      r.placeOn(p, Math.min((k / (d1 - d0)) * p.len, p.len), pos.rev, s);
      return s;
    }
    return null;
  }
  if (pos.on === 'lead') {
    const track = net.pieces.has(`t${pos.track}.tunnel`) ? pos.track : 1;
    const d = leadDist(pos.b, leadMarks(trackRadius(track)));
    const straight = pieces.find((p) => LEAD.exec(p.id)?.[1] === String(track) && !p.id.endsWith('tunnel') && p.at(0).x <= d && d <= p.at(p.len).x);
    if (straight) r.placeOn(straight, d - straight.at(0).x, pos.rev, s);
    else {
      const tunnel = net.pieces.get(`t${track}.tunnel`)!;
      r.placeOn(tunnel, Math.min(Math.max(tunnel.len - (net.tunnelX - d), 0), tunnel.len), pos.rev, s);
    }
    return s;
  }
  const p = net.pieces.get(pos.id);
  if (!p) return null;
  r.placeOn(p, pos.u * p.len, pos.rev, s);
  return s;
}

// A switch set a new way: the route is laid again beyond the train (it can't be thrown under it)
onSwitchChange(() => route?.forgetBeyond(trainOnLine().rear() - 1, trainOnLine().front() + 1));
