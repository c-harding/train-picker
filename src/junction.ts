import * as THREE from 'three';
import { Clipper64, ClipType, difference, FillRule, intersect, isPositive, type Path64, type Paths64, type PolyPath64, PolyTree64, trimCollinear, union as unite } from 'clipper2-ts';
import { FLANGEWAY, RAIL_H, RAIL_TOP, RAIL_W, RAIL_Y } from './railway';

/**
 * Where rails cross: every rail laid whole, then the wheels' flangeways cut out of them, guard
 * rails laid beside each break and opposite it, joined, cut back by the flangeways and the rails,
 * with steel plates under them. All in plan (x, z), as polygons, then given height.
 */

/** Guard rails (check and wing rails): half a rail's width, a flangeway from the rail they guard. */
export const GUARD_W = RAIL_W / 2;
export const GUARD_OFF = RAIL_W / 2 + FLANGEWAY + GUARD_W / 2;
/** Their tops 0.5 mm below the running rails', so where the two meet the rail's bright top shows. */
export const GUARD_H = RAIL_H - 0.0005;
/** How far along its rail a guard reaches past a break, and the gap below which two guards are one. */
const GUARD_REACH = 1;
/** How far in from a switch's toe a rail's flangeway starts, where the rail starts or ends lying on another. */
const TOE_TRIM = 0.15;
const GUARD_JOIN = 2;
/** Free guard ends flare away from their rail, to lead a flange in. */
const FLARE_LEN = 0.4;
const FLARE_ANGLE = (10 * Math.PI) / 180;
/** Steel plates under the guards: from the rails' foot up to 100 mm below their top (clear of the flanges, 30 mm deep). */
const BASE = RAIL_Y - RAIL_H / 2;
const PLATE_TOP = RAIL_TOP - 0.1;
/** How far a plate reaches under the rail beside it. */
const PLATE_TUCK = 0.005;
/** How far a guard set back for a swinging blade stands clear of it, open. */
const SWING_CLEAR = 0.005;
/** Polygon coordinates in tenths of a millimetre (the clipping works in integers). */
const SCALE = 10000;
/** Rails are sampled at multiples of this along x, so lines along the same rail share their points. */
const STEP = 0.1;

type V = [number, number];

/** A rail through the junction: its centre line z(x) from x0 to x1, including any stretch that's a switch blade. */
export interface JunctionRail {
  z: (x: number) => number;
  x0: number;
  x1: number;
  /** The side (±z) its wheels' flanges run on: towards the other rail of its track, `partner`. */
  flange: 1 | -1;
  partner: JunctionRail | null;
  /** Stretches (x) taken by switch blades: not laid as fixed rail, but the flanges still run along them. */
  blades: [number, number][];
  /** The rail it runs on onto at x0 and at x1, if any: its end there cut square to that rail, so the two meet without a notch. */
  joins?: [JunctionRail | null, JunctionRail | null];
  /** How far a switch blade along it at x swings open, onto its flange side (none: 0). */
  swing?: (x: number) => number;
}

/** The junction's solids, in plan: the cut running rails, the guard rails, and the plates under them. */
export interface Junction {
  rails: THREE.BufferGeometry;
  guards: THREE.BufferGeometry;
  plates: THREE.BufferGeometry;
  /** (grass track) The flangeways' and the blades' room as dark grooves, over the grass, in plan. */
  grooves: THREE.BufferGeometry | null;
}
/** (grass track) The grooves' opening, just over the grass (see setTrack), and their floor: as deep as the guard rails reach. */
export const GROOVE_Y = RAIL_TOP - 0.009;
export const GROOVE_FLOOR = RAIL_TOP - 0.045;

const slope = (r: JunctionRail, x: number) => (r.z(x + 1e-4) - r.z(x - 1e-4)) / 2e-4;
/** The unit normal to rail r at x, towards +z. */
const normal = (r: JunctionRail, x: number): V => {
  const k = slope(r, x);
  const l = Math.hypot(1, k);
  return [-k / l, 1 / l];
};
/** The point o off rail r's centre at x (along its normal, positive towards +z). */
const off = (r: JunctionRail, x: number, o: number): V => {
  const [nx, nz] = normal(r, x);
  return [x + nx * o, r.z(x) + nz * o];
};

const toPath = (poly: V[]): Path64 => {
  const p = poly.map(([x, z]) => ({ x: Math.round(x * SCALE), y: Math.round(z * SCALE) }));
  return isPositive(p) ? p : p.reverse(); // (all one way round, so overlapping ones add up)
};
/** (copies: the clipping hands back its inputs' own points, which later operations then move) */
const copy = (paths: Paths64): Paths64 => paths.map((p) => p.map(({ x, y }) => ({ x, y })));
const union = (...sets: Paths64[]): Paths64 => unite(copy(sets.flat()), FillRule.NonZero);
const minus = (a: Paths64, b: Paths64): Paths64 => difference(copy(a), copy(b), FillRule.NonZero);
const meet = (a: Paths64, b: Paths64): Paths64 => intersect(copy(a), copy(b), FillRule.NonZero);
const fromPath = (p: Path64): V[] => p.map(({ x, y }) => [x / SCALE, y / SCALE]);

/** The band along rail r from xa to xb between offsets o0 and o1 from its centre (each fixed, or by x), its ends square to the rail. */
function band(r: JunctionRail, xa: number, xb: number, o0: number | ((x: number) => number), o1: number | ((x: number) => number)): Path64 {
  const xs = [xa];
  // (none within a quarter step of either end: a sliver there shades as a seam across the rail)
  for (let x = (Math.floor(xa / STEP) + 1) * STEP; x < xb - STEP / 4; x += STEP) if (x > xa + STEP / 4) xs.push(x);
  xs.push(xb);
  // (at an end where it runs on onto another rail: across along that rail's normal, through the same point)
  const at = (x: number, by: number | ((x: number) => number)) => {
    const o = typeof by === 'number' ? by : by(x);
    const j = x === r.x0 ? r.joins?.[0] : x === r.x1 ? r.joins?.[1] : null;
    if (!j) return off(r, x, o);
    const [nx, nz] = normal(j, x);
    return [x + nx * o, r.z(x) + nz * o] as V;
  };
  return toPath([...xs.map((x) => at(x, o0)), ...xs.reverse().map((x) => at(x, o1))]);
}
/** Offsets from rail r's centre, from a to b on its flange side, in order. */
const flangeSide = (r: JunctionRail, a: number, b: number): [number, number] => (r.flange > 0 ? [a, b] : [-b, -a]);
/** Where rail r runs as fixed rail: x0..x1 less its blades. */
function fixedRuns(r: JunctionRail): [number, number][] {
  let runs: [number, number][] = [[r.x0, r.x1]];
  for (const [b0, b1] of r.blades) runs = runs.flatMap(([a, b]): [number, number][] => (b1 <= a || b0 >= b ? [[a, b]] : [[a, Math.min(b, b0)], [Math.max(a, b1), b]].filter(([u, v]) => v - u > 1e-3) as [number, number][]));
  return runs;
}
/** x along rail r a distance d along it from x (d may be negative). */
const along = (r: JunctionRail, x: number, d: number) => x + d / Math.hypot(1, slope(r, x));
/** Where the normal to rail r at x meets rail p: its x on p. */
function across(r: JunctionRail, p: JunctionRail, x: number): number {
  const [nx, nz] = normal(r, x);
  let t = p.z(x) - r.z(x);
  for (let i = 0; i < 4; i++) t = (p.z(x + nx * t) - r.z(x)) / nz;
  return x + nx * t;
}
/** Intervals merged where they overlap or come within `gap` of each other. */
function mergeIntervals(list: [number, number][], gap: number): [number, number][] {
  const out: [number, number][] = [];
  for (const [a, b] of [...list].sort((p, q) => p[0] - q[0])) {
    const last = out[out.length - 1];
    if (last && a - last[1] < gap) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}
const hull = (pts: V[]): Path64 => {
  const sorted = [...pts].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const cross = (o: V, a: V, b: V) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: V[]) => {
    const h: V[] = [];
    for (const p of list) {
      while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop();
      h.push(p);
    }
    h.pop();
    return h;
  };
  return toPath([...half(sorted), ...half([...sorted].reverse())]);
};

/**
 * A guard's flared end at xe on rail r (outward ±1 along x), as far as it goes before meeting
 * anything in `obstacles`: the flare, and the plate under it out from the rail; none if no room.
 */
function flare(r: JunctionRail, xe: number, outward: 1 | -1, obstacles: Paths64): { guard: Paths64; plate: Paths64 } | null {
  const k = slope(r, xe);
  const l = Math.hypot(1, k);
  const t: V = [(outward * 1) / l, (outward * k) / l];
  const n = normal(r, xe).map((c) => c * r.flange) as V; // (away from the rail, on its flange side)
  const dir: V = [t[0] * Math.cos(FLARE_ANGLE) + n[0] * Math.sin(FLARE_ANGLE), t[1] * Math.cos(FLARE_ANGLE) + n[1] * Math.sin(FLARE_ANGLE)];
  const side: V = [n[0] * Math.cos(FLARE_ANGLE) - t[0] * Math.sin(FLARE_ANGLE), n[1] * Math.cos(FLARE_ANGLE) - t[1] * Math.sin(FLARE_ANGLE)]; // (its outer side)
  const e = off(r, xe, r.flange * GUARD_OFF);
  const at = (s: number, w: number): V => [e[0] + dir[0] * s + side[0] * w, e[1] + dir[1] * s + side[1] * w];
  const quad = (len: number) => toPath([at(0, -GUARD_W / 2), at(len, -GUARD_W / 2), at(len, GUARD_W / 2), at(0, GUARD_W / 2)]);
  // (cut off where it first meets something)
  let len = FLARE_LEN;
  for (const p of meet([quad(FLARE_LEN)], obstacles)) {
    for (const v of fromPath(p)) len = Math.min(len, (v[0] - e[0]) * dir[0] + (v[1] - e[1]) * dir[1]);
  }
  if (len < 0.02) return null;
  const outer: V = [e[0] + n[0] * (GUARD_W / 2), e[1] + n[1] * (GUARD_W / 2)];
  const face = (x: number) => off(r, x, r.flange * (RAIL_W / 2 - PLATE_TUCK));
  return {
    guard: [quad(len), hull([e, outer, at(0, GUARD_W / 2)])], // (and the corner the bend opens on its outside)
    plate: [hull([face(xe), face(xe + (outward * len * Math.cos(FLARE_ANGLE)) / l), outer, at(len, GUARD_W / 2)])],
  };
}

/** Each rail's breaks: the stretches (x) where other tracks' flangeways cut it, and any cut thin enough to be a misplaced rail. */
function breaksOf(r: JunctionRail, fixed: Paths64, others: Paths64): { breaks: [number, number][]; grazes: V[] } {
  const breaks: [number, number][] = [];
  const grazes: V[] = [];
  for (const p of meet(fixed, others)) {
    const pts = fromPath(p);
    const xs = pts.map(([x]) => x);
    const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
    // How far across the rail it reaches, square to it (a crossing, at any angle, reaches right
    // across): under a millimetre they only touch, as a blade's flangeway runs along its stock
    // rail's edge from the toe; under 5 mm it only grazes
    const across = pts.map(([x, z]) => (z - r.z(x)) / Math.hypot(1, slope(r, x)));
    const reach = Math.max(...across) - Math.min(...across);
    if (reach < 0.001) continue;
    // (a crossing is always some way long, at least a flangeway's width: shorter is a rail end's
    // corner, cut square to its rail, poking past a toe)
    const along = (x1 - x0) * Math.hypot(1, slope(r, (x0 + x1) / 2));
    if (along < 0.002) continue;
    breaks.push([x0, x1]);
    if (reach < 0.005) grazes.push(pts[0]);
  }
  return { breaks: mergeIntervals(breaks, 0.01), grazes };
}

/**
 * How far rail r's guard stands set back at x, to clear the blades swinging open along it (see
 * JunctionRail.swing): by as much as they'd come within SWING_CLEAR of it, eased off either side at
 * FLARE_ANGLE (sampled along x, a half step apart, between which it's linear).
 */
function setBackOf(r: JunctionRail): (x: number) => number {
  if (!r.swing) return () => 0;
  const h = STEP / 2;
  const n = Math.max(1, Math.ceil((r.x1 - r.x0) / h));
  const xs = Array.from({ length: n + 1 }, (_, i) => r.x0 + ((r.x1 - r.x0) * i) / n);
  const s = xs.map((x) => Math.max(0, r.swing!(x) + SWING_CLEAR - FLANGEWAY));
  const ease = ((r.x1 - r.x0) / n) * Math.tan(FLARE_ANGLE);
  for (let i = 1; i <= n; i++) s[i] = Math.max(s[i], s[i - 1] - ease);
  for (let i = n - 1; i >= 0; i--) s[i] = Math.max(s[i], s[i + 1] - ease);
  return (x) => {
    const t = THREE.MathUtils.clamp(((x - r.x0) / (r.x1 - r.x0)) * n, 0, n);
    const i = Math.min(Math.floor(t), n - 1);
    return s[i] + (s[i + 1] - s[i]) * (t - i);
  };
}

/**
 * Lays a junction's rails (in world x, z), with `bladeAreas` the plan of everything the switch
 * blades sweep through (kept clear of guards and plates). Returns the geometry, standing on the
 * rails' base.
 */
export function layJunction(rails: JunctionRail[], bladeAreas: V[][], everywhere = false): Junction {
  // Where a rail starts or ends lying on another (at a switch's toe) its flangeway starts a little
  // in: the other's carries on there, on the same side, and a square end would nick the other rail
  const liesOn = (r: JunctionRail, x: number) => rails.some((o) => o !== r && x >= o.x0 && x <= o.x1 && Math.abs(o.z(x) - r.z(x)) < 1e-3);
  const flangeways = rails.map((r) => {
    const [a, b] = [liesOn(r, r.x0) ? r.x0 + TOE_TRIM : r.x0, liesOn(r, r.x1) ? r.x1 - TOE_TRIM : r.x1];
    return band(r, a, b, ...flangeSide(r, RAIL_W / 2, RAIL_W / 2 + FLANGEWAY));
  });
  const fixed = rails.map((r) => fixedRuns(r).map(([a, b]) => band(r, a, b, -RAIL_W / 2, RAIL_W / 2)));
  // Each rail less every other rail's flangeway (its own runs alongside, a flangeway from its partner's)
  const cut: Paths64[] = [];
  const guardRuns = new Map<JunctionRail, [number, number][]>(rails.map((r) => [r, []]));
  rails.forEach((r, i) => {
    const others = union(flangeways.filter((_, j) => j !== i));
    cut.push(minus(fixed[i], others));
    const { breaks, grazes } = breaksOf(r, fixed[i], others);
    if (import.meta.env.DEV) for (const [x, z] of grazes) console.warn(`A flangeway only grazes a rail at (${x.toFixed(2)}, ${z.toFixed(2)}): rails misplaced?`);
    // Guards beside the broken rail, and opposite it beside its partner, reaching past the break
    for (const [b0, b1] of breaks) {
      guardRuns.get(r)!.push([along(r, b0, -GUARD_REACH), along(r, b1, GUARD_REACH)]);
      const p = r.partner;
      if (p) {
        const [q0, q1] = [across(r, p, b0), across(r, p, b1)].sort((a, b) => a - b);
        guardRuns.get(p)!.push([along(p, q0, -GUARD_REACH), along(p, q1, GUARD_REACH)]);
      }
    }
  });
  // (grooved rail all over, grass track's: a guard all along every rail, cut where flanges or blades need the room)
  if (everywhere) for (const r of rails) guardRuns.get(r)!.push([r.x0, r.x1]);
  const allRails = union(...cut);
  const obstacles = union(flangeways, allRails, bladeAreas.map(toPath));
  const guards: Paths64[] = [];
  const plates: Paths64[] = [];
  const setBackGrooves: Path64[] = [];
  for (const [r, runs] of guardRuns) {
    const clamped = runs.map(([a, b]): [number, number] => [Math.max(a, r.x0), Math.min(b, r.x1)]).filter(([a, b]) => b > a);
    const reachX = GUARD_JOIN / Math.hypot(1, slope(r, (r.x0 + r.x1) / 2));
    // (set back from the rail where a blade along it swings open further than its flangeway, clear of it)
    // (eased back beyond a blade's toe at the flared ends' angle, rather than stepping)
    const back = setBackOf(r);
    /** Between a and b out on its flange side, a set back (or not) and b set back. */
    const setBack = (a: number, b: number, aToo: boolean): [(x: number) => number, (x: number) => number] => {
      const [ea, eb] = [(x: number) => r.flange * (a + (aToo ? back(x) : 0)), (x: number) => r.flange * (b + back(x))];
      return r.flange > 0 ? [ea, eb] : [eb, ea];
    };
    for (const [g0, g1] of mergeIntervals(clamped, reachX)) {
      guards.push([band(r, g0, g1, ...setBack(GUARD_OFF - GUARD_W / 2, GUARD_OFF + GUARD_W / 2, true))]);
      // (its groove out to the guard where that's set back, so no ground shows between them)
      if (r.swing) setBackGrooves.push(band(r, g0, g1, ...setBack(RAIL_W / 2, GUARD_OFF - GUARD_W / 2, false)));
      plates.push([band(r, g0, g1, ...setBack(RAIL_W / 2 - PLATE_TUCK, GUARD_OFF + GUARD_W / 2, false))]);
      for (const [xe, outward] of [[g0, -1], [g1, 1]] as const) {
        // (none where the guard carries on beyond the junction along the plain rail: see buildJunction)
        if (everywhere && (xe === r.x0 || xe === r.x1)) continue;
        const f = flare(r, xe, outward, obstacles);
        if (f) {
          guards.push(f.guard);
          plates.push(f.plate);
        }
      }
    }
  }
  const guardSets = guards.map((set) => minus(set, obstacles));
  // (the plates fill in up to the guards, not under them: else their faces coincide and flicker)
  const plateHoles = union(...guardSets, bladeAreas.map(toPath));
  return {
    rails: solid(cut, BASE, BASE + RAIL_H),
    guards: solid(guardSets, BASE, BASE + GUARD_H),
    plates: solid(plates.map((set) => minus(set, plateHoles)), BASE, PLATE_TOP),
    grooves: everywhere ? solid([minus(union(flangeways, setBackGrooves, bladeAreas.map(toPath)), allRails)], GROOVE_FLOOR, GROOVE_Y) : null,
  };
}

/**
 * Sets of polygons as upright solids from y0 to y1: each set (one rail's pieces, one guard) on
 * its own, as triangulating everything merged into one network goes wrong where many meet.
 */
function solid(sets: Paths64[], y0: number, y1: number): THREE.BufferGeometry {
  const shapes: THREE.Shape[] = [];
  const vec = (p: Path64) => fromPath(trimCollinear(p)).map(([x, z]) => new THREE.Vector2(x, z));
  /** Each outline under `node` as a shape with its holes, and any islands in those holes. */
  const visit = (node: PolyPath64) => {
    for (let i = 0; i < node.count; i++) {
      const outer = node.child(i);
      const shape = new THREE.Shape(vec(outer.polygon!));
      for (let j = 0; j < outer.count; j++) {
        shape.holes.push(new THREE.Path(vec(outer.child(j).polygon!)));
        visit(outer.child(j));
      }
      shapes.push(shape);
    }
  };
  for (const set of sets) {
    const tree = new PolyTree64();
    const c = new Clipper64();
    c.addSubject(copy(set));
    c.execute(ClipType.Union, FillRule.NonZero, tree);
    visit(tree);
  }
  // (a shape in x, y extruded along z; turned so its y runs along z and the extrusion upwards)
  return new THREE.ExtrudeGeometry(shapes, { depth: y1 - y0, bevelEnabled: false }).rotateX(Math.PI / 2).translate(0, y1, 0);
}
