/**
 * Rigid bodies on a track: where a train's vehicles lie and how far they stand out, for the train
 * (laying itself) and the line (its beds, its tightest ring, its platforms) alike.
 */

/**
 * A body end's outline in plan, from the end's middle out to the full-width side: points [how far
 * back from the end (negative: beyond it, a bumper), half-width there], back ascending; straight
 * between them, from the end's middle to the first (if that's out at the side), full width behind
 * the last. None: a square end.
 */
export type EndOutline = [number, number][];

/** A vehicle seen from above: body length, its pivots' distances ahead of and behind its centre, and body width. */
export interface Footprint {
  /** Its centre's distance ahead of the train's middle, as built (straight; behind: negative). */
  offset: number;
  len: number;
  front: number;
  back: number;
  width: number;
  ends?: { front?: EndOutline; back?: EndOutline };
}

/** How far an end's outline reaches beyond the body's end (a bumper). */
export const beyondEnd = (o?: EndOutline) => Math.max(0, -(o?.[0]?.[0] ?? 0));

/** The outline's half-width s back from the body's end (at most half the full width). */
export function halfWidthAt(o: EndOutline | undefined, s: number, full: number): number {
  if (!o?.length) return full;
  const pts: EndOutline = o[0][1] > 0 ? [[Math.min(0, o[0][0]), 0], ...o] : o;
  if (s < pts[0][0]) return 0;
  for (let i = 1; i < pts.length; i++) {
    const [[s0, w0], [s1, w1]] = [pts[i - 1], pts[i]];
    if (s <= s1) return Math.min(full, s1 - s0 < 1e-9 ? Math.max(w0, w1) : w0 + ((w1 - w0) * (s - s0)) / (s1 - s0));
  }
  return full;
}

// ---------------------------------------------------------------------------
// Laying bodies on a track as a chain
// ---------------------------------------------------------------------------

export interface Pt {
  x: number;
  z: number;
}
/** A track: the point at distance u along it. */
export type Track = (u: number) => Pt;

/** A body for chain: its length, and its pivots' distances ahead of and behind its centre. */
export interface ChainBody {
  len: number;
  pf: number;
  pb: number;
}
/** Between a body and the next behind it: their bodies' gap as built, and whether they share a bogie (one pivot). */
export interface ChainJoint {
  gap: number;
  shared: boolean;
}
/** Each body's pivots' distances along the track: ahead (uf) and behind (ub). */
export interface Laid {
  uf: number;
  ub: number;
}

const near = 1e-9;
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.z - b.z);

/** The distance along the track d away from u0 in a straight line, onwards (dir +1) or back (−1). */
function chordFrom(track: Track, u0: number, d: number, dir: 1 | -1): number {
  if (d <= 0) return u0;
  const p0 = track(u0);
  let u = u0 + dir * d;
  // (the straight line grows almost as fast as the track: each step closes nearly all the gap left)
  for (let i = 0; i < 40; i++) {
    const e = d - dist(track(u), p0);
    if (Math.abs(e) < near) break;
    u += dir * e;
  }
  return u;
}

/** A laid body's axis (unit, forward) and its end centres. */
export function bodyEnds(track: Track, b: ChainBody, at: Laid) {
  const [f, r] = [track(at.uf), track(at.ub)];
  const L = dist(f, r) || 1;
  const [dx, dz] = [(f.x - r.x) / L, (f.z - r.z) / L];
  const over = (a: Pt, s: number) => ({ x: a.x + dx * s, z: a.z + dz * s });
  return { dx, dz, front: over(f, b.len / 2 - b.pf), rear: over(r, -(b.len / 2 - b.pb)), centre: over(r, b.pb) };
}

/**
 * Bodies (front first) laid on a track as a chain of rigid bodies, from body k outwards, the point
 * x ahead of its centre at u: each body's two pivots on the track exactly their spacing apart in a
 * straight line, each joint's facing body ends (their centres, on the bodies' axes) as far apart,
 * along the joint, as built; at a bogie two bodies share, the same point. On a curve the track
 * between pivots is longer than the straight line, so the bodies take up more of it than on the
 * straight and the joints (angled, outside the curve) less.
 */
export function layChainOn(track: Track, bodies: ChainBody[], joints: ChainJoint[], anchor: { k: number; x: number; u: number }): Laid[] {
  const out: Laid[] = new Array(bodies.length);
  {
    // (its pivots spaced right, the anchor's place on it at u, shared out between them as on the straight)
    const a = bodies[anchor.k];
    const D = a.pf + a.pb;
    const t = D ? (a.pb + anchor.x) / D : 0.5;
    let arc = D;
    let ub = anchor.u - t * arc;
    let uf = chordFrom(track, ub, D, 1);
    for (let i = 0; i < 40 && Math.abs(uf - ub - arc) >= near; i++) {
      arc = uf - ub;
      ub = anchor.u - t * arc;
      uf = chordFrom(track, ub, D, 1);
    }
    out[anchor.k] = { uf, ub };
  }
  // Outwards from it, a body at a time: ahead (dir +1) and behind (−1)
  for (const dir of [1, -1] as const)
    for (let i = anchor.k; ; i -= dir) {
      const next = i - dir;
      if (next < 0 || next >= bodies.length) break;
      const [known, nb] = [bodies[i], bodies[next]];
      const k = out[i];
      const joint = joints[Math.min(i, next)];
      const D = nb.pf + nb.pb;
      const lay = (u: number): Laid => (dir > 0 ? { ub: u, uf: chordFrom(track, u, D, 1) } : { uf: u, ub: chordFrom(track, u, D, -1) });
      if (joint.shared) {
        out[next] = lay(dir > 0 ? k.uf : k.ub);
        continue;
      }
      // (the bodies' facing ends as far apart along the joint as built)
      const E = bodyEnds(track, known, k);
      const across = (u: number) => {
        const N = bodyEnds(track, nb, lay(u));
        const [mx, mz] = [E.dx + N.dx, E.dz + N.dz];
        const m = Math.hypot(mx, mz) || 1;
        const [r, f] = dir > 0 ? [N.rear, E.front] : [E.rear, N.front];
        return ((r.x - f.x) * mx + (r.z - f.z) * mz) / m;
      };
      // (from the pivots facing each other as far apart as built)
      const facing = dir > 0 ? known.len / 2 - known.pf + joint.gap + nb.len / 2 - nb.pb : known.len / 2 - known.pb + joint.gap + nb.len / 2 - nb.pf;
      let u = dir > 0 ? k.uf + facing : k.ub - facing;
      for (let j = 0; j < 40; j++) {
        const e = joint.gap - across(u);
        if (Math.abs(e) < near) break;
        u += dir * e;
      }
      out[next] = lay(u);
    }
  return out;
}

/** A circle of radius r (Infinity: straight) as a track, along x at u = 0, curving towards +z. */
export const circle = (r: number): Track => (r === Infinity ? (u) => ({ x: u, z: 0 }) : (u) => ({ x: r * Math.sin(u / r), z: r * (1 - Math.cos(u / r)) }));
/** Where along that circle a point is level with. */
export const alongCircle = (r: number, p: Pt) => (r === Infinity ? p.x : r * Math.atan2(p.x, r - p.z));

// ---------------------------------------------------------------------------
// A train's footprints as a chain
// ---------------------------------------------------------------------------

/** The joints between footprints (front first), from their bodies as built. */
export function footprintJoints(fs: Footprint[]): ChainJoint[] {
  return fs.slice(1).map((b, i) => {
    const a = fs[i];
    const facing = a.offset - a.back - (b.offset + b.front);
    return { gap: a.offset - a.len / 2 - (b.offset + b.len / 2), shared: Math.abs(facing) < 1e-6 };
  });
}
const chainBody = (f: Footprint): ChainBody => ({ len: f.len, pf: f.front, pb: f.back });

/** The footprints laid on a track with the train's middle at u: the body there (or nearest), the rest from it. */
export function layFootprints(track: Track, fs: Footprint[], u: number): Laid[] {
  const gapTo = (f: Footprint) => Math.max(0, Math.abs(f.offset) - f.len / 2);
  const k = fs.reduce((p, f, i) => (gapTo(f) < gapTo(fs[p]) ? i : p), 0);
  return layChainOn(track, fs.map(chainBody), footprintJoints(fs), { k, x: -fs[k].offset, u });
}

/** The train laid along a circle of radius r, its middle at 0: where along it each place on it (x ahead of footprint k's centre) is level with. */
export function alongLaid(fs: Footprint[], r: number): (k: number, x: number) => number {
  const track = circle(r);
  const laid = layFootprints(track, fs, 0);
  const ends = fs.map((f, k) => bodyEnds(track, chainBody(f), laid[k]));
  if (r === Infinity) return (k, x) => ends[k].centre.x + ends[k].dx * x;
  // (round the circle unwrapped, body by body from the front: a train longer than half the ring
  // goes on round, its far end's angle past ±180° and its length still growing)
  const angle = (p: Pt) => Math.atan2(p.x, r - p.z);
  const turn: number[] = [];
  for (const e of ends) {
    const a = angle(e.centre);
    const prev = turn.length ? turn[turn.length - 1] : a;
    turn.push(a + 2 * Math.PI * Math.round((prev - a) / (2 * Math.PI)));
  }
  return (k, x) => {
    const e = ends[k];
    const a = angle({ x: e.centre.x + e.dx * x, z: e.centre.z + e.dz * x });
    return r * (a + 2 * Math.PI * Math.round((turn[k] - a) / (2 * Math.PI)));
  };
}

/**
 * The train's length along a circle of radius r (Infinity: straight), from its front end's middle
 * to its rear's. (Not their corners: the train's own ends are square here, for clearance, where a
 * cab's nose narrows.)
 */
export function laidLength(fs: Footprint[], r: number): number {
  const along = alongLaid(fs, r);
  const last = fs.length - 1;
  return along(0, fs[0].len / 2) - along(last, -fs[last].len / 2);
}

// ---------------------------------------------------------------------------
// The tightest ring
// ---------------------------------------------------------------------------

/** Room kept between neighbouring bodies' facing ends on the inside of the tightest ring. */
const JOINT_CLEAR = 0.1;
/** No ring tighter than this, whatever the train. */
const LEAST_RING = 18.45;

/** How far an end's polygon (see endPolygon) runs back along the body's sides past its outline. */
const SIDE_RUN = 3;

/** A laid body's end in plan, in the world: its outline across, from one side's run back along it to the other's. */
function endPolygon(f: Footprint, e: ReturnType<typeof bodyEnds>, front: boolean): Pt[] {
  const o = front ? f.ends?.front : f.ends?.back;
  const w = f.width / 2;
  const pts: [number, number][] = (o?.length ? (o[0][1] > 0 ? [[Math.min(0, o[0][0]), 0], ...o] : o) : [[0, 0]]).filter(([, h]) => h < w) as [number, number][];
  const last = o?.length ? o[o.length - 1][0] : 0;
  // (s back from the end, h across: the corner where it reaches full width, then the side running back)
  const side: [number, number][] = [...pts, [Math.max(last, pts[pts.length - 1][0]), w], [Math.max(last, 0) + SIDE_RUN, w]];
  const half = [...side].reverse();
  const local: [number, number][] = [...half.map(([s, h]): [number, number] => [s, h]), ...side.slice(pts[0][1] === 0 ? 1 : 0).map(([s, h]): [number, number] => [s, -h])];
  const dir = front ? 1 : -1;
  return local.map(([s, h]) => {
    const x = dir * (f.len / 2 - s);
    return { x: e.centre.x + e.dx * x - e.dz * h, z: e.centre.z + e.dz * x + e.dx * h };
  });
}

/** The least distance between segments pq and rs (0 if they cross). */
function segDist(p: Pt, q: Pt, r: Pt, t: Pt): number {
  const cross = (a: Pt, b: Pt, c: Pt) => (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
  const [d1, d2, d3, d4] = [cross(r, t, p), cross(r, t, q), cross(p, q, r), cross(p, q, t)];
  if (d1 * d2 < 0 && d3 * d4 < 0) return 0;
  const toSeg = (a: Pt, b: Pt, c: Pt) => {
    const [vx, vz] = [c.x - b.x, c.z - b.z];
    const l2 = vx * vx + vz * vz || 1;
    const k = Math.max(0, Math.min(1, ((a.x - b.x) * vx + (a.z - b.z) * vz) / l2));
    return Math.hypot(a.x - (b.x + vx * k), a.z - (b.z + vz * k));
  };
  return Math.min(toSeg(p, r, t), toSeg(q, r, t), toSeg(r, p, q), toSeg(t, p, q));
}

/**
 * How close two bodies' facing ends come at their joint laid round a ring of radius r (a ahead of b,
 * as footprints): the least distance between their ends' outlines (and sides near them); none
 * (negative) where they overlap.
 */
function jointClearance(a: Footprint, b: Footprint, joint: ChainJoint, r: number): number {
  const track = circle(r);
  const [A, B] = [chainBody(a), chainBody(b)];
  const laid = layChainOn(track, [A, B], [joint], { k: 0, x: 0, u: 0 });
  const [pa, pb] = [endPolygon(a, bodyEnds(track, A, laid[0]), false), endPolygon(b, bodyEnds(track, B, laid[1]), true)];
  let least = Infinity;
  for (let i = 0; i + 1 < pa.length; i++)
    for (let j = 0; j + 1 < pb.length; j++) {
      const d = segDist(pa[i], pa[i + 1], pb[j], pb[j + 1]);
      if (d === 0) return -1;
      least = Math.min(least, d);
    }
  return least;
}

/**
 * The smallest ring the train can run round without neighbouring bodies' facing ends coming closer
 * than JOINT_CLEAR on the inside: each joint (alike ones once) laid round rings ever tighter.
 */
export function tightestRing(fs: Footprint[]): number {
  const joints = footprintJoints(fs);
  const seen = new Set<string>();
  let R = LEAST_RING;
  joints.forEach((j, i) => {
    const [a, b] = [fs[i], fs[i + 1]];
    const key = JSON.stringify([a.len, a.front, a.back, a.width, a.ends?.back, b.len, b.front, b.back, b.width, b.ends?.front, j]);
    if (seen.has(key)) return;
    seen.add(key);
    if (jointClearance(a, b, j, R) >= JOINT_CLEAR) return;
    // (clear on the straight, by halving down from there)
    let [lo, hi] = [R, 1e5];
    if (jointClearance(a, b, j, hi) < JOINT_CLEAR) return;
    for (let k = 0; k < 60; k++) {
      const mid = Math.sqrt(lo * hi);
      if (jointClearance(a, b, j, mid) >= JOINT_CLEAR) hi = mid;
      else lo = mid;
    }
    R = Math.max(R, hi);
  });
  return R;
}
