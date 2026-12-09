import { RAIL_TOP } from './railway';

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
    /** The train's length, buffer to buffer: a platform's. */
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
    /** Where it stops, measured along the track from the platform's middle (forward positive): every passenger door, */
    doors: number[];
    /** the rear door of its rearmost car with doors, */
    rearDoor: number;
    /** and where its driver leans out. */
    driver: number;
  };
  clearance: {
    /** The train's vehicles from above. */
    footprints: Footprint[];
    /** The tightest ring the train can run round, neighbouring bodies clear of each other. */
    minRadius: number;
    /** Free space between two of it passing on neighbouring tracks, if its own (else by gauge). */
    bodyGap?: number;
  };
}

/** A vehicle seen from above: body length, its pivots' distances ahead of and behind its centre, and body width. */
export interface Footprint {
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
