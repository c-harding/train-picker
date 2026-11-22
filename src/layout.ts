import * as THREE from 'three';
import { mod, TAU } from './util';
import { consist } from './trains/consist';
import { CARRIAGE_GAP, TRAIN_WIDTH } from './trains/kit/parts';
import { carriageAxles } from './trains/kit/carriage';
import { bogieInset } from './trains/kit/units';
import { state, type Station, type TrainPos } from './state';

/**
 * How far the gravel bed reaches from the track's centre line (the platform edges stand at
 * its edge, and the tunnel bore is as wide): half the widest vehicle plus a margin on straight
 * track; on a curve, plus how far a vehicle's middle sags inside the curve (inner) or its ends
 * swing outside it (outer). Set by setTrackClearance for the active ring.
 */
export const CLEARANCE = { inner: 1.743, outer: 1.743, straight: 1.743 };
/**
 * Length over which the bed narrows from a curve's clearance to the straight's: the longest
 * vehicle, so one partly on the curve still stands over the bed (set by setTrackClearance).
 */
export let TAPER = 20;
/** Number of tracks (?tracks=2): a second track runs outside the train's, all the way round and into the tunnel. */
export const TRACKS = new URLSearchParams(location.search).get('tracks') === '2' ? 2 : 1;
/** Free space left between the bodies of two trains passing on neighbouring tracks. */
const BODY_GAP = 1.0;
/**
 * Distance between the two tracks' centre lines (0 with one track): room for a train on the
 * inner track swinging out and one on the outer track sagging in, with BODY_GAP between them
 * (4.0 m for 3 m wide trains on straight track, as on German main lines). Set by setTrackClearance.
 */
export let TRACK_SPACING = 0;
/** The bed's reach either side of the track (inner: towards the curve's centre) at `d` metres along the straight from a curve. */
export function taperedClearance(d: number): { inner: number; outer: number } {
  const k = Math.max(0, 1 - d / TAPER);
  const { inner, outer, straight } = CLEARANCE;
  return { inner: straight + (inner - straight) * k, outer: straight + (outer - straight) * k };
}

/** Set by buildWorld: the train's resting spot at the home station, and the tunnel mouth. */
export let homeStartS = 0;
export function setHomeStartS(v: typeof homeStartS): void {
  homeStartS = v;
}
export let tunnelMouthX = -Infinity;
export function setTunnelMouthX(v: typeof tunnelMouthX): void {
  tunnelMouthX = v;
}
/** x where the lead-in leaves the straight and curves 90° (radius R) inside the tunnel. */
export let tunnelCurveX = -Infinity;
export function setTunnelCurveX(v: typeof tunnelCurveX): void {
  tunnelCurveX = v;
}

export const circumference = () => TAU * state.radius;
/** Branch landmarks as track distances of the train's midpoint, for b = −2, −1, 0, 1 (set by buildWorld). */
let branchMarks = [-60, -40, -20, 0];
export function setBranchMarks(v: typeof branchMarks): void {
  branchMarks = v;
}

/** Track distance of the lead vehicle's centre for a position. */
export function posToS(p: TrainPos): number {
  let mid: number;
  if (p.on === 'ring') mid = (mod(p.deg, 360) / 180) * Math.PI * state.radius;
  else {
    const m = branchMarks;
    const k = THREE.MathUtils.clamp(Math.floor(p.b) + 2, 0, 2); // which landmark span (extrapolates past the ends)
    mid = m[k] + (m[k + 1] - m[k]) * (p.b - (k - 2));
  }
  return mid + consist.leadAhead;
}

/** Position for a track distance of the lead vehicle's centre. */
export function sToPos(s: number): TrainPos {
  const mid = s - consist.leadAhead;
  if (mid >= 0) return { on: 'ring', deg: mod((mid / state.radius) * (180 / Math.PI), 360) };
  const m = branchMarks;
  let k = 0;
  while (k < 2 && mid > m[k + 1]) k++;
  return { on: 'branch', b: k - 2 + (mid - m[k]) / (m[k + 1] - m[k]) };
}

/** A station's position on the ring, in degrees from the points. */
export const stationDeg = (st: Station) => mod(((st.angle - JOIN_ANGLE) * 180) / Math.PI, 360);
/**
 * Where the train waits before its first run: alongside the home station, which sits a
 * train length back from the junction and clear, from the camera, of the ring stations behind.
 */
export function startS(R: number, stationS: number[]): number {
  // (two tracks: clear of the crossover, which is longer than that gap, or of the slip, which starts further back)
  const crossover = crossoverAt(R);
  let rightFoot = crossover ? crossover.from - SLEEPER_PITCH - JUNCTION_MARGIN : Math.min(junctionZoneStart(R), slipAt(R)?.from ?? 0) - SLEEPER_PITCH - consist.length;
  for (const sc of stationS) {
    const a = JOIN_ANGLE + sc / R;
    if (Math.sin(a) > -0.7) continue; // only stations on the back of the ring
    const minX = Math.min(R * Math.cos(a - STATION_HALF() / R), R * Math.cos(a + STATION_HALF() / R));
    rightFoot = Math.min(rightFoot, minX - 3.075);
  }
  return rightFoot - STATION_HALF() + consist.leadAhead;
}
/** Ring angle of the junction with the lead-in (the point furthest from the camera). */
export const JOIN_ANGLE = -Math.PI / 2;
/** Track distance (on the ring) of a given ring angle. */
export const ringS = (angle: number) => mod(state.radius * (angle - JOIN_ANGLE), circumference());

/** Replaces the layout's track (the fleet page lays its trains on a straight line). */
let trackOverride: ((s: number) => { x: number; z: number; yaw: number }) | null = null;
export function setTrackOverride(v: typeof trackOverride): void {
  trackOverride = v;
}

/** Position and heading of a point at distance s along the track. */
export function trackPose(s: number): { x: number; z: number; yaw: number } {
  if (trackOverride) return trackOverride(s);
  const R = state.radius;
  if (s < tunnelCurveX) {
    // Curve inside the tunnel, centred on (tunnelCurveX, 0): bends round to the
    // +z side going in, so coming out the train swings round onto the straight.
    const phi = -Math.PI / 2 + (s - tunnelCurveX) / R;
    return { x: tunnelCurveX + R * Math.cos(phi), z: R * Math.sin(phi), yaw: tangentYaw(phi) };
  }
  if (s < 0) return { x: s, z: -R, yaw: 0 }; // straight, heading +X
  const a = JOIN_ANGLE + s / R;
  return { x: R * Math.cos(a), z: R * Math.sin(a), yaw: tangentYaw(a) };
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
const STATION_PITCH = () => 2 * STATION_HALF() + consist.leadAndCarriage + 0.615;
/** Clear ground between a ramp foot and the first/last sleeper of the junction. */
const JUNCTION_MARGIN = 1.64;

/** Track length (ring distance from the toe at s = 0, backwards) taken up by the junction. */
const junctionBack = (R: number) => R * Math.asin(-junctionZoneStart(R) / R) + SLEEPER_PITCH;

/**
 * Smallest ring the train can run round without neighbouring vehicles' inside
 * corners meeting: their swing (half-width × centre distance / radius) must stay
 * 0.1 m short of the gap between them.
 */
const MIN_RING_RADIUS = () => {
  const swingRadius = (halfW: number, centreDist: number, gap: number) => (halfW * centreDist) / (gap - 0.1);
  if (consist.unit) return Math.max(18.45, swingRadius(consist.leadWidth / 2, Math.max(...[...consist.unitCars, ...consist.coaches].map((c) => c.len)), 0.6)); // bodies 0.6 m apart at the joints
  let r = Math.max(18.45, swingRadius(Math.max(consist.leadWidth, TRAIN_WIDTH) / 2, consist.leadLength / 2 + consist.leadGap + consist.carriageLen / 2, consist.leadGap));
  if (consist.carriageCount > 1) r = Math.max(r, swingRadius(TRAIN_WIDTH / 2, consist.carriageLen + CARRIAGE_GAP, CARRIAGE_GAP));
  return r;
};

/** Room left between a vehicle's body and the edge of the bed. */
const CLEARANCE_MARGIN = 0.15;

/** A vehicle seen from above: body length, its pivots' distances ahead of and behind its centre, and body width. */
interface Footprint {
  len: number;
  front: number;
  back: number;
  width: number;
}
/** The train's vehicles from above, from the consist (the world is built before the train). */
function footprints(): Footprint[] {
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
  return [...consist.unitCars.map((c) => ({ len: c.len, front: pivot(c, true), back: pivot(c, false), width: consist.dim.width })), ...coaches];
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
  let taper = 0;
  for (const { len, front, back, width } of footprints()) {
    const end = len / 2;
    straight = Math.max(straight, width / 2);
    inner = Math.max(inner, width / 2 + ((front + back) / 2) ** 2 / (2 * R));
    outer = Math.max(outer, width / 2 + Math.max(0, (end - front) * (end + back), (end - back) * (end + front)) / (2 * R));
    taper = Math.max(taper, len);
  }
  const reach = { inner: inner + CLEARANCE_MARGIN, outer: outer + CLEARANCE_MARGIN, straight: straight + CLEARANCE_MARGIN };
  return { reach, taper, spacing: TRACKS === 2 ? outer + inner + BODY_GAP : 0 };
}
export function setTrackClearance(R: number): void {
  const c = clearanceFor(R);
  Object.assign(CLEARANCE, c.reach);
  TAPER = c.taper;
  TRACK_SPACING = c.spacing;
  PLATFORM_OUTER = CLEARANCE.inner;
  PLATFORM_INNER = CLEARANCE.inner + PLATFORM_DEPTH;
  setHomePlatformEdge(TRACK_SPACING + CLEARANCE.straight);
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
  const slot = TAU / (n + 1); // angle between neighbouring stations (and either side of the points)
  let R = MIN_RING_RADIUS();
  for (let i = 0; i < 20; i++) {
    R = Math.max(
      MIN_RING_RADIUS(),
      STATION_PITCH() / slot, // station to station
      (JUNCTION_END + STATION_HALF() + JUNCTION_MARGIN) / slot, // first station, after the points
      (junctionBack(R) + STATION_HALF() + JUNCTION_MARGIN) / slot, // last station, before the junction
    );
  }
  const stationS = Array.from({ length: n }, (_, i) => (i + 1) * slot * R);
  return { R, stationS };
}

export const RAMP_LEN = 2.665;

// The lead-in meets the ring at a tangent at x = 0, z = -R: that is the toe of
// the points. Going back from there (x < 0) the ring curves away from the
// straight. Through the junction both tracks share long timbers laid square to
// the straight, each spanning both tracks; once the tracks are far enough apart
// for ordinary sleepers, each goes back to its own.

export const SLEEPER_PITCH = 1.128;

/** x where a ring track of radius r comes within a sleeper's length (and a gap) of a straight one at z = −zLine: from there on they share timbers. */
export const sharedTimbersFrom = (r: number, zLine: number) => -Math.sqrt(Math.max(0, r * r - (zLine - consist.sleeperLen - 0.205) ** 2));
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
 * With two tracks, what lets a train cross between them at the junction, for now: a crossover
 * between the lead-in tracks short of the diamond (the slip, see slipAt, set aside meanwhile).
 */
export const JUNCTION_LINK = 'crossover' as 'crossover' | 'slip';

/** Diverging radius of the crossover's turnouts: a standard 1:9 turnout's. */
export const CROSSOVER_RADIUS = 190;
/** Length of a crossover between tracks `s` apart: two turnout curves reversing into each other halfway across. */
const crossoverLength = (s: number) => 2 * Math.sqrt(s * CROSSOVER_RADIUS - (s * s) / 4);
/** With two tracks and a crossover: x of its toe on the train's track (from there it leaves outwards) and on the outer track. */
export function crossoverAt(R: number): { from: number; to: number } | null {
  const s = clearanceFor(R).spacing;
  if (!s || JUNCTION_LINK !== 'crossover') return null;
  const to = junctionZoneStart(R) - SLEEPER_PITCH;
  return { from: to - crossoverLength(s), to };
}

/** With two tracks, the single slip at the diamond where the outer ring crosses the train's lead-in (see slipAt). */
export interface Slip {
  /** x where it leaves the train's lead-in (z = −R)... */
  from: number;
  /** ...and where it meets the outer ring, halfway between the two tracks. */
  to: number;
  /** Its curve: centre (x, z) and radius. */
  centre: [number, number];
  radius: number;
}
/**
 * The single slip: a curve leaving the train's lead-in outwards and reversing halfway between
 * the tracks into the outer ring. Tangent to both, that makes it the outer ring's mirror image,
 * of the same radius R + s; its turnouts' crossings fall among the diamond's.
 */
export function slipAt(R: number): Slip | null {
  const s = clearanceFor(R).spacing;
  if (!s || JUNCTION_LINK !== 'slip') return null;
  const R2 = R + s;
  const from = -Math.sqrt(s * (R + 3 * R2)); // where its centre, R2 out from the lead-in, is R2 + R2 from the ring's
  return { from, to: from / 2, centre: [from, -R - R2], radius: R2 };
}
