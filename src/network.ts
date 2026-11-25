import { CROSSOVER_RADIUS, JOIN_ANGLE, leadAt, leadDist, leadMarks, posToS, ringAngle, ringAt, setTrackPath, type Slip, slipZ, TRACK_SPACING, TUNNEL_BEND } from './layout';
import { onSwitchChange, type SwitchId, switchRoute } from './track';
import { state, type TrainPos } from './state';
import { consist } from './trains/consist';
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
}
/** One end of a piece: its start (0) or its end (1). */
type End = `${string}:${0 | 1}`;
/** A switch: the end at its toe (trunk), and those of its two routes (a: route 0, b: route 1). */
interface Junction {
  id: SwitchId;
  trunk: End;
  a: End;
  b: End;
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
/** A zero-length piece joining two switches toe to toe. */
const joint = (id: string, x: number, z: number): Piece => ({ id, len: 0, at: () => ({ x, z, yaw: 0 }) });

interface Network {
  pieces: Map<string, Piece>;
  /** Plain joins, both ways round. */
  joins: Map<End, End>;
  junctions: Junction[];
  /** The piece the train enters the layout on (out of the tunnel) and the ring it goes round. */
  start: string;
  ring: string;
  /** Where the lead-ins' tunnel curves meet their straights (x), and the ring's station count: to read positions against. */
  tunnelX: number;
  stations: number;
}

/**
 * The layout's network: for each track its tunnel curve (centred on (tunnelX, 0)), its straight
 * lead-in (z = −r, up to the points at x = 0) and its ring; with two tracks, the slips (the
 * inner one's mirror past the points) or the crossover between them. Pieces are split at each
 * switch's toe (its centre line's).
 */
export function buildNetwork(R: number, tunnelX: number, stations: number, two: { R2: number; slip: Slip | null; slip2: Slip | null; crossover: { from: number; to: number } | null } | null): Network {
  const pieces = new Map<string, Piece>();
  const joins = new Map<End, End>();
  const junctions: Junction[] = [];
  const add = (p: Piece) => (pieces.set(p.id, p), p);
  const join = (a: End, b: End) => (joins.set(a, b), joins.set(b, a));
  /** A ring's angle (from its join, anticlockwise) at x on its far side (z < 0). */
  const ringAngle = (r: number, x: number) => mod(Math.atan2(-Math.sqrt(r * r - x * x), x) - JOIN_ANGLE, 2 * Math.PI) + JOIN_ANGLE;
  /** A track's tunnel curve, then its lead-in split at the given x: their ids in order. */
  const track = (name: string, r: number, splits: number[]) => {
    add(arc(`${name}.tunnel`, tunnelX, 0, r, -Math.PI / 2 - TUNNEL_BEND, -Math.PI / 2));
    const xs = [tunnelX, ...splits.sort((u, v) => u - v), 0];
    const ids = xs.slice(1).map((x, i) => add(line(`${name}.lead${i}`, xs[i], -r, x, -r)).id);
    // (each split is at a switch's toe: the switch joins the pieces either side)
    join(`${name}.tunnel:1`, `${ids[0]}:0`);
    return ids;
  };
  /** A ring split at the given angles: its pieces' ids in order from its join, and those starting and ending at an angle. */
  const ring = (name: string, r: number, angles: number[]) => {
    const as = [JOIN_ANGLE, ...angles.sort((u, v) => u - v), JOIN_ANGLE + 2 * Math.PI];
    const ids = as.slice(1).map((a, i) => add(arc(`${name}${i}`, 0, 0, r, as[i], a)).id);
    return { ids, from: (a: number) => ids[as.indexOf(a)], to: (a: number) => ids[as.indexOf(a) - 1] };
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
  const ring1 = ring('r1', R, []).ids;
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
  } else junctions.push({ id: 'main', trunk: `${ring1[0]}:0`, a: `${lead1.at(-1)}:1`, b: `${ring1.at(-1)}:1` });

  if (two) {
    const { R2 } = two;
    const lead2 = track('t2', R2, xo ? [xo.to] : []);
    // The outer ring, split where the slips (and the mirror) touch it
    const toes = { slip: sl && ringAngle(R2, sl.to), slip2: sl2 && ringAngle(R2, sl2.from), mirror: sl2 && ringAngle(R2, -sl2.from) };
    const ring2 = ring('r2', R2, Object.values(toes).filter((a): a is number => a !== null));
    // (the piece starting (0) or ending (1) at angle a)
    const ringAt = (a: number, end: 0 | 1) => (end ? ring2.to(a) : ring2.from(a));
    junctions.push({ id: 'main2', trunk: `${ring2.ids[0]}:0`, a: `${lead2.at(-1)}:1`, b: `${ring2.ids.at(-1)}:1` });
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
  return { pieces, joins, junctions, start: 't1.tunnel', ring: ring1[0], tunnelX, stations };
}

/** A switch passed on entering a segment (going forwards): which, whether facing (choosing a route) or trailing, and the route taken. */
type Passage = { id: SwitchId; facing: boolean; route: 0 | 1 };
/** Where leaving a piece at end `out` leads: the end of the next piece entered there, and any switch passed. */
function follow(net: Network, out: End, rest = false): { into: End; passage: Passage | null } | null {
  const plain = net.joins.get(out);
  if (plain) return { into: plain, passage: null };
  for (const j of net.junctions) {
    if (j.trunk === out) {
      const route = rest ? (j.id === 'main' ? 1 : restRoute(j.id)) : switchRoute(j.id);
      const into = route ? j.b : j.a;
      // (toe to toe: through the joint into the next switch)
      return { into, passage: { id: j.id, facing: true, route } };
    }
    if (j.a === out || j.b === out) return { into: j.trunk, passage: { id: j.id, facing: false, route: j.a === out ? 0 : 1 } };
  }
  return null;
}
/** Each switch's resting route, for laying the train's usual path. */
const restRoute = (id: SwitchId): 0 | 1 => (id === 'main2' || id === 'slipRing' || id === 'mirror' ? 1 : 0);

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
  if (ring) {
    const q = p.at(u);
    return { on: 'ring', track: ring[1] === '2' ? 2 : 1, at: ringAt(Math.atan2(q.z, q.x), route!.network.stations), n: route!.network.stations, rev };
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
 * Lays the route afresh with s at a position, on the layout as it's built now; returns that s. On the
 * usual path (not off it, and on the train's own track), it's the usual route with its own s; else a
 * route through that piece at the given s (an outer track's place on the train's own if this layout
 * has only that). Null if there's no such place (a junction piece this layout lacks).
 */
export function layAt(pos: TrainPos, s: number): number | null {
  const r = route!;
  const net = r.network;
  if (!state.offRoute && pos.on !== 'piece' && pos.track === 1) {
    r.reset();
    return posToS(pos) - consist.leadAhead;
  }
  const pieces = [...net.pieces.values()];
  if (pos.on === 'ring') {
    const ofTrack = (t: number) => pieces.filter((p) => RING.exec(p.id)?.[1] === String(t));
    const ring = ofTrack(pos.track).length ? ofTrack(pos.track) : ofTrack(1);
    const a = ringAngle(pos.at, pos.n);
    for (const p of ring) {
      // (each a piece of the ring anticlockwise from where it starts)
      const q = p.at(0);
      const u = Math.hypot(q.x, q.z) * mod(a - Math.atan2(q.z, q.x), 2 * Math.PI);
      if (u > p.len + 1e-9) continue;
      r.placeOn(p, Math.min(u, p.len), pos.rev, s);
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
onSwitchChange(() => route?.forgetBeyond(state.s - consist.tail - 1, state.s + consist.front + 1));
