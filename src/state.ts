import * as THREE from 'three';
import type { SignMode } from './sign';
import { loadNames } from './names';

export interface Station {
  name: string;
  /** How far round the loop it stands (its middle; see loop.ts). */
  d: number;
  group: THREE.Group;
  figure: THREE.Group;
  accentMat: THREE.MeshStandardMaterial;
  sign: THREE.Sprite;
  /** Station name painted on the front wall. */
  wallLabel: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  /** The same on both end walls (one shared geometry, narrower to fit). */
  sideLabels: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[];
  /** Name the wall lettering was last built for. */
  wallLabelName?: string;
  /** DB name boards on posts behind the platform, one either side of the building (rear first: local −x, then +x). */
  boards: THREE.Group[];
  /** (two tracks) Three more on the opposite platform, beyond the other track: placed by buildWorld, else hidden. */
  oppositeBoards: THREE.Group[];
  color: number;
  mode: SignMode | null;
}

/** A picked trip: who to, after how many extra laps, and how fast (2 twice as fast, 0.5 half as fast). */
export interface Trip { winner: Station; laps: number; pace: number }
export interface Run {
  from: number;
  delta: number;
  duration: number;
  t: number;
  /** null for the opening run out of the tunnel to the home station. */
  winner: Station | null;
  /** 'trip': pull away (from v0, if already moving), cruise, brake. 'brake': already moving, just brakes to a stop. 'enter': into the tunnel, up (or down) to its cruise and on at it, no braking. */
  profile: 'trip' | 'brake' | 'enter';
  /** (a trip) The speed it starts at (m/s, along its way), if already moving. */
  v0?: number;
  /** (picked while driving towards the tunnel) Who to go to once out of it again, and where (s) it goes back to the start, still moving. */
  thenTo?: Trip;
  backAt?: number;
  /** Whether the camera has gone down to the platform for the arrival (see platformView). */
  platformShown?: boolean;
}

export const state = {
  names: loadNames(),
  picked: new Set<string>(),
  removeAfterPick: false,
  radius: 20.5,
  /**
   * Lead vehicle's centre as distance along the track. Negative values are on the
   * straight lead-in, which joins the ring at s = 0 (the far point, z = -R);
   * from there the train runs anticlockwise round the ring.
   */
  s: 0,
  /** Where the train is, whatever its length and the layout's size (see TrainPos): kept up to date, and laid again from whenever the layout is rebuilt. */
  pos: { on: 'lead', track: 1, b: 0, rev: false } as TrainPos,
  run: null as Run | null,
  winner: null as Station | null,
  /** Driving by hand (see drive.ts): the lever (−5 emergency brake, −4..0 braking, 0 coast, 0..4 power, anywhere in between), speed (m/s) and which way along the route. */
  drive: null as Drive | null,
  /** Whether the route has left its usual path (driving, reversing): its s then counts from wherever it was laid, not from the points. */
  offRoute: false,
  /** Whether the train is driven from its back (see setTrainReversed); a new train faces forwards (deriveStock). */
  reversed: false,
};

export interface Drive {
  notch: number;
  v: number;
  dir: 1 | -1;
}

/**
 * Where the train's middle is, the same place whatever its length and the layout's size:
 * - round a ring (`track` 1 the train's own, 2 the outer one): `at` counts stations, 0 the points
 *   (where the lead-in joins), k the k-th station, n + 1 the points again (n stations when recorded);
 * - along a lead-in: `b` between landmarks, −2 the end of the tunnel's bore, −1 its mouth, 0 the home
 *   station, 1 the points;
 * - anywhere else (the junction's links): `u` of the way along that piece.
 * Between marks, evenly by distance. `rev`: the route (s growing) runs against the piece's own way.
 */
export type TrainPos = ({ on: 'ring'; track: 1 | 2; at: number; n: number } | { on: 'lead'; track: 1 | 2; b: number } | { on: 'piece'; id: string; u: number }) & { rev: boolean };
