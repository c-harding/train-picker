import * as THREE from 'three';
import { bisect, mod, TAU } from './util';
import { state } from './state';
import { camera, CAMERA_NEAR, controls, moduleListeners, renderer, REVERSED, scene, setCameraNear, viewWidth } from './scene';
import { BASE_FOV, type CameraView, centreOnSafeArea, easeInOut, inSafeArea, scenery, useFov, view, walking } from './cameraState';
import { moveByKeys } from './orbit';
import { platformView, stationView } from './closeUps';
import { driverView, leaveDriverView, leaveWalk, walkView } from './firstPerson';
import { weather } from './weather';

// ---------------------------------------------------------------------------
// The camera: the overview, flights between views, the fog that follows it, and each frame's
// update for whichever view is showing.
// ---------------------------------------------------------------------------

/**
 * Viewing direction for the default shot: about 33° above the ground, swung 20°
 * round to the right of straight-on, so the lead-in runs diagonally from the
 * tunnel at the back left and the junction sits towards the right. (?reverse: from the far side, in
 * the picture shown mirrored, the layout seen as if mirrored front to back: the tunnel at the front left.)
 */
const VIEW_AZIMUTH = THREE.MathUtils.degToRad(20);
const VIEW_DIR = new THREE.Vector3(2.1 * Math.sin(VIEW_AZIMUTH), 1.35, 2.1 * Math.cos(VIEW_AZIMUTH) * (REVERSED ? -1 : 1)).normalize();

export function frameCamera(fly = false): void {
  centreOnSafeArea();
  const hi = overviewDistance();
  controls.maxDistance = Math.max(246, hi * 1.5);
  const pos = VIEW_DIR.clone().multiplyScalar(hi);
  overviewHeight = pos.y;
  const target = new THREE.Vector3(0, 0, 0);
  if (fly) return flyCamera(pos, target);
  controls.target.copy(target);
  camera.position.copy(pos);
  controls.update();
}

/** How far back the overview stands: just far enough that the whole layout fits (scenery.fitPoints). */
export function overviewDistance(): number {
  const savedPos = camera.position.clone();
  // No far limit while searching: a tall narrow screen needs the camera further back than the
  // far plane reaches until updateFog moves it out
  const savedFar = camera.far;
  camera.far = 1e6;
  camera.updateProjectionMatrix();
  const corners = scenery.fitPoints;
  const MARGIN = 0.97; // fraction of the screen the layout may fill
  const fits = (dist: number) => {
    camera.position.copy(VIEW_DIR).multiplyScalar(dist);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const p = new THREE.Vector3();
    return corners.every((c) => {
      p.copy(c).project(camera);
      return inSafeArea(p, MARGIN);
    });
  };
  let hi = 2.05;
  while (!fits(hi) && hi < 10250) hi *= 2;
  hi = bisect(2.05, hi, (d) => !fits(d))[1];
  // fits() moved the camera while searching; put it back
  camera.far = savedFar;
  camera.updateProjectionMatrix();
  camera.position.copy(savedPos);
  camera.lookAt(controls.target);
  camera.updateMatrixWorld();
  return hi;
}

export function flyCamera(toPos: THREE.Vector3, toTarget: THREE.Vector3, duration = 2): void {
  view.flight = {
    fromPos: camera.position.clone(),
    fromTarget: controls.target.clone(),
    toPos,
    toTarget,
    t: 0,
    duration,
  };
}

/** A point in ring-centred cylindrical coordinates: angle round the ring centre, distance out from it, height. */
const toCyl = (v: THREE.Vector3, fallbackAngle: number) => ({
  angle: Math.hypot(v.x, v.z) < 1e-3 ? fallbackAngle : Math.atan2(v.z, v.x),
  dist: Math.hypot(v.x, v.z),
  y: v.y,
});

/**
 * Flights turn around the ring centre like a user orbiting the view: camera and
 * aim point rotate together about the centre (the short way round), while the
 * aim point slides out towards the station and the camera drops and closes in.
 */
function updateFlight(dt: number): void {
  const flight = view.flight;
  if (!flight) return;
  flight.t += dt;
  if (view.skipRequested) flight.t = flight.duration;
  const k = easeInOut(Math.min(1, flight.t / flight.duration));
  const c0 = toCyl(flight.fromPos, 0);
  const c1 = toCyl(flight.toPos, 0);
  const t0 = toCyl(flight.fromTarget, c0.angle);
  const t1 = toCyl(flight.toTarget, c1.angle);
  const turn = (mod(c1.angle - c0.angle + Math.PI, TAU) - Math.PI) * k; // same rotation for both
  const place = (out: THREE.Vector3, a: { angle: number; dist: number; y: number }, b: { angle: number; dist: number; y: number }) => {
    // Each keeps its own offset from the camera's angle, blended from start to end offset
    const offset0 = mod(a.angle - c0.angle + Math.PI, TAU) - Math.PI;
    const offset1 = mod(b.angle - c1.angle + Math.PI, TAU) - Math.PI;
    const ang = c0.angle + turn + THREE.MathUtils.lerp(offset0, offset1, k);
    const d = THREE.MathUtils.lerp(a.dist, b.dist, k);
    out.set(d * Math.cos(ang), THREE.MathUtils.lerp(a.y, b.y, k), d * Math.sin(ang));
  };
  place(camera.position, c0, c1);
  place(controls.target, t0, t1);
  if (flight.t >= flight.duration) {
    view.flight = null;
    view.onFlightLanded?.();
  }
}

/** Places the camera for this frame, by the view showing: dt the animation's step, step the real time passed (for moves by hand). */
export function updateCamera(dt: number, step: number): void {
  if (view.mode === 'driver') {
    view.flight = null;
    driverView(dt);
  } else if (walking()) {
    controls.enabled = false;
    walkView(step);
  } else {
    leaveWalk();
    controls.enabled = true;
    useFov(view.fov ?? BASE_FOV);
    updateFlight(dt);
    moveByKeys(step);
    controls.update();
  }
  view.skipRequested = false;
}

/** The overview's height (the camera's above the ground, as frameCamera places it). */
let overviewHeight = 150;
/** The eye's height in the first-person views (a steam loco's cab the highest): the weather's fog in full there and below. */
const FIRST_PERSON_HEIGHT = 4.5;
/** In rain and snow, how near the fog starts and where it's thick, seen from a first-person view. */
const WEATHER_FOG: Record<typeof weather, { near: number; far: number } | null> = {
  clear: null,
  dusk: null,
  rain: { near: 30, far: 220 },
  snow: { near: 15, far: 120 },
};

/**
 * Fog measured from the camera, so it starts beyond the far side of the ring however far
 * back the camera is (on a narrow portrait screen the overview backs off a long way). In rain
 * and snow, nearer: in full at a first-person view's height, as usual at the overview's, in
 * between by the camera's height above the ground.
 */
export function updateFog(): void {
  const fog = scene.fog as THREE.Fog;
  const back = camera.position.distanceTo(controls.target);
  const { fogBase } = scenery;
  fog.near = Math.max(fogBase.near, back + state.radius * 1.2);
  fog.far = Math.max(fogBase.far, fog.near + (fogBase.far - fogBase.near));
  const thick = WEATHER_FOG[weather];
  if (thick) {
    const p = camera.position;
    const k = THREE.MathUtils.clamp((p.y - scenery.groundHeight(p.x, p.z) - FIRST_PERSON_HEIGHT) / (overviewHeight - FIRST_PERSON_HEIGHT), 0, 1);
    fog.near = THREE.MathUtils.lerp(thick.near, fog.near, k);
    fog.far = THREE.MathUtils.lerp(thick.far, fog.far, k);
  }
  // Draw at least as far as the fog reaches, so nothing is cut off before it's fogged out
  const far = Math.max(820, fog.far * 1.3);
  if (Math.abs(camera.far - far) > 1) {
    camera.far = far;
    camera.updateProjectionMatrix();
  }
}

addEventListener('resize', () => {
  camera.aspect = viewWidth() / innerHeight;
  centreOnSafeArea();
  renderer.setSize(viewWidth(), innerHeight);
  if (!view.userMoved && !view.inStation) frameCamera();
}, { signal: moduleListeners.signal });

export function resetCamera(): void {
  view.flight = null;
  view.userMoved = false;
  view.fov = null;
  if (walking() && state.winner) {
    // Standing on the platform: back where the platform view stood, facing as it did
    const v = platformView(state.winner);
    camera.position.copy(v.pos);
    controls.target.copy(v.target);
    camera.lookAt(v.target);
    leaveWalk(); // (walking starts again from this facing)
  } else if (state.winner && !state.run) {
    // Someone is picked and the train is standing at their station: centre on it
    view.inStation = true;
    const v = stationView(state.winner);
    camera.position.copy(v.pos);
    controls.target.copy(v.target);
    controls.update();
  } else {
    view.inStation = false;
    frameCamera();
  }
}

/** Switches to another view; leaving the driver's, back to the overview (or the close-up, if the train is standing at someone's station). */
export function setCameraView(mode: CameraView): void {
  view.mode = mode;
  controls.enabled = mode !== 'driver';
  if (mode === 'driver') return;
  setCameraNear(CAMERA_NEAR);
  leaveDriverView();
  resetCamera();
}

/**
 * Skip one step of the animation (Escape). While the train is moving it
 * arrives on the spot, and the camera flight to the station then starts from
 * its beginning; pressing again while the camera is flying lands it.
 */
export function skipAnimation(): void {
  if (state.run) state.run.t = state.run.duration;
  else if (view.flight) view.skipRequested = true;
}
