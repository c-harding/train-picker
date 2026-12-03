import * as THREE from 'three';
import { mod } from './util';
import { consist } from './trains/consist';
import { TRAIN_WIDTH } from './trains/kit/parts';
import { state, type Station } from './state';
import { OUTER_PLATFORM_EDGE, PLATFORM_INNER, PLATFORM_OUTER, runTrack, TRACK_SPACING } from './layout';
import { camera } from './scene';
import { loopLength, loopNearest, loopOut, loopPoint, loopRadius } from './loop';
import { BOARD, BUILDING, signCentreY, signHeight, WINDOW } from './stations';
import { train, trainReversed } from './trains/train';
import { inSafeArea } from './cameraState';

// ---------------------------------------------------------------------------
// Where the camera stands for a close-up of the picked station: across the train at the
// building, or down on the platform.
// ---------------------------------------------------------------------------

/** Height of the train's roof crest (the KISS's upper deck stands taller than the rest). */
const trainCrest = () => (consist.unit?.desiro?.deck ? consist.dim.eaves + consist.dim.roofRise : 4.592);

/** The station close-up's lowest angle above the horizontal (degrees): the hill stays below sight lines that low (see hillClearance). */
export const STATION_VIEW_LOWEST = 16;

/**
 * Close-up of a station with the train standing at it: from outside the ring, looking
 * across the train at the building so its name shows, as close as the whole train allows.
 */
export function stationView(st: Station): { pos: THREE.Vector3; target: THREE.Vector3 } {
  /** The point level with `along` from the station's middle, o out from the train's track, at height y. */
  const at = (along: number, o: number, y: number) => {
    const q = loopPoint(st.d + along, o);
    return new THREE.Vector3(q.x, y, q.z);
  };
  const [ox, oz] = loopOut(st.d);
  const u = new THREE.Vector3(ox, 0, oz); // outwards from the loop
  const AIM_IN = 4.1;
  const target = at(0, -AIM_IN, 0); // on the ground, between train and building

  // Must be on screen: both ends of the train (outer and inner corners, wheels to
  // roof) and the top of the station's name board. The train stands on the run track, o0 out
  // (along it, a corner's longer by the ratio of the radii).
  const o0 = runTrack() === 2 ? TRACK_SPACING : 0;
  const r = loopRadius(st.d);
  const half = (consist.length / 2 + 0.615) / (r ? 1 + o0 / r : 1);
  const pts: THREE.Vector3[] = [];
  for (const along of [-half, half]) {
    for (const o of [-TRAIN_WIDTH / 2, TRAIN_WIDTH / 2]) {
      for (const y of [0, Math.max(4.92, trainCrest() + 0.3)]) pts.push(at(along, o0 + o, y));
    }
  }
  pts.push(at(0, -PLATFORM_INNER - BUILDING.d / 2, signCentreY() + signHeight() / 2 + 0.41));

  const cam = camera.clone();
  const MARGIN = 0.92;
  const p = new THREE.Vector3();
  /** Closest distance (from the aim point, along dir) at which everything fits. */
  const fitDistance = (dir: THREE.Vector3) => {
    const fits = (dist: number) => {
      cam.position.copy(target).addScaledVector(dir, dist);
      cam.lookAt(target);
      cam.updateMatrixWorld();
      return pts.every((q) => {
        p.copy(q).project(cam);
        return inSafeArea(p, MARGIN);
      });
    };
    let lo = 4.1;
    let hi = 8.2;
    while (!fits(hi) && hi < 1025) hi *= 2;
    for (let i = 0; i < 25; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    return hi;
  };

  // The camera sits on the line across the track at the station's middle, so whether the name on
  // the wall shows over the carriage is a 2D question in (distance out from the track, height):
  // the sight line to the lettering's bottom edge must pass above the roof.
  const labelO = -PLATFORM_INNER; // the building's front wall
  const labelBottom = consist.platformHeight + WINDOW.sill + WINDOW.h + 0.103 + 0.205;
  // A double-decker's arched roof, sampled across; otherwise the crest and inner edge
  const roof = consist.unit?.desiro?.deck
    ? Array.from({ length: 9 }, (_, i) => {
      const u = -i / 8; // from the crest in towards the station
      return { o: o0 + (u * consist.dim.width) / 2, y: consist.dim.eaves + consist.dim.roofRise * Math.sqrt(1 - u * u) + 0.164 };
      })
    : [
        { o: o0, y: 4.592 + 0.164 }, // roof crest
        { o: o0 - TRAIN_WIDTH / 2, y: 4.018 + 0.164 }, // roof's inner edge
      ];
  const nameShows = (camO: number, camY: number) =>
    roof.every(({ o, y }) => camY + ((labelBottom - camY) * (camO - o)) / (camO - labelO) >= y);

  // Lowest angle (most face-on to the building) from which the name clears the train
  for (let deg = STATION_VIEW_LOWEST; ; deg += 1) {
    const e = THREE.MathUtils.degToRad(deg);
    const dir = u.clone().multiplyScalar(Math.cos(e)).setY(Math.sin(e));
    const dist = fitDistance(dir);
    const pos = target.clone().addScaledVector(dir, dist);
    if (nameShows(-AIM_IN + dist * Math.cos(e), pos.y) || deg >= 60) return { pos, target };
  }
}

/**
 * Arrival view: on the platform near its edge, a little ahead of the front name board at
 * eye height, looking back past the board up the track the train comes in on.
 */
export const PLATFORM_VIEW = { ahead: 4.5, fromEdge: 0.6, eye: 2.0, lookBack: 14, aimInside: 2.5, lead: 4, flight: 2.5 };

/** Which way along the loop the train is running (or ran in): +1 towards +d, −1 back (its leading car behind its last). */
function trainHeading(): 1 | -1 {
  const ends = [train.cars[0], train.cars.at(-1)];
  if (trainReversed()) ends.reverse();
  const [lead, last] = ends.map((c) => (c ? loopNearest(...xz(c.obj.getWorldPosition(new THREE.Vector3()))).d : 0));
  const L = loopLength();
  return mod(lead - last + L / 2, L) - L / 2 < 0 ? -1 : 1;
}
const xz = (v: THREE.Vector3): [number, number] => [v.x, v.z];

export function platformView(st: Station): { pos: THREE.Vector3; target: THREE.Vector3 } {
  const way = trainHeading();
  // The train's platform: inside its track (−1), or (on the outer track) outside it (1), and the
  // board at its front end the way the train runs (the outer platform's: a third of a platform
  // from its middle)
  const outer = state.pos.on === 'ring' && state.pos.track === 2;
  const side = outer ? 1 : -1;
  const sign = outer ? st.oppositeBoards[way > 0 ? 0 : 2] : st.boards[way > 0 ? 0 : 1];
  const L = loopLength();
  const board = way * (mod(loopNearest(...xz(sign.getWorldPosition(new THREE.Vector3()))).d - st.d + L / 2, L) - L / 2);
  const at = (along: number, o: number, y: number) => {
    const q = loopPoint(st.d + way * along, o);
    return new THREE.Vector3(q.x, y, q.z);
  };
  const { ahead, fromEdge, eye, lookBack } = PLATFORM_VIEW;
  /** The platform's front edge and back, out from the train's track. */
  const [front, back] = outer ? [TRACK_SPACING + OUTER_PLATFORM_EDGE, TRACK_SPACING + OUTER_PLATFORM_EDGE + PLATFORM_INNER - PLATFORM_OUTER] : [-PLATFORM_OUTER, -PLATFORM_INNER];
  // Aim back and in past the board's line, so the board sits right of centre, clear of the
  // settings panel; on a straight platform, or where the platform's back is on the left looking
  // back, straight back along it (aimed in, the track would be out of frame, or behind the panel).
  // On the ground, as clampCamera keeps it, so it doesn't jump on landing.
  const edge = front + side * fromEdge;
  const target = at(board - lookBack, loopRadius(st.d) && way * side < 0 ? back + side * PLATFORM_VIEW.aimInside : edge, 0);
  // As far back as it takes for the front board (its face, above the posts) to be in the safe
  // area (a narrow screen sees less to the side), but no further than the platform's level end
  const box = new THREE.Box3().setFromObject(sign);
  box.min.y = Math.max(box.min.y, consist.platformHeight + BOARD.bottom);
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
  const cam = camera.clone();
  const p = new THREE.Vector3();
  const place = (by: number) => at(board + by, edge, consist.platformHeight + eye);
  const fits = (by: number) => {
    cam.position.copy(place(by));
    cam.lookAt(target);
    cam.updateMatrixWorld();
    return corners.every((q) => inSafeArea(p.copy(q).project(cam), 0.92));
  };
  let by = ahead;
  while (!fits(by) && board + by + 0.5 <= consist.length / 2) by += 0.5;
  return { pos: place(by), target };
}
