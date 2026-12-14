import type { StationStyle } from './stationStyles';
import { RAIL_TOP } from './railway';
import { alongLaid, type Footprint, laidLength, tightestRing } from './bodies';

export type { Footprint } from './bodies';

/**
 * What the line has to give the train running on it: everything the map is laid out from that
 * depends on the train. The train side builds it (see trains/needs); the map reads nothing else
 * of the train's.
 */
export interface LineNeeds {
  track: {
    gauge: number;
    sleeperLen: number;
    /** Laid in grass (a tram's), not ballast. */
    grass: boolean;
  };
  power: {
    /** How it takes its power: from a wire overhead, a third rail beside the track, or a fourth between them (its tunnels bored tight round it); none. */
    kind: 'overhead' | 'thirdRail' | 'fourRail' | null;
    /** How far the wire may zigzag either side, for its pantographs. */
    stagger: number;
  };
  /** Its body's cross-section: width, height of the eaves, and the roof's rise over them (tunnels are bored round it). */
  section: { width: number; eaves: number; roofRise: number };
  /** The front vehicle's width (what's seen past it). */
  leadWidth: number;
  /** Whether the train runs on the left of two tracks. */
  keepLeft: boolean;
  stations: {
    /** The train's length, buffer to buffer, on the straight (see trainLength). */
    length: number;
    /** Clear track between neighbouring stations' footprints. */
    gapBetween: number;
    /** Tram stops: platforms close to the bodies (see platformEdge). */
    tramStops: boolean;
    /** Doors on one side only: no scissors, which would bring it in on the other. */
    singleSided: boolean;
    /** (tram stops) A railing between the tracks. */
    stopBarrier: boolean;
    /** The platforms' height above the rails. */
    height: number;
    /** How its station buildings are built (see stationStyles). */
    style: StationStyle;
    /** Its passenger doors, front to back, */
    doors: DoorAt[];
    /** the rear door of its rearmost car with doors, */
    rearDoor: DoorAt;
    /** and where its driver leans out. */
    driver: DoorAt;
  };
  clearance: {
    /** The train's vehicles from above, front to back. */
    footprints: Footprint[];
    /** Free space between two of it passing on neighbouring tracks, if its own (else by gauge). */
    bodyGap?: number;
  };
}

/** A place on the train: its car (as the footprints) and how far ahead of the car's centre. */
export interface DoorAt {
  car: number;
  x: number;
  /** (a door on one side only) Which: the car's +z side (1, its right, facing ahead) or −z (−1). */
  side?: 1 | -1;
}

/**
 * The train as the map sees it while it runs: where along the route (the track distance the map
 * lays it by) its middle and its two ends are, and putting its middle somewhere (a rebuilt layout
 * puts it back where it was).
 */
export interface TrainOnLine {
  mid(): number;
  setMid(mid: number): void;
  rear(): number;
  front(): number;
}

let built: LineNeeds | undefined;
let builtTrain: TrainOnLine | undefined;
/** What the world is built for (see buildWorld). */
export function needs(): LineNeeds {
  if (!built) throw new Error('No world built yet (buildWorld)');
  return built;
}
/** The train the world is built for (see buildWorld). */
export function trainOnLine(): TrainOnLine {
  if (!builtTrain) throw new Error('No world built yet (buildWorld)');
  return builtTrain;
}
export function setLineNeeds(v: LineNeeds, train: TrainOnLine): void {
  built = v;
  builtTrain = train;
}
export const halfGauge = () => needs().track.gauge / 2;
export const platformHeight = () => RAIL_TOP + needs().stations.height;

/** Worked out once for each LineNeeds. */
function once<T>(f: (n: LineNeeds) => T): () => T {
  const memo = new WeakMap<LineNeeds, T>();
  return () => {
    const n = needs();
    if (!memo.has(n)) memo.set(n, f(n));
    return memo.get(n)!;
  };
}
/** The tightest ring the train can run round, neighbouring bodies clear of each other (see tightestRing). */
export const minRadius = once((n) => tightestRing(n.clearance.footprints));
const lengthMemo = new WeakMap<LineNeeds, Map<number, number>>();
/**
 * The train's length along a track curving with radius r (0 or Infinity: straight), laid there:
 * longer or shorter than on the straight, as its bodies between pivots take up more and its
 * joints less (see layChainOn).
 */
export function trainLength(r = Infinity): number {
  const n = needs();
  const byR = lengthMemo.get(n) ?? new Map<number, number>();
  lengthMemo.set(n, byR);
  const R = r || Infinity;
  if (!byR.has(R)) {
    const fs = n.clearance.footprints;
    byR.set(R, R === Infinity ? n.stations.length : n.stations.length + laidLength(fs, R) - laidLength(fs, Infinity));
  }
  return byR.get(R)!;
}

const stopsMemo = new WeakMap<LineNeeds, Map<number, { doors: number[]; doorSides: (1 | -1 | 0)[]; rearDoor: number; driver: number }>>();
/**
 * Where the train's doors (and its driver, leaning out) are along a track curving with radius r
 * (Infinity: straight), its middle at 0: each level with its place on the train laid there.
 */
export function stopsAlong(r: number): { doors: number[]; doorSides: (1 | -1 | 0)[]; rearDoor: number; driver: number } {
  const n = needs();
  const byR = stopsMemo.get(n) ?? new Map();
  stopsMemo.set(n, byR);
  if (!byR.has(r)) {
    const along = alongLaid(n.clearance.footprints, r);
    const at = (d: DoorAt) => along(d.car, d.x);
    byR.set(r, { doors: n.stations.doors.map(at), doorSides: n.stations.doors.map((d) => d.side ?? 0), rearDoor: at(n.stations.rearDoor), driver: at(n.stations.driver) });
  }
  return byR.get(r)!;
}
