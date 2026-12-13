import * as THREE from 'three';
import { consist, driverPose } from './trains/consist';
import { state } from './state';
import { camera, CAMERA_NEAR, controls, moduleListeners, renderer, REVERSED, scene, setCameraNear } from './scene';
import { loopNearest, loopOut } from './loop';
import { posAt } from './network';
import { stations } from './stations';
import { train, trainReversed } from './trains/train';
import { BASE_FOV, easeInOut, useFov, view, walking } from './cameraState';
import { held, insideSolid, keys, panelFocused } from './orbit';
import { PLATFORM_VIEW } from './closeUps';

// ---------------------------------------------------------------------------
// First-person views: riding in the driver's cab, and walking on the platform. Both look round
// by dragging and zoom by their field of view.
// ---------------------------------------------------------------------------

/** How far the driver's and the walker's field of view can narrow or widen. */
const FIRST_PERSON_FOV = [25, 100];
const clampFov = (fov: number) => THREE.MathUtils.clamp(fov, FIRST_PERSON_FOV[0], FIRST_PERSON_FOV[1]);

export const driver = {
  /**
   * How far the driver is leaning out of the side window: 0 seated, 1 head out. Eases
   * towards 1 while the train stands at a picked station, back to 0 when it moves.
   */
  lean: 0,
  /** A trip asked for while leaning out: it departs once the driver is facing forward again. */
  leanBackThen: null as (() => void) | null,
};
export const DRIVER_LEAN_TIME = 3; // seconds to lean out or back in

/** Left the driver's view: no one to lean back in, so a waiting trip goes now. */
export function leaveDriverView(): void {
  driver.lean = 0;
  const then = driver.leanBackThen;
  driver.leanBackThen = null;
  then?.();
}

/**
 * (driver's view) Looking round from the cab: turned and tilted from straight ahead, up to 60°
 * each way, by dragging or with Q/E and R/F held (as the other views turn and tilt); the field of
 * view widened or narrowed by scrolling or −/+; Home looks straight ahead again, as at first.
 */
const LOOK_LIMIT = Math.PI / 3;
let driverFov = BASE_FOV;
const widenBy = (k: number) => (driverFov = clampFov(driverFov * k));
/** (driver's view) Where it looks and how wide, to carry over a hot reload; null to look straight ahead (a respawn). */
export const driverLook = () => ({ ...look, fov: driverFov });
export function setDriverLook(v: ReturnType<typeof driverLook> | null): void {
  Object.assign(look, v ? { yaw: v.yaw, pitch: v.pitch } : { yaw: 0, pitch: 0 });
  if (v) driverFov = v.fov;
}
const look = { yaw: 0, pitch: 0 };
/** Leaning out at a station, the head's yaw (from straight ahead, out over the platform positive): looking back, angled a little out. */
const LEAN_BACK_YAW = Math.atan2(1.2 - 0.35, -25);
/**
 * How far the view can turn either way (negative: towards the front): 60° each way facing forwards;
 * leaning out at a station, looking back along the train is as far back as a head turns, and it
 * can turn forwards as far again the other side of straight out (mirrored about the side).
 */
const yawRange = () => {
  const [lo, hi] = [-LOOK_LIMIT * (1 - driver.lean) - driver.lean * 2 * (LEAN_BACK_YAW - Math.PI / 2), LOOK_LIMIT * (1 - driver.lean)];
  // (leaning out of the other side: mirrored)
  return leanSide > 0 ? [lo, hi] : [-hi, -lo];
};
/** Which side of the cab the driver leans out of (+1 its +z, −1 its −z): the platform's. */
let leanSide = 1;
const lookBy = (yaw: number, pitch: number) => {
  const [lo, hi] = yawRange();
  look.yaw = THREE.MathUtils.clamp(look.yaw + yaw, lo, hi);
  look.pitch = THREE.MathUtils.clamp(look.pitch + pitch, -LOOK_LIMIT, LOOK_LIMIT);
};
const LOOK_KEYS: Record<string, [number, number]> = { KeyQ: [-1, 0], KeyE: [1, 0], KeyR: [0, 1], KeyF: [0, -1] };
const lookHeld = new Set<string>();
addEventListener('keydown', (e) => {
  if (view.mode !== 'driver' || e.ctrlKey || e.metaKey || panelFocused()) return;
  if (e.code === 'Home') {
    Object.assign(look, { yaw: 0, pitch: 0 });
    driverFov = BASE_FOV;
  } else if (LOOK_KEYS[e.code]) lookHeld.add(e.code);
  else if (e.code === 'Equal' || e.code === 'NumpadAdd') widenBy(1 / 1.15);
  else if (e.code === 'Minus' || e.code === 'NumpadSubtract') widenBy(1.15);
}, { signal: moduleListeners.signal });
addEventListener('keyup', (e) => lookHeld.delete(e.code), { signal: moduleListeners.signal });
addEventListener('blur', () => lookHeld.clear(), { signal: moduleListeners.signal });
renderer.domElement.addEventListener('wheel', (e) => {
  const k = Math.exp(e.deltaY * 0.0015);
  if (view.mode === 'driver') widenBy(k);
  else if (walking()) walkFov = clampFov(walkFov * k);
}, { signal: moduleListeners.signal });
let dragFrom: { x: number; y: number } | null = null;
renderer.domElement.addEventListener('pointerdown', (e) => (view.mode === 'driver' || walking()) && (dragFrom = { x: e.clientX, y: e.clientY }), { signal: moduleListeners.signal });
addEventListener('pointerup', () => (dragFrom = null), { signal: moduleListeners.signal });
addEventListener('pointermove', (e) => {
  if (!dragFrom || !(view.mode === 'driver' || walking())) return;
  // (dragging the scene round, so what's under the pointer stays with it: a screen's height of
  // drag turns the view by its field of view)
  const perPixel = THREE.MathUtils.degToRad(camera.fov) / innerHeight;
  const [dx, dy] = [(e.clientX - dragFrom.x) * perPixel * (REVERSED ? -1 : 1), (e.clientY - dragFrom.y) * perPixel];
  if (view.mode === 'driver') lookBy(-dx, dy);
  else turnWalk(-dx, -dy);
  dragFrom = { x: e.clientX, y: e.clientY };
}, { signal: moduleListeners.signal });

/**
 * (platform view, at the station) Standing on the platform: looking round about the eye (dragging,
 * Q/E or ←/→ turn, R/F tilt), zooming (scrolling, +/− held: the field of view) and walking along the
 * ground, up and down with it (W/S or ↑/↓ ahead and back, A/D sideways; Shift faster, Alt slower),
 * not through walls nor the people waiting.
 */
const walk = { yaw: 0, pitch: 0, on: false };
/** Walking pace (m/s): Alt held, as at an amble; normally three times that, Shift held three times that again. */
const WALK_SPEED = 1.5;
const walkPace = () => WALK_SPEED * (keys.speed >= 3 ? 9 : keys.speed < 1 ? 1 : 3);
/** The eye's height above what's underfoot. */
const EYE = PLATFORM_VIEW.eye;
const downRay = new THREE.Raycaster();
downRay.camera = camera; // (sprites need it to be hit)
/**
 * The height of what's underfoot at (x, z): the highest surface (ground, ballast, platform, ramp;
 * the track walked over as if not there)
 * no more than a platform's height (and a bit) above `from`, so stepping up onto a platform from
 * the grass, but not onto a mast's top or a roof overhead.
 */
function underfoot(x: number, z: number, from: number): number | null {
  downRay.set(new THREE.Vector3(x, from + consist.platformHeight + 0.3, z), new THREE.Vector3(0, -1, 0));
  const moving = new Set<THREE.Object3D>();
  for (const c of train.cars) c.obj.traverse((o) => moving.add(o));
  /** Whether it's part of the track, walked over as if not there (see world.ts). */
  const trackPart = (o: THREE.Object3D | null): boolean => !!o && (o.userData.walkThrough || trackPart(o.parent));
  const hit = downRay
    .intersectObjects(scene.children, true)
    .find((h) => h.object.visible && !moving.has(h.object) && !trackPart(h.object) && !(h.object instanceof THREE.Sprite || h.object instanceof THREE.Points || h.object instanceof THREE.Line));
  return hit ? hit.point.y : null;
}
function turnWalk(yaw: number, pitch: number): void {
  walk.yaw += yaw;
  walk.pitch = THREE.MathUtils.clamp(walk.pitch - pitch, -1.2, 1.2);
}
/**
 * Steps the eye by (ahead, side) metres along the ground, facing walk.yaw, unless that's into
 * something solid (starting beside one, as close to the train as the platform view stands, it can
 * still step away). Meeting it at a slant, it slides along it instead: the step turned by the least
 * angle that's clear, shortened to its share that way (cos of that angle), turning by less than
 * SLIDE_TURN; so meeting it within 90° − SLIDE_TURN of head-on, it stops.
 */
const SLIDE_TURN = Math.PI / 3;
function stepWalk(ahead: number, side: number): void {
  if (!ahead && !side) return;
  const [c, s] = [Math.cos(walk.yaw), Math.sin(walk.yaw)];
  const [dx, dz] = [c * ahead - s * side, s * ahead + c * side];
  const blocked = (p: THREE.Vector3) => insideSolid(p) || nearFigure(p);
  const from = camera.position;
  /** The step turned by a, shortened to its share that way. */
  const turned = (a: number) => {
    const [ca, sa] = [Math.cos(a), Math.sin(a)];
    return from.clone().add(new THREE.Vector3(dx * ca - dz * sa, 0, dx * sa + dz * ca).multiplyScalar(ca));
  };
  let to: THREE.Vector3 | null = blocked(from) ? turned(0) : null;
  const STEPS = 30;
  for (let i = 0; !to && i < STEPS; i++)
    for (const a of i ? [(i * SLIDE_TURN) / STEPS, (-i * SLIDE_TURN) / STEPS] : [0])
      if (!to && !blocked(turned(a))) to = turned(a);
  if (!to) return;
  // (up or down with what's underfoot: platform, ramp, ground)
  const floor = underfoot(to.x, to.z, from.y - EYE);
  if (floor !== null) to.y = floor + EYE;
  if (!blocked(to) || blocked(from)) from.copy(to);
}
/** Whether a point is within arm's reach of a waiting figure (where it stands on its platform). */
const figurePoint = new THREE.Vector3();
function nearFigure(p: THREE.Vector3): boolean {
  return stations.some((st) => st.group.visible && st.figure.getWorldPosition(figurePoint) && Math.hypot(p.x - figurePoint.x, p.z - figurePoint.z) < 0.6);
}
/** Its field of view, narrowed or widened by scrolling or +/− (back to the usual on leaving). */
let walkFov = BASE_FOV;
/** (dev: ?camera=) Sets the platform view's field of view. */
export function setWalkFov(fov: number): void {
  walkFov = clampFov(fov);
}
/** Places the camera for standing on the platform, starting from how it faces on arriving. */
export function walkView(dt: number): void {
  // (near plane close in, as in the driver's view: the train stands just beside the platform)
  setCameraNear(0.25);
  if (!walk.on) {
    const d = camera.getWorldDirection(new THREE.Vector3());
    Object.assign(walk, { yaw: Math.atan2(d.z, d.x), pitch: Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)), on: true });
  }
  const move = { ahead: 0, side: 0, turn: 0, tilt: 0, zoom: 0 };
  // (←/→ turn here, A/D still step sideways)
  for (const [code, [k, sign]] of held) {
    if (code === 'ArrowLeft' || code === 'ArrowRight') move.turn -= sign;
    else if (k in move) move[k as keyof typeof move] += sign;
  }
  const rate = dt * keys.speed;
  turnWalk(-move.turn * 1.2 * rate, -move.tilt * 0.8 * rate);
  stepWalk(move.ahead * walkPace() * dt, move.side * walkPace() * dt);
  walkFov = clampFov(walkFov * Math.exp(move.zoom * 1.5 * rate));
  useFov(walkFov);
  const d = new THREE.Vector3(Math.cos(walk.pitch) * Math.cos(walk.yaw), Math.sin(walk.pitch), Math.cos(walk.pitch) * Math.sin(walk.yaw));
  // (the focus a little ahead, for the flight back out when the train leaves)
  controls.target.copy(camera.position).addScaledVector(d, 10);
  camera.lookAt(controls.target);
}
/** No longer standing on the platform: next time, start from however the camera then faces. */
export function leaveWalk(): void {
  if (!walk.on) return;
  walk.on = false;
  walkFov = BASE_FOV;
  setCameraNear(CAMERA_NEAR);
}

/**
 * Driver's view: just ahead of the front vehicle's nose at eye height (on a steam loco, in
 * the cab's right front window), looking down the track; at a picked station, leaning out
 * of the side window to look back along the platform.
 */
export function driverView(dt: number): void {
  // (driven from the back: the last car's back, its frame turned round)
  const back = trainReversed();
  const front = back ? train.cars.at(-1) : train.cars[0];
  if (!front) return;
  const out = state.winner && !state.run && !driver.leanBackThen;
  const leanWas = driver.lean;
  driver.lean = THREE.MathUtils.clamp(driver.lean + (out ? dt : -dt) / DRIVER_LEAN_TIME, 0, 1);
  // (leaning back in, the look comes round with the head: straight ahead once facing forwards)
  if (driver.lean < leanWas) {
    const k = driver.lean / leanWas;
    Object.assign(look, { yaw: look.yaw * k, pitch: look.pitch * k });
  }
  if (driver.leanBackThen && driver.lean === 0) {
    const then = driver.leanBackThen;
    driver.leanBackThen = null;
    then();
  }
  const k = easeInOut(driver.lean);
  const frame = back ? front.obj.matrixWorld.clone().multiply(new THREE.Matrix4().makeRotationY(Math.PI)) : front.obj.matrixWorld;
  // (the platform's side: towards the loop's middle on the train's track, away from it on the
  // outer one; from whichever cab is driven, so changing direction at a station leans out of the
  // other cab on the same side as the platform. Which track it's on is the route's, not how far it
  // is from the loop: the lead-in strays from the loop's circle behind the points. On a junction's
  // piece, between the tracks, it stays as it was)
  const onTrack = posAt(state.s);
  if (onTrack.on !== 'piece') {
    const at = new THREE.Vector3().setFromMatrixPosition(frame);
    const side = new THREE.Vector3(0, 0, 1).transformDirection(frame);
    const [ox, oz] = loopOut(loopNearest(at.x, at.z).d);
    const inward = -(ox * side.x + oz * side.z);
    leanSide = Math.sign(inward) * (onTrack.track === 2 ? -1 : 1) || 1;
  }
  // Near plane close in, so a steam cab's boiler and the train's side beside a leaning head aren't
  // sliced; closer still as the view widens, so the cab's side just beside the eye (0.2 m off, say)
  // isn't sliced off in the frame's corners (but no closer than it needs: the depth buffer's
  // precision in the distance goes with it)
  {
    const corner = Math.atan(Math.tan(THREE.MathUtils.degToRad(driverFov) / 2) * Math.hypot(1, camera.aspect));
    setCameraNear(Math.min(0.25, 0.2 / Math.tan(corner)));
  }
  // Leaning out (on the platform's side, leanSide): the head swings out, facing sideways, round
  // to the side window, so it rounds the cab's corner rather than passing through its wall, then turns
  // on the spot to look back. The downward tilt blends over the whole move.
  // (driven from the back: measured from the last car's back instead)
  const pose = driverPose();
  const shift = back && front.localBox ? -consist.leadLength / 2 - front.localBox.min.x : 0;
  const [x0, xLean, { z0, zOut, eye }] = [pose.x0 + shift, pose.xLean + shift, pose];
  const swing = (Math.PI / 2) * Math.min(1, k / 0.5);
  // (from the seat out sideways first, then back along the side to the window: a quarter ellipse)
  const pos = new THREE.Vector3(xLean + (x0 - xLean) * Math.cos(swing), eye, leanSide * (z0 + (zOut - z0) * Math.sin(swing)));
  const yaw = leanSide * (k <= 0.5 ? swing : THREE.MathUtils.lerp(Math.PI / 2, LEAN_BACK_YAW, (k - 0.5) / 0.5));
  const pitch = THREE.MathUtils.lerp(Math.atan2(-1.2, 30), Math.atan2(-1.0, 25), k);
  for (const code of lookHeld) lookBy(LOOK_KEYS[code][0] * 1.2 * dt, LOOK_KEYS[code][1] * 1.2 * dt);
  lookBy(0, 0); // (kept in range as the head leans out or back)
  useFov(driverFov);
  const [yawL, pitchL] = [yaw + look.yaw, pitch + look.pitch];
  const lookAt = pos.clone().add(new THREE.Vector3(Math.cos(pitchL) * Math.cos(yawL), Math.sin(pitchL), Math.cos(pitchL) * Math.sin(yawL)).multiplyScalar(10));
  camera.position.copy(pos).applyMatrix4(frame);
  camera.lookAt(lookAt.applyMatrix4(frame));
}
