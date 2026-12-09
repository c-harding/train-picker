import * as THREE from 'three';
import { REVERSED } from './scene';
import { bisect, mod, TAU } from './util';
import { consist } from './trains/consist';
import { CARRIAGE_GAP, TRAIN_WIDTH } from './trains/kit/parts';
import { carriageAxles } from './trains/kit/carriage';
import { bogieInset, UNIT_GAP } from './trains/kit/units';
import { FLANGEWAY, RAIL_TOP, RAIL_W, STANDARD_GAUGE, TUNNEL_BEND, WALL_DEPTH } from './railway';
import { state, type Station, type TrainPos } from './state';
import { apothem, loopLength, loopParts, loopPoint, loopShape, setLoop, STRAIGHT_STATIONS } from './loop';

/**
 * How far the gravel bed reaches from the track's centre line (the platform edges stand at
 * its edge, and the tunnel bore is as wide): half the widest vehicle plus a margin on straight
 * track; on a curve, plus how far a vehicle's middle sags inside the curve (inner) or its ends
 * swing outside it (outer). Set by setTrackClearance for the active ring.
 */
export const CLEARANCE = { inner: 1.743, outer: 1.743, straight: 1.743 };
/** Number of tracks (?tracks=2): a second track runs outside the train's, all the way round and into the tunnel. */
export const TRACKS = new URLSearchParams(location.search).get('tracks') === '2' ? 2 : 1;
/**
 * Free space left between the bodies of two trains passing on neighbouring tracks, as track
 * centres on straight track leave it: on standard gauge as on German main lines (4.0 m for 3 m
 * wide trains); on narrower gauges as Swiss metre gauge has it (3.20 m, for stock 2.65 m wide); or
 * the train type's own (see UnitType.bodyGap).
 */
const bodyGap = () => consist.unit?.bodyGap ?? (consist.gauge < STANDARD_GAUGE ? 3.2 - 2.65 : 4.0 - 3.0);
/**
 * Distance between the two tracks' centre lines (0 with one track): room for a train on the
 * inner track swinging out and one on the outer track sagging in, with bodyGap between them.
 * Set by setTrackClearance.
 */
export let TRACK_SPACING = 0;

/** Set by buildWorld: the train's resting spot at the home station, and the tunnel mouth. */
export let homeStartS = 0;
export function setHomeStartS(v: typeof homeStartS): void {
  homeStartS = v;
}
/** The hill, portal and bore (set by buildWorld): what hides a train inside the tunnel. */
export let tunnelOccluder: THREE.Object3D | null = null;
export function setTunnelOccluder(v: typeof tunnelOccluder): void {
  tunnelOccluder = v;
}
export let tunnelMouthX = -Infinity;
export function setTunnelMouthX(v: typeof tunnelMouthX): void {
  tunnelMouthX = v;
}
export { TUNNEL_BEND } from './railway';
/** The tunnel bore's inner and outer walls' radii round its bend: the bed's reach beyond the tracks either side of the train's ring. */
export function boreRadii(): { inner: number; outer: number } {
  const [r, r2] = [state.radius, state.radius + (TRACKS === 2 ? TRACK_SPACING : 0)];
  const c = Math.max(runOffReach(r)(-Infinity).inner, runOffReach(r2)(-Infinity).outer);
  return { inner: r - c, outer: r2 + c };
}
/**
 * How far round the tunnel's bend (an angle) a sight line from outside can reach, looking
 * diagonally in through the mouth (the wall's depth out along the straight): the furthest grazes
 * the inner wall as far round as still lets it through the mouth, acos(inner / outer), and goes on
 * as far again to the outer wall. Anything further round is out of sight, whichever track it's on
 * (and sight lines go both ways: from there the mouth is out of sight).
 */
export function tunnelHiddenAngle(): number {
  const { inner, outer } = boreRadii();
  return 2 * Math.acos(inner / outer) + WALL_DEPTH / inner;
}/** x where the lead-in leaves the straight and curves (TUNNEL_BEND, radius R) inside the tunnel. */
export let tunnelCurveX = -Infinity;
export function setTunnelCurveX(v: typeof tunnelCurveX): void {
  tunnelCurveX = v;
}

/**
 * The track the train runs round the loop on: its own (1), or with two tracks the outer one (2)
 * for stock that keeps left (going round, the outer track is on the left). Seen mirrored (?reverse),
 * it goes round the other way, so the other way round: the outer for stock that keeps right. The
 * usual path is on it.
 */
export const runTrack = (): 1 | 2 => (TRACKS === 2 && !!consist.type.keepLeft !== REVERSED ? 2 : 1);
/** The run track's radius round a circle (and round its tunnel's bend). */
const runRadius = () => state.radius + (runTrack() === 2 ? TRACK_SPACING : 0);
/** How much longer than the train's own track the run track is along a stretch of the loop: by the ratio of the radii round corners. */
const runStretch = (r: number) => (r && runTrack() === 2 ? (r + TRACK_SPACING) / r : 1);
/** Distance along the run track from the points to level with d round the loop (d ≥ 0). */
export function alongRun(d: number): number {
  return loopParts(0, d).reduce((s, g) => s + runStretch(g.r) * (g.d1 - g.d0), 0);
}
/** Where round the loop (d) the run track is s along from the points: alongRun's inverse. */
function levelWithRun(s: number): number {
  const C = circumference();
  const laps = Math.floor(s / C);
  let left = s - laps * C;
  for (const g of loopParts(0, loopLength())) {
    const len = runStretch(g.r) * (g.d1 - g.d0);
    if (left <= len) return laps * loopLength() + g.d0 + left / runStretch(g.r);
    left -= len;
  }
  return (laps + 1) * loopLength();
}
/** The run track's length round the loop. */
export const circumference = () => alongRun(loopLength());
/** Branch landmarks as track distances of the train's midpoint, for b = −2, −1, 0, 1 (set by buildWorld). */
let branchMarks = [-60, -40, -20, 0];
export function setBranchMarks(v: typeof branchMarks): void {
  branchMarks = v;
}

/** Lead-in landmarks (b = −2, −1, 0, 1) as distances from the points along a track of radius r (its tunnel's bend is r round). */
export const leadMarks = (r = state.radius) => [tunnelCurveX - TUNNEL_BEND * r, ...branchMarks.slice(1)];
/** Distance from the points along a lead-in for landmark position b (extrapolating past the ends). */
export function leadDist(b: number, m = leadMarks()): number {
  const k = THREE.MathUtils.clamp(Math.floor(b) + 2, 0, 2);
  return m[k] + (m[k + 1] - m[k]) * (b - (k - 2));
}
/** Landmark position b for a distance from the points along a lead-in. */
export function leadAt(d: number, m = leadMarks()): number {
  let k = 0;
  while (k < 2 && d > m[k + 1]) k++;
  return k - 2 + (d - m[k]) / (m[k + 1] - m[k]);
}
/** Ring positions' marks as distances round the loop: the points, each station, and the points again (set by ringLayout). */
let ringMarks = [0, 1];
/** Ring position (see TrainPos) of a distance round the loop: k at the k-th mark, in proportion between. */
export function ringAt(d: number): number {
  const m = ringMarks;
  const w = mod(d, m.at(-1)!);
  let k = 0;
  while (k < m.length - 2 && w >= m[k + 1]) k++;
  return k + (w - m[k]) / (m[k + 1] - m[k]);
}
/**
 * Distance round the loop of a ring position recorded with n stations, for the stations there are
 * now: up to the last station both have, the same; past it, on to the points, stretched or squeezed
 * to fit (never past the points).
 */
export function ringDist(at: number, n: number): number {
  const now = ringMarks.length - 2;
  const m = Math.min(n, now);
  const a = at <= m ? at : m + ((at - m) * (now + 1 - m)) / (n + 1 - m);
  const k = THREE.MathUtils.clamp(Math.floor(a), 0, now);
  return ringMarks[k] + (ringMarks[k + 1] - ringMarks[k]) * (a - k);
}
/** A station's ring position: k, the k-th. */
export const stationAt = (st: Station) => Math.round(ringAt(st.d));

/** On the usual path (the run track's lead-in, then round the loop): the track distance of the lead vehicle's centre for a position there. */
export function posToS(p: TrainPos): number {
  const mid = p.on === 'ring' ? alongRun(ringDist(p.at, p.n)) : p.on === 'lead' ? leadDist(p.b, leadMarks(runRadius())) : 0;
  return mid + consist.leadAhead;
}
/** On the usual path: the position for a track distance of the lead vehicle's centre. */
export function sToPos(s: number): TrainPos {
  const mid = s - consist.leadAhead;
  if (mid >= 0) return { on: 'ring', track: runTrack(), at: ringAt(levelWithRun(mid)), n: state.names.length, rev: false };
  return { on: 'lead', track: runTrack(), b: leadAt(mid, leadMarks(runRadius())), rev: false };
}
/**
 * Where the train waits before its first run: alongside the home station, which sits a
 * train length back from the junction and clear, from the camera, of the ring stations behind.
 */
export function startS(stationS: number[]): number {
  // (two tracks: clear of the crossover, which is longer than that gap, or of the slip, which starts
  // further back; the junction's curve behind the points is the loop's corner)
  const r = loopShape().corner;
  const crossover = crossoverAt(r);
  let rightFoot = crossover ? crossover.from - SLEEPER_PITCH - JUNCTION_MARGIN : Math.min(junctionZoneStart(r), slipAt(r)?.from ?? 0) - SLEEPER_PITCH - consist.length;
  for (const sc of stationS) {
    if (Math.cos(loopPoint(sc).psi) < 0.7) continue; // only stations on the back of the loop
    const minX = Math.min(loopPoint(sc - STATION_HALF()).x, loopPoint(sc + STATION_HALF()).x);
    rightFoot = Math.min(rightFoot, minX - 3.075);
  }
  return rightFoot - STATION_HALF() + consist.leadAhead;
}
/** Ring angle of the junction with the lead-in (the point furthest from the camera). */
export const JOIN_ANGLE = -Math.PI / 2;

/** Replaces the layout's track (the fleet page lays its trains on a straight line). */
let trackOverride: ((s: number) => { x: number; z: number; yaw: number }) | null = null;
export function setTrackOverride(v: typeof trackOverride): void {
  trackOverride = v;
}

/** The train's route through the track network, once laid (see network.ts). */
let trackPath: ((s: number) => { x: number; z: number; yaw: number }) | null = null;
export function setTrackPath(v: typeof trackPath): void {
  trackPath = v;
}

/** Position and heading of a point at distance s along the track. */
export function trackPose(s: number): { x: number; z: number; yaw: number } {
  if (trackOverride) return trackOverride(s);
  if (trackPath) return trackPath(s);
  const R = state.radius;
  if (s < tunnelCurveX) {
    // Curve inside the tunnel, centred on (tunnelCurveX, 0): bends round to the
    // +z side going in, so coming out the train swings round onto the straight.
    const phi = -Math.PI / 2 + (s - tunnelCurveX) / R;
    return { x: tunnelCurveX + R * Math.cos(phi), z: R * Math.sin(phi), yaw: tangentYaw(phi) };
  }
  if (s < 0) return { x: s, z: -R, yaw: 0 }; // straight, heading +X
  const q = loopPoint(s);
  return { x: q.x, z: q.z, yaw: -q.psi };
}

/** Rotation that points an object's local +X along the track tangent at angle a. */
export const tangentYaw = (a: number) => -a - Math.PI / 2;
/** Platform walkway depth. */
const PLATFORM_DEPTH = 2.87;
/** A ring station's platform runs from its back edge (where the building stands), this far inside the track... */
export let PLATFORM_INNER = CLEARANCE.inner + PLATFORM_DEPTH;
/** ...out to the edge of the ballast: no gap between bed and platform. */
export let PLATFORM_OUTER = CLEARANCE.inner;
/** The home station's platform, beside the straight lead-in (outside it, beyond any second track): its back edge and front edge from the train's track. */
export let HOME_PLATFORM_INNER = CLEARANCE.straight + PLATFORM_DEPTH;
export let HOME_PLATFORM_OUTER = CLEARANCE.straight;
/** Places the home platform's front edge `out` from the train's track. */
export function setHomePlatformEdge(out: number): void {
  HOME_PLATFORM_OUTER = out;
  HOME_PLATFORM_INNER = out + PLATFORM_DEPTH;
}

/**
 * Ring layout. A station's footprint along the track is its platform (one train
 * long) plus a ramp at each end; between neighbouring footprints there is the
 * length of the lead vehicle and one carriage. No station may sit on the points,
 * so the junction gets a gap of its own, and the stations are spread evenly
 * round the rest of the ring.
 */
export const STATION_HALF = () => consist.length / 2 + RAMP_LEN;
/** Spare room between neighbouring stations' footprints, over the lead vehicle and carriage. */
const STATION_SPARE = 0.615;
const STATION_PITCH = () => 2 * STATION_HALF() + consist.leadAndCarriage + STATION_SPARE;
/** Clear ground between a ramp foot and the first/last sleeper of the junction. */
const JUNCTION_MARGIN = 1.64;

/** Track length (ring distance from the toe at s = 0, backwards) taken up by the junction. */
const junctionBack = (R: number) => R * Math.asin(-junctionZoneStart(R) / R) + SLEEPER_PITCH;

/**
 * Smallest ring the train can run round without neighbouring vehicles' inside
 * corners meeting: their swing (half-width × centre distance / radius) must stay
 * 0.1 m short of the gap between them. Ends set back towards their corners (a unit's
 * endPlan) have that much more room there, both ends facing each other alike.
 */
const MIN_RING_RADIUS = () => {
  const swingRadius = (halfW: number, centreDist: number, gap: number) => (halfW * centreDist) / (gap - 0.1);
  // (a unit's bodies as far apart at the joints as its type has them: within a unit, and between units)
  if (consist.unit) {
    const len = Math.max(...[...consist.unitCars, ...consist.coaches].map((c) => c.len));
    const ends = consist.unit.endPlan?.() ?? [[0, consist.leadWidth / 2]];
    const coupled = consist.unit.coupledPlan?.() ?? ends;
    const unitGap = consist.unit.unitGap ?? UNIT_GAP;
    return Math.max(18.45, ...ends.map(([back, halfW]) => swingRadius(halfW, len, consist.dim.jointGap + 2 * back)), ...coupled.map(([back, halfW]) => swingRadius(halfW, len, unitGap + 2 * back)));
  }
  let r = Math.max(18.45, swingRadius(Math.max(consist.leadWidth, TRAIN_WIDTH) / 2, consist.leadLength / 2 + consist.leadGap + consist.carriageLen / 2, consist.leadGap));
  if (consist.carriageCount > 1) r = Math.max(r, swingRadius(TRAIN_WIDTH / 2, consist.carriageLen + CARRIAGE_GAP, CARRIAGE_GAP));
  return r;
};

/** (two tracks) How many metres more ring radius are worth one metre less between the tracks. */
const SPACING_WORTH = 5;
/**
 * (two tracks, slips as the link) The ring for one that would otherwise be R: grown as far as it
 * takes to fit both slips (without the inner one a train on the outer ring couldn't get back onto
 * the train's track), with the tracks widened for them where that's cheaper (see slipSpacing):
 * whichever costs least, each metre of spacing counting as SPACING_WORTH of radius. (The inner slip
 * must be tighter than halfway between the rings, yet no tighter than the train can run, and join
 * the lead-in clear of the train's points: on a tight ring there's no room.)
 */
function slipsRing(R: number): number {
  if (TRACKS !== 2 || JUNCTION_LINK !== 'slip') return R;
  return remember(`slips ring ${R}`, () => {
    let best = { cost: Infinity, R };
    // (once both fit, a ring bigger than that by more than the widest spacing's cost can't be cheaper)
    for (let r = R, until = 4 * R; r <= until; r += 0.5) {
      const { least, spacing } = clearanceFor(r);
      const cost = r - R + SPACING_WORTH * (spacing - least);
      if (slipsRank(slipsFor(r, spacing)) !== 3) continue;
      if (cost < best.cost) best = { cost, R: r };
      until = Math.min(until, r + SPACING_WORTH * SPACING_SPARE);
    }
    return best.R;
  });
}

/** Room left between a vehicle's body and the edge of the bed. */
export const CLEARANCE_MARGIN = 0.15;
/** Room left between a tram's body (its doors' steps) and a platform's edge: a tram stop's platforms come close. */
const TRAM_PLATFORM_GAP = 0.05;
/** A platform's front edge, for the bed's reach there (with its margin): as far out, or at a tram stop closer in. */
export const platformEdge = (reach: number) => reach - CLEARANCE_MARGIN + (consist.unit?.tramStops ? TRAM_PLATFORM_GAP : CLEARANCE_MARGIN);

/** A vehicle seen from above: body length, its pivots' distances ahead of and behind its centre, and body width. */
interface Footprint {
  len: number;
  front: number;
  back: number;
  width: number;
  /**
   * (a body narrowing towards its ends) How much narrower each side is s back from an end (front
   * or back) than width/2; s may be negative beyond it, as far as `beyond` reaches (a bumper).
   */
  narrower?: (front: boolean, s: number) => number;
  beyond?: [number, number];
}
/** The train's vehicles from above, from the consist (the world is built before the train). */
export function footprints(): Footprint[] {
  const coachType = consist.type.coaches;
  const coach = (len: number): Footprint => {
    const axles = carriageAxles(len).xs;
    const pivot = coachType?.pivot?.(len) ?? (axles.length === 4 ? (axles[0] + axles[1]) / 2 : axles[0]);
    return { len, front: pivot, back: pivot, width: coachType?.width ?? TRAIN_WIDTH };
  };
  const coaches = consist.coaches.map((c) => coach(c.len));
  const u = consist.unit;
  if (!u) return [{ len: consist.leadLength, front: consist.leadBogieSpacing / 2, back: consist.leadBogieSpacing / 2, width: consist.leadWidth }, ...coaches];
  // (a multiple unit's car without bogies of its own at an end rests on the bogie it shares at the joint)
  const pivot = (c: (typeof consist.unitCars)[number], front: boolean) =>
    c.len / 2 - ((front ? c.cabFront : c.cabRear) || u.ownBogies ? bogieInset(c, front) : 0);
  return [
    ...consist.unitCars.map((c): Footprint => {
      const plan = u.plan?.(c);
      // (a type placing its own bogies: on the pivots it gives, as the train is placed on them)
      const gear = u.bogies?.(c, () => {});
      const [front, back] = gear ? [gear.front, gear.back] : [pivot(c, true), pivot(c, false)];
      return { len: c.len, front, back, width: consist.dim.width, ...(plan ? { narrower: plan.narrower, beyond: plan.beyond } : {}) };
    }),
    ...coaches,
  ];
}

/**
 * The train's bodies in pieces, as far as they can stand out: each body's middle, between its
 * pivots (it sags inside a curve: set by the pivots' spacing and the width), and its ends beyond
 * them (they swing outside: set by the spacing, how far the end reaches past its pivot, and the
 * width); a body is the sum of its pieces, so reaches as far as the furthest of them. A piece is
 * left out where another always covers it: a middle by a wider one between pivots as far apart, an
 * end by one at least as long and as wide off pivots as far apart. (Every body runs both ways, so
 * front and back ends are alike. Pivots spaced differently don't cover each other: further apart
 * sag further, nearer leave longer ends to swing.)
 */
interface OutlinePiece {
  /** The pivots' spacing. */
  spacing: number;
  /** 0: the middle, between them; else an end, reaching this far past the pivot ahead. */
  end: number;
  width: number;
  /** (an end narrowing) How much narrower each side is s back from the end's tip (see Footprint.narrower). */
  narrower?: (s: number) => number;
}
export function outlinePieces(): OutlinePiece[] {
  const middles = new Map<string, OutlinePiece>();
  const ends: OutlinePiece[] = [];
  for (const { len, front, back, width, narrower, beyond } of footprints()) {
    const spacing = front + back;
    const key = spacing.toFixed(6);
    if ((middles.get(key)?.width ?? -1) < width) middles.set(key, { spacing, end: 0, width });
    for (const [isFront, end] of [[true, len / 2 - front + (beyond?.[0] ?? 0)], [false, len / 2 - back + (beyond?.[1] ?? 0)]] as const) {
      if (end <= 1e-6) continue;
      const over = isFront ? (beyond?.[0] ?? 0) : (beyond?.[1] ?? 0);
      ends.push({ spacing, end, width, ...(narrower ? { narrower: (s: number) => narrower(isFront, s - over) } : {}) });
    }
  }
  // (a narrowing end covers nothing, nor is covered: their outlines differ)
  const covers = (b: OutlinePiece, a: OutlinePiece) => !a.narrower && !b.narrower && Math.abs(a.spacing - b.spacing) < 1e-6 && b.end >= a.end && b.width >= a.width;
  // (of ends covering each other both ways, identical, the first stays)
  return [...middles.values(), ...ends.filter((a, i) => !ends.some((b, j) => j !== i && covers(b, a) && (!covers(a, b) || j < i)))];
}
/**
 * A piece's side (+1: to the left going ahead, −1: right), at most `step` apart along it, for its
 * pivots at a (behind) and b (ahead): visit(x, z) at each point, in order along it.
 */
export function pieceSide(piece: OutlinePiece, a: [number, number], b: [number, number], side: 1 | -1, step: number, visit: (x: number, z: number) => void): void {
  const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (chord < 1e-9) return;
  const [ux, uz] = [(b[0] - a[0]) / chord, (b[1] - a[1]) / chord];
  const [t0, t1] = piece.end ? [chord, chord + piece.end] : [0, chord];
  const n = Math.max(1, Math.ceil((t1 - t0) / step));
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n;
    const w = side * (piece.width / 2 - (piece.end && piece.narrower ? piece.narrower(t1 - t) : 0));
    visit(a[0] + ux * t - uz * w, a[1] + uz * t + ux * w);
  }
}

/**
 * The bed's reach (CLEARANCE) for a ring of radius R. A vehicle's body is a chord between its
 * pivots on the curve, so a point x along it (pivots at +front and −back) lies
 * (front − x)(x + back) / 2R inside the track: most at the middle between the pivots, and
 * negative (outside) beyond them, most at the ends.
 */
function clearanceFor(R: number) {
  let inner = 0;
  let outer = 0;
  let straight = 0;
  for (const { len, front, back, width, narrower, beyond } of footprints()) {
    const end = len / 2;
    straight = Math.max(straight, width / 2);
    inner = Math.max(inner, width / 2 + ((front + back) / 2) ** 2 / (2 * R));
    if (!narrower) {
      outer = Math.max(outer, width / 2 + Math.max(0, (end - front) * (end + back), (end - back) * (end + front)) / (2 * R));
      continue;
    }
    // (narrowing ends: each point beyond its pivot, as far out as it swings less as much narrower)
    for (const [isFront, p, q, over] of [[true, front, back, beyond?.[0] ?? 0], [false, back, front, beyond?.[1] ?? 0]] as const) {
      const n = 60;
      for (let i = 0; i <= n; i++) {
        const x = p + ((end + over - p) * i) / n;
        outer = Math.max(outer, width / 2 - narrower(isFront, end - x) + ((x - p) * (x + q)) / (2 * R));
      }
    }
  }
  const reach = { inner: inner + CLEARANCE_MARGIN, outer: outer + CLEARANCE_MARGIN, straight: straight + CLEARANCE_MARGIN };
  const least = outer + inner + bodyGap();
  return { reach, least, spacing: TRACKS === 2 ? slipSpacing(R, least) : 0 };
}
/**
 * The bed's reach either side of a track (inner: towards the curve's centre, both with the margin)
 * where it runs off a curve of radius r onto a straight, at u along the track from the curve's end
 * (negative: still on the curve, |u| short of its end; −Infinity: deep in it): as far as any
 * vehicle's body reaches there, running through either way, each a chord between its pivots. Off
 * the curve a body still angled from it sags inwards between its pivots and swings out beyond
 * them, less and less the further it is along the straight: a longest vehicle on, the straight's.
 */
export function runOffReach(r: number): (u: number) => { inner: number; outer: number } {
  const table = remember(`run off ${r}`, () => {
    const STEP = 0.25;
    const pieces = outlinePieces();
    const longest = Math.max(...pieces.map((q) => q.spacing + q.end));
    const n = Math.ceil(longest / STEP);
    const inner = new Array<number>(2 * n + 1).fill(0);
    const outer = new Array<number>(2 * n + 1).fill(0);
    // (the track: the curve, its centre at (0, r), up to its end at the origin, then the straight along x)
    const at = (s: number): [number, number] => (s >= 0 ? [s, 0] : [r * Math.sin(s / r), r * (1 - Math.cos(s / r))]);
    /** A point of a body: where along the track it's level with, and how far in from it. */
    const visit = (x: number, z: number) => {
      const [along, inward] = x >= 0 ? [x, z] : [r * Math.atan2(x, r - z), r - Math.hypot(x, z - r)];
      const k = THREE.MathUtils.clamp(Math.round(along / STEP), -n, n) + n;
      inner[k] = Math.max(inner[k], inward);
      outer[k] = Math.max(outer[k], -inward);
    };
    for (const piece of pieces)
      // (a middle is the same either way; an end, ahead going either way)
      for (const dir of piece.end ? [1, -1] : [1])
        for (let mid = -2 * longest; mid <= 2 * longest; mid += STEP / 2) {
          const [a, b] = [at(mid - (dir * piece.spacing) / 2), at(mid + (dir * piece.spacing) / 2)];
          for (const side of [1, -1] as const) pieceSide(piece, a, b, side, STEP / 2, visit);
        }
    const straight = Math.max(...pieces.map((q) => q.width / 2));
    return { STEP, n, inner: inner.map((v) => Math.max(v, straight) + CLEARANCE_MARGIN), outer: outer.map((v) => Math.max(v, straight) + CLEARANCE_MARGIN) };
  });
  return (u) => {
    const { STEP, n, inner, outer } = table;
    const f = THREE.MathUtils.clamp(u / STEP, -n, n) + n;
    const [k, w] = [Math.min(Math.floor(f), 2 * n - 1), f - Math.min(Math.floor(f), 2 * n - 1)];
    return { inner: inner[k] + (inner[k + 1] - inner[k]) * w, outer: outer[k] + (outer[k + 1] - outer[k]) * w };
  };
}

/**
 * The bed's reach round the loop level with d: inside the train's track, and outside the outer one
 * (the train's, with one track): as far as runOffReach has it for the corners either side.
 */
export function loopReach(d: number): { inner: number; outer: number } {
  const L = loopLength();
  let [inner, outer] = [0, 0];
  for (const c of loopParts(0, L).filter((p) => p.r)) {
    // (how far outside this corner: negative inside it, as far as its nearer end; a whole circle has none)
    const [w, len] = [mod(d - c.d0, L), c.d1 - c.d0];
    const u = len >= L - 1e-9 ? -Infinity : w <= len ? -Math.min(w, len - w) : Math.min(w - len, L - w);
    inner = Math.max(inner, runOffReach(c.r)(u).inner);
    outer = Math.max(outer, runOffReach(c.r + TRACK_SPACING)(u).outer);
  }
  return { inner, outer };
}
/** Each side's reach (without the margin) of the track o out from the train's, level with d: as loopReach, but for that track alone (for a tram stop's barrier between the tracks, and ?debug=reach). */
export function trackReach(d: number, o: number): { inner: number; outer: number } {
  const L = loopLength();
  let [inner, outer] = [0, 0];
  for (const c of loopParts(0, L).filter((p) => p.r)) {
    const [w, len] = [mod(d - c.d0, L), c.d1 - c.d0];
    const u = len >= L - 1e-9 ? -Infinity : w <= len ? -Math.min(w, len - w) : Math.min(w - len, L - w);
    const r = runOffReach(c.r + o)(u);
    [inner, outer] = [Math.max(inner, r.inner - CLEARANCE_MARGIN), Math.max(outer, r.outer - CLEARANCE_MARGIN)];
  }
  return { inner, outer };
}
/** (two tracks) A loop station's platform outside the outer track: its front edge from that track. */
export let OUTER_PLATFORM_EDGE = CLEARANCE.outer;
/**
 * The loop stations' platforms where the bed is widest level with any station's middle: their
 * front edges there, inside the train's track and outside the outer one, and their back edges a
 * platform's depth further (each front edge follows the bed's, set back where it widens near a curve).
 */
export function setPlatformEdges(stationS: number[]): void {
  const reach = stationS.map(loopReach);
  PLATFORM_OUTER = platformEdge(Math.max(...reach.map((c) => c.inner)));
  PLATFORM_INNER = PLATFORM_OUTER + PLATFORM_DEPTH;
  OUTER_PLATFORM_EDGE = platformEdge(Math.max(...reach.map((c) => c.outer)));
}

export function setTrackClearance(R: number): void {
  const c = clearanceFor(R);
  Object.assign(CLEARANCE, c.reach);
  TRACK_SPACING = c.spacing;
  PLATFORM_OUTER = platformEdge(CLEARANCE.inner);
  PLATFORM_INNER = PLATFORM_OUTER + PLATFORM_DEPTH;
  setHomePlatformEdge(TRACK_SPACING + platformEdge(CLEARANCE.straight));
}

interface RingLayout {
  R: number;
  /** Ring distance (s) of each station's centre. */
  stationS: number[];
}

/**
 * Stations sit at fixed angles: n stations and the points share the ring evenly, the
 * points taking one slot, so station i is at (i + 1) / (n + 1) × 360° from the points
 * whatever the train or the ring's size. The ring is then made just big enough that
 * neighbouring stations keep their spacing and the stations either side of the
 * points stay clear of the junction.
 */
export function ringLayout(n: number): RingLayout {
  const layout = STRAIGHT_STATIONS ? polygonLayout(n) : circleLayout(n);
  ringMarks = [0, ...layout.stationS, loopLength()];
  return layout;
}
function circleLayout(n: number): RingLayout {
  const slot = TAU / (n + 1); // angle between neighbouring stations (and either side of the points)
  const scissorsLink = hasScissors();
  /** The ring a ring of radius R must be at least, for what it holds. */
  const need = (R: number) => {
    // (two tracks: the double crossover past the points, before the first station)
    const ahead = scissorsLink ? scissorsLength(clearanceFor(R).spacing, circleScissorsRadius(R)) : JUNCTION_END;
    return Math.max(
      MIN_RING_RADIUS(),
      scissorsRing(),
      scissorsLink ? ahead / SCISSORS_MAX_TURN : 0, // the double crossover, no further round than that
      STATION_PITCH() / slot, // station to station
      (ahead + STATION_HALF() + JUNCTION_MARGIN) / slot, // first station, after the points
      (junctionBack(R) + STATION_HALF() + JUNCTION_MARGIN) / slot, // last station, before the junction
    );
  };
  let R = Math.max(MIN_RING_RADIUS(), scissorsRing());
  // (the double crossover's diagonals are gentler on a smaller ring, so longer: the smallest ring big
  // enough for what it holds, searching up; else settling on it)
  if (scissorsLink) while (need(R) > R + 1e-6) R += 0.25;
  else for (let i = 0; i < 20; i++) R = slipsRing(need(R));
  const stationS = Array.from({ length: n }, (_, i) => (i + 1) * slot * R);
  setLoop({ sides: 1, straight: 0, corner: R });
  return { R, stationS };
}

/**
 * Straight stations: a rounded polygon, each station on a straight of its own, centred, and the
 * points (with two tracks and the double crossover ahead of them) on another; every corner as tight
 * as the train can run. Every straight is as long as the longest needs: a station, or the double
 * crossover. With one track and two or more stations there's no straight for the points: their toe
 * is at the start of the first station's, longer by the room they need before its ramp.
 */
function polygonLayout(n: number): RingLayout {
  const r = MIN_RING_RADIUS();
  // (the points a straight of their own for the double crossover, or with one station; else at the first station's)
  const ownStraight = hasScissors() || n === 1;
  const sides = ownStraight ? n + 1 : n;
  const spare = ownStraight ? 0 : JUNCTION_END + JUNCTION_MARGIN;
  const straight = Math.max(2 * STATION_HALF() + spare, hasScissors() ? scissorsLength(clearanceFor(r).spacing, r) : 0);
  setLoop({ sides, straight, corner: r });
  const pitch = straight + (r * TAU) / sides;
  const stationS = Array.from({ length: n }, (_, i) => (i + (ownStraight ? 1 : 0)) * pitch + spare + (straight - spare) / 2);
  return { R: apothem(), stationS };
}

export const RAMP_LEN = 2.665;
/**
 * The track's build-up under the rails (heights are measured from the rails' tops down): the
 * sleepers' top (under the rails' foot) and how deep they are (a tram's half as deep: see
 * setTrack), the ballast bed under them, and under that the ground.
 */
const SLEEPER_TOP = 0.144 + 0.205 / 2;
const SLEEPER_H = 0.205;
/** How thick the ballast beds are: the loop's under the sleepers (just into them), the lead-in's a touch more where they overlap. */
const BED = 0.041;
const LEAD_BED = BED + 0.021;
export let SLEEPER = { top: SLEEPER_TOP, h: SLEEPER_H };
/** The ground's height: as far below the rails as the sleepers and the bed under them reach. */
export let GROUND_Y = SLEEPER_TOP - SLEEPER_H - 0.0005 - BED;
/** The heights of the loop's and the lead-in's ballast beds' tops. */
export let BED_TOP = GROUND_Y + BED;
export let LEAD_BED_TOP = GROUND_Y + LEAD_BED;
/** How the track is laid: a railway's, a tram's (on sleepers half as deep), or grass track (see TrainType.track). */
let TRACK_FORM: 'rail' | 'tram' | 'grass' = 'rail';
/** (grass track) How far below the rails' tops the grass is: level with them, but for the rails' bright tops showing. */
const GRASS_BELOW = 0.01;
/** The road surface's height, where grass track has one (the tunnel, its cutting): just under the rails' tops, over the grass. */
export const ROAD_Y = RAIL_TOP - GRASS_BELOW / 2;
/**
 * A railway's track, a tram's (its sleepers half as deep, so the ground under them as much closer
 * to the rails), or grass track (the ground up level with the rails, no sleepers or ballast showing).
 */
export function setTrack(form: typeof TRACK_FORM): void {
  TRACK_FORM = form;
  SLEEPER = { top: SLEEPER_TOP, h: form === 'rail' ? SLEEPER_H : SLEEPER_H / 2 };
  GROUND_Y = form === 'grass' ? RAIL_TOP - GRASS_BELOW : SLEEPER.top - SLEEPER.h - 0.0005 - BED;
  BED_TOP = GROUND_Y + BED;
  LEAD_BED_TOP = GROUND_Y + LEAD_BED;
}
/** Whether the track is grass track. */
export const grassTrack = () => TRACK_FORM === 'grass';

// The lead-in meets the ring at a tangent at x = 0, z = -R: that is the toe of
// the points. Going back from there (x < 0) the ring curves away from the
// straight. Through the junction both tracks share long timbers laid square to
// the straight, each spanning both tracks; once the tracks are far enough apart
// for ordinary sleepers, each goes back to its own.

export const SLEEPER_PITCH = 1.128;
/** The least gap between two sleepers (closer, they're merged). */
export const SLEEPER_GAP = 0.205;

/** x where a ring track of radius r comes within a sleeper's length (and a gap) of a straight one at z = −zLine: from there on they share timbers. */
export const sharedTimbersFrom = (r: number, zLine: number) => -Math.sqrt(Math.max(0, r * r - (zLine - consist.sleeperLen - SLEEPER_GAP) ** 2));
/** x where the train's ring track and its lead-in are far enough apart for separate sleepers. */
export const junctionStart = (R: number) => sharedTimbersFrom(R, R);
/**
 * Where the junction's timbers start: as junctionStart, or with two tracks where the outer
 * ring track comes near the train's lead-in, before the diamond where it crosses it.
 */
function junctionZoneStart(R: number): number {
  const s = clearanceFor(R).spacing;
  return s ? Math.min(junctionStart(R), sharedTimbersFrom(R + s, R)) : junctionStart(R);
}
export const JUNCTION_END = 0.82;

/**
 * With two tracks, what lets a train cross between them at the junction: a crossover between the
 * lead-in tracks short of the diamond (see crossoverAt), a slip from the train's lead-in onto the
 * outer ring through the diamond (see slipAt), or a double crossover between the rings just past
 * the points (see scissors).
 */
export const JUNCTION_LINK = 'scissors' as 'crossover' | 'slip' | 'scissors';
/** Whether the two tracks are linked by the double crossover: not for stock with doors on one side only (see UnitType.singleSided). */
const hasScissors = () => TRACKS === 2 && JUNCTION_LINK === 'scissors' && !consist.unit?.singleSided;
/**
 * (two tracks) Length of the double crossover past the points, along the train's track: each
 * diagonal two curves of radius r reversing halfway across tracks s apart (in how far out it is for
 * how far along: see scissorsOffset).
 */
const scissorsLength = (s: number, r: number) => 2 * Math.sqrt(s * r - (s * s) / 4);
/**
 * How far out from the train's track the double crossover's diagonal off it is, d along from the
 * points (its mirror image off the outer track: s less this): two curves of radius r reversing
 * halfway, `len` long, across tracks s apart. Laid round the loop, where it curves the same way as a
 * ring the two curvatures add up (see circleScissorsRadius).
 */
export function scissorsOffset(s: number, len: number, r: number, d: number): number {
  const t = THREE.MathUtils.clamp(d, 0, len);
  return t < len / 2 ? r - Math.sqrt(r * r - t * t) : s - (r - Math.sqrt(r * r - (len - t) ** 2));
}
/**
 * (the circle) The double crossover's diagonals' radius on a ring of radius R: a 1:9 turnout's, or
 * gentler where the half of each curving the same way as the ring would otherwise be tighter
 * there than the train can run (their curvatures adding up). The ring must be big enough for that
 * to be no gentler than SCISSORS_MAX_RADIUS (see scissorsRing). (Grass track's trams' as tight as that
 * allows: no 1:9 turnout's.)
 */
const circleScissorsRadius = (R: number) => Math.max(grassTrack() ? 0 : CROSSOVER_RADIUS, 1 / (1 / MIN_RING_RADIUS() - 1 / R));
/** (the circle, two tracks) The smallest ring the double crossover's diagonals can be laid on. */
const scissorsRing = () => (TRACKS === 2 ? 1 / (1 / MIN_RING_RADIUS() - 1 / SCISSORS_MAX_RADIUS) : 0);
/**
 * (the circle) How far round the ring the double crossover may reach from the points: an eighth of
 * it. (The junction's rails are laid along the lead-in's line, which only holds while the track
 * turns well short of a right angle from it.)
 */
const SCISSORS_MAX_TURN = Math.PI / 4;
/** The double crossover's diagonals at their gentlest: a standard 1:12 turnout's radius (their middle diamond then still crosses far more steeply than fixed frogs need). */
const SCISSORS_MAX_RADIUS = 500;
/**
 * (two tracks) The double crossover just past the points. With straight stations it fills the
 * points' straight, its diagonals as gentle as that allows (no tighter than the corners, no gentler
 * than SCISSORS_MAX_RADIUS); grass track's trams' as tight as the corners. On the circle, see
 * circleScissorsRadius.
 */
export function scissors(): { length: number; radius: number } | null {
  if (!hasScissors()) return null;
  const { straight, corner } = loopShape();
  const s = TRACK_SPACING;
  const filling = grassTrack() ? 0 : straight ** 2 / (4 * s) + s / 4;
  const radius = STRAIGHT_STATIONS ? Math.min(SCISSORS_MAX_RADIUS, Math.max(corner, filling)) : circleScissorsRadius(corner);
  return { length: scissorsLength(s, radius), radius };
}

const BLADE_LEN = 4.92;
/**
 * A turnout's blade length for a diverging curve of radius R: its heel, where it pivots, must be
 * where the curve's outer rail has drawn a rail width and a flangeway clear of the straight's (so
 * it's clear of the stock rail beside it); on ballast never shorter than BLADE_LEN. (Grass track's
 * trams' points are that short: their heels where the guard rail begins.)
 */
export const bladeLength = (R: number) => {
  const r = R + consist.halfGauge;
  return Math.max(grassTrack() ? 0 : BLADE_LEN, Math.sqrt(r * r - (r - RAIL_W - FLANGEWAY) ** 2));
};
/**
 * The double crossover's blades' length along x, for diagonals of radius R. Round the loop they part
 * from a track's rail as far along that track's centre line, which a rail further out spans in more x:
 * as long as the outermost rail's need, so every heel is where its rails have parted.
 */
export const scissorsBladeLength = (R: number) => bladeLength(R) * (STRAIGHT_STATIONS ? 1 : 1 + (TRACK_SPACING + consist.halfGauge) / loopShape().corner);

/** Diverging radius of the crossover's turnouts: a standard 1:9 turnout's. */
export const CROSSOVER_RADIUS = 190;
/** Length of a crossover between tracks `s` apart: two turnout curves reversing into each other halfway across. */
const crossoverLength = (s: number) => 2 * Math.sqrt(s * CROSSOVER_RADIUS - (s * s) / 4);
/** With two tracks and a crossover: x of its toe on the train's track (from there it leaves outwards) and on the outer track. */
export function crossoverAt(R: number): { from: number; to: number } | null {
  const s = clearanceFor(R).spacing;
  if (!s || JUNCTION_LINK === 'scissors' || (JUNCTION_LINK !== 'crossover' && slipsRank(slipsAt(R)))) return null; // (where no slip fits, a crossover)
  const to = junctionZoneStart(R) - SLEEPER_PITCH;
  return { from: to - crossoverLength(s), to };
}

/** With two tracks, the single slip at the diamond where the outer ring crosses the train's lead-in (see slipAt). */
export interface Slip {
  /** x where it leaves its first track (the outer slip: the train's lead-in; the inner: the outer ring)... */
  from: number;
  /** ...and where it meets the other (the outer ring; the train's lead-in). */
  to: number;
  /** Its curve: centre (x, z), radius, and which half of the circle (true: the half towards +z). */
  centre: [number, number];
  radius: number;
  up: boolean;
  /** Its switches' blade lengths, at `from` and at `to`. */
  blades: [number, number];
}
/** z of a slip's centre line at x. */
export const slipZ = (sl: Slip, x: number) => sl.centre[1] + (sl.up ? 1 : -1) * Math.sqrt(Math.max(0, sl.radius ** 2 - (x - sl.centre[0]) ** 2));

/** How far a crossing must be from a switch's blades on the same rail (room for its guard rails). */
const SLIP_CLEAR = 0.5;
/**
 * How far back from the train's points (their toe at x = 0) a slip's switch on the lead-in must
 * keep: clear of their crossing, behind which the ring's outer rail runs too close beside the
 * lead-in's for another switch's blades (its crossing: where the ring's rails have parted from the
 * lead-in's by a gauge).
 */
const mainPointsClear = (R: number) => -Math.sqrt(4 * R * consist.halfGauge) - SLIP_CLEAR;

/** A rail near the junction, in plan: a straight at z = c, or half a circle; the x it runs over, and its blades' spans. */
type PlanRail = ({ c: number } | { cx: number; cz: number; r: number; up: boolean }) & { x0: number; x1: number; blades: number[][] };

/** x of each place two rails cross (where they only touch, as at a switch's toe, isn't a crossing). */
function crossings(p: PlanRail, q: PlanRail): number[] {
  const lo = Math.max(p.x0, q.x0);
  const hi = Math.min(p.x1, q.x1);
  /** Whether the point at height z is on rail a's half of its circle (any point is, on a straight). */
  const onArc = (a: PlanRail, z: number) => {
    if ('c' in a) return true;
    return (z - a.cz) * (a.up ? 1 : -1) >= -1e-9;
  };
  const within = (x: number) => x > lo && x < hi;
  if ('c' in p && 'c' in q) return [];
  if ('c' in p || 'c' in q) {
    const [l, a] = ('c' in p ? [p, q] : [q, p]) as [{ c: number }, { cx: number; cz: number; r: number; up: boolean }];
    const h2 = a.r ** 2 - (l.c - a.cz) ** 2;
    if (h2 < 1e-6) return [];
    const h = Math.sqrt(h2);
    return [a.cx - h, a.cx + h].filter((x) => within(x) && onArc(a as PlanRail, l.c));
  }
  const [a, b] = [p as { cx: number; cz: number; r: number }, q as { cx: number; cz: number; r: number }];
  const d = Math.hypot(b.cx - a.cx, b.cz - a.cz);
  if (d < 1e-9) return [];
  const m = (a.r ** 2 - b.r ** 2 + d * d) / (2 * d);
  const h2 = a.r ** 2 - m * m;
  if (h2 < 1e-6) return [];
  const h = Math.sqrt(h2);
  const [ux, uz] = [(b.cx - a.cx) / d, (b.cz - a.cz) / d];
  const pts = [1, -1].map((e) => [a.cx + m * ux - e * h * uz, a.cz + m * uz + e * h * ux]);
  return pts.filter(([x, z]) => within(x) && onArc(p, z) && onArc(q, z)).map(([x]) => x);
}

/** Whether every crossing on a rail with blades falls clear of them. */
function bladesClear(rails: PlanRail[]): boolean {
  return rails.every((p) => !p.blades.length || rails.every((q) => q === p || crossings(p, q).every((x) => p.blades.every(([u, v]) => x < u - SLIP_CLEAR || x > v + SLIP_CLEAR))));
}

/** The rails near the junction for tracks s apart, with the slips given (the outer one first). */
function junctionPlan(R: number, s: number, first: Slip | null, second: Slip | null): PlanRail[] {
  const hg = consist.halfGauge;
  const R2 = R + s;
  const [b1, b2] = [bladeLength(R), bladeLength(R2)];
  const far = -R2 - 2;
  const span = (x: number, len: number, back: 1 | -1) => [Math.min(x, x + back * len), Math.max(x, x + back * len)];
  // where a slip touching the outer ring at x meets its rails: inner (−hg) and outer (+hg)
  const onRing = (x: number) => [(x * (R2 - hg)) / R2, (x * (R2 + hg)) / R2];
  // each slip's rail that crosses the tracks it joins is on the side away from its curve's centre
  // (ρ + hg); it meets the ring's outer rail, its other rail the ring's inner
  const rails = (sl: Slip, ends: (rail: number) => [number, number], blades: number[][]): PlanRail[] => {
    const [cx, cz] = sl.centre;
    return [{ cx, cz, up: sl.up, r: sl.radius + hg, x0: ends(1)[0], x1: ends(1)[1], blades }, { cx, cz, up: sl.up, r: sl.radius - hg, x0: ends(0)[0], x1: ends(0)[1], blades: [] }];
  };
  const outer = first && { toe: onRing(first.to), sl: first };
  const inner = second && { toe: onRing(second.from), sl: second };
  return [
    { c: -R + hg, x0: far, x1: 0, blades: [[-b1, 0], ...(second ? [span(second.to, second.blades[1], -1)] : [])] },
    { c: -R - hg, x0: far, x1: 0, blades: first ? [span(first.from, first.blades[0], 1)] : [] },
    { c: -R2 + hg, x0: far, x1: 0, blades: [[-b2, 0]] },
    { c: -R2 - hg, x0: far, x1: 0, blades: [] },
    { cx: 0, cz: 0, r: R + hg, up: false, x0: far, x1: 0.5, blades: [[-b1, 0]] },
    { cx: 0, cz: 0, r: R - hg, up: false, x0: far, x1: 0.5, blades: [] },
    { cx: 0, cz: 0, r: R2 + hg, up: false, x0: far, x1: 0.5, blades: [[-b2, 0], ...(outer ? [span(outer.toe[1], outer.sl.blades[1], -1)] : [])] },
    { cx: 0, cz: 0, r: R2 - hg, up: false, x0: far, x1: 0.5, blades: inner ? [span(inner.toe[0], inner.sl.blades[0], 1)] : [] },
    ...(outer ? rails(outer.sl, (i) => [outer.sl.from, outer.toe[i]], [span(outer.sl.from, outer.sl.blades[0], 1), span(outer.toe[1], outer.sl.blades[1], -1)]) : []),
    ...(inner ? rails(inner.sl, (i) => [inner.toe[i], inner.sl.to], [span(inner.toe[1], inner.sl.blades[0], 1), span(inner.sl.to, inner.sl.blades[1], -1)]) : []),
  ];
}

/**
 * The slips, with two tracks and slips as the link (see JUNCTION_LINK). The outer one: a curve of
 * radius ρ leaving the train's lead-in outwards and turning onto the outer ring where it touches it,
 * from outside. The inner one, its counterpart through the same diamond: leaving the outer ring
 * inwards short of the diamond (touching it from inside) and onto the train's lead-in past it, from
 * above. Both where they fit, else the inner alone, else the outer alone (see slipSpacing). Their
 * switches' blades can't run through a crossing, so every crossing on a rail with blades must fall
 * clear of them.
 */
function slipsAt(R: number): Slips {
  const s = clearanceFor(R).spacing;
  return s && JUNCTION_LINK === 'slip' ? slipsFor(R, s) : { outer: null, inner: null };
}
export const slipAt = (R: number) => slipsAt(R).outer;
export const slip2At = (R: number) => slipsAt(R).inner;
interface Slips {
  outer: Slip | null;
  inner: Slip | null;
}
/** How good a set of slips is: both, the inner alone, the outer alone, none. */
const slipsRank = ({ outer, inner }: Slips) => (outer && inner ? 3 : inner ? 2 : outer ? 1 : 0);

/** How much wider than they need the tracks may be, for the slips. */
const SPACING_SPARE = 2;
/**
 * The tracks' spacing: at least `least` (the trains clear of each other), and wide enough (within
 * SPACING_SPARE more) for the best slips that fit: both, else the inner alone, else the outer.
 * Closer, the far switches crowd the diamond and the outer track's points.
 */
function slipSpacing(R: number, least: number): number {
  if (JUNCTION_LINK !== 'slip') return least;
  return remember(`spacing ${R} ${least}`, () => {
    for (const want of [3, 2, 1]) for (let s = least; s < least + SPACING_SPARE; s += 0.05) if (slipsRank(slipsFor(R, s)) >= want) return s;
    return least;
  });
}

/**
 * Finding where the slips fit means trying many radii, and the layout asks again and again while
 * it settles: each answer is kept, for this train (its gauge and tightest curve) and these sizes.
 */
const remembered = new Map<string, unknown>();
function remember<T>(key: string, find: () => T): T {
  const k = `${key} ${consist.halfGauge} ${MIN_RING_RADIUS()}`;
  if (!remembered.has(k)) remembered.set(k, find());
  return remembered.get(k) as T;
}

/** The slips for tracks s apart: both if they fit, else the inner alone, else the outer alone. */
function slipsFor(R: number, s: number): Slips {
  return remember(`slips ${R} ${s}`, () => {
    const outer = outerSlip(R, s);
    const inner = outer && innerSlip(R, s, outer);
    if (outer && inner) return { outer, inner };
    const alone = innerSlip(R, s, null);
    return alone ? { outer: null, inner: alone } : { outer, inner: null };
  });
}

/** The outer slip for tracks s apart, if it fits: ρ the smallest that does, no less than the outer ring's. */
function outerSlip(R: number, s: number): Slip | null {
  const R2 = R + s;
  for (let rho = R2; rho < 6 * R2; rho += 1) {
    // its centre, ρ out from the lead-in, is ρ + R2 from the ring's; they touch R2 along the way to it
    const from = -Math.sqrt(s * (2 * rho + R + R2));
    const to = (from * R2) / (rho + R2);
    const sl: Slip = { from, to, centre: [from, -R - rho], radius: rho, up: true, blades: [bladeLength(rho), bladeLength((rho * R2) / (rho + R2))] };
    if (from + sl.blades[0] > mainPointsClear(R)) continue; // (its switch among the train's points: a gentler starts further back)
    if (bladesClear(junctionPlan(R, s, sl, null))) return sl;
  }
  return null;
}

/**
 * The inner slip for tracks s apart, beside the outer one if given, if it fits: as tight as fits, so
 * it stays by the diamond (the gentler, the further round the ring it starts), but no tighter than
 * the train can run, nor than where its outer rail meets the outer slip's.
 */
function innerSlip(R: number, s: number, outer: Slip | null): Slip | null {
  const R2 = R + s;
  const hg = consist.halfGauge;
  const half = (R + R2) / 2; // (under halfway between the rings: else it would meet the lead-in at the points)
  const slipOf = (rho: number): Slip => {
    // its centre, ρ above the lead-in, is R2 − ρ from the ring's; they touch R2 along the way from it
    const to = -Math.sqrt(s * (R + R2 - 2 * rho));
    // (onto the ring the two curve the same way, so its blades there are longer)
    return { from: (to * R2) / (R2 - rho), to, centre: [to, -R + rho], radius: rho, up: false, blades: [bladeLength((rho * R2) / (R2 - rho)), bladeLength(rho)] };
  };
  // How far its outer rail stands clear of the outer slip's (the two curves run side by side, and
  // tighter it would cut through the other): it widens the gentler it is, so the least radius is
  // where they just meet
  const gap = (rho: number) => {
    if (!outer) return Infinity;
    const { centre: [cx, cz] } = slipOf(rho);
    return Math.hypot(cx - outer.centre[0], cz - outer.centre[1]) - (outer.radius + rho + 2 * hg);
  };
  let lo = MIN_RING_RADIUS();
  if (gap(lo) < 0) {
    const hi = half - 1e-6;
    if (gap(hi) < 0) return null;
    lo = bisect(lo, hi, (rho) => gap(rho) < 0, 40)[1];
  }
  for (let rho = lo; rho < half; rho = Math.floor(rho) + 1) {
    const sl = slipOf(rho);
    if (sl.from < -0.9 * R2) break; // (any gentler starts further round the ring still)
    if (sl.to > mainPointsClear(R)) break; // (its switch among the train's points: any gentler is closer still)
    if (bladesClear(junctionPlan(R, s, outer, sl))) return sl;
  }
  return null;
}
