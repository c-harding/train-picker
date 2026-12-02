import * as THREE from 'three';
import { mod, TAU } from './util';
import { consist, driverPose } from './trains/consist';
import { TRAIN_WIDTH } from './trains/kit/parts';
import { state, type Station } from './state';
import { OUTER_PLATFORM_EDGE, PLATFORM_INNER, PLATFORM_OUTER, runTrack, TRACK_SPACING } from './layout';
import { camera, CAMERA_NEAR, controls, moduleListeners, pointerNdc, renderer, REVERSED, scene, setCameraNear, viewWidth } from './scene';
import { loopLength, loopNearest, loopOut, loopPoint, loopRadius } from './loop';
import { BOARD, BUILDING, homeStation, signCentreY, signHeight, stations, WINDOW } from './stations';
import { train, trainReversed } from './trains/train';

/** Ground height lookup for the current layout, and the smooth surface the focus follows (set by buildWorld). */
let groundHeight: (x: number, z: number) => number = () => 0;
let focusHeight: (x: number) => number = () => 0;
export function setGroundHeight(ground: typeof groundHeight, focus: typeof focusHeight): void {
  groundHeight = ground;
  focusHeight = focus;
}
const CAMERA_CLEARANCE = 2.46;

/**
 * Keep the focus point on the hill's smooth surface within reach of the layout (the tunnel included), and the
 * camera above the terrain. Each correction moves camera and focus together, so the view slides
 * rather than turns.
 */
/** How far from the ring's centre the focus may go: the layout, the tunnel included, and a margin. */
const focusReach = () => Math.max(state.radius * 2, ...fitPoints.map((f) => Math.hypot(f.x, f.z))) + 20.5;

function clampCamera(): void {
  const t = controls.target;
  const p = camera.position;
  const was = t.clone();
  const maxR = focusReach();
  const r = Math.hypot(t.x, t.z);
  if (r > maxR) t.multiplyScalar(maxR / r);
  t.y = focusHeight(t.x); // (smooth: the ground itself steps at the cutting's sides and the portal wall)
  p.add(t.clone().sub(was));
  const lift = groundHeight(p.x, p.z) + CAMERA_CLEARANCE - p.y;
  if (lift > 0) {
    p.y += lift;
    t.y += lift;
  }
  // Manual moves only, not flights or the driver's view
  if (!flight && cameraView !== 'driver') keepCameraOutside();
}

/** Trees, as upright cylinders (set by makeForest): position, radius and top. */
type TreeCollider = { x: number; z: number; r: number; top: number };
/** The trees, bucketed by TREE_CELL-sized squares of ground so a check looks at only a handful. */
export let treeGrid = new Map<string, TreeCollider[]>();
export function setTreeGrid(v: typeof treeGrid): void {
  treeGrid = v;
}
export const TREE_CELL = 10;
/**
 * How far the camera keeps from solid things: beyond the near plane's reach to the view's
 * corners, else a wall just in front would be clipped away.
 */
function cameraGap(): number {
  const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  return camera.near * Math.sqrt(1 + t * t * (1 + camera.aspect * camera.aspect)) + 0.15;
}
const colliderPoint = new THREE.Vector3();

/** Whether a point is within cameraGap() of a train car, station building or tree. */
export function insideSolid(p: THREE.Vector3): boolean {
  const g = cameraGap();
  const cx = Math.floor(p.x / TREE_CELL);
  const cz = Math.floor(p.z / TREE_CELL);
  for (let i = -1; i <= 1; i++) {
    for (let j = -1; j <= 1; j++) {
      for (const t of treeGrid.get(`${cx + i},${cz + j}`) ?? []) {
        if (p.y < t.top + g && (p.x - t.x) ** 2 + (p.z - t.z) ** 2 < (t.r + g) ** 2) return true;
      }
    }
  }
  for (const c of train.cars) {
    if (!c.localBox) continue;
    c.obj.worldToLocal(colliderPoint.copy(p));
    if (c.localBox.distanceToPoint(colliderPoint) < g) return true;
  }
  const { w, h, d, z } = BUILDING;
  for (const st of [...stations, ...(homeStation ? [homeStation] : [])]) {
    if (!st.group.visible) continue;
    st.group.worldToLocal(colliderPoint.copy(p));
    const q = colliderPoint;
    if (Math.abs(q.x) < w / 2 + 0.3 + g && q.y < h + d / 2 + 0.5 + g && Math.abs(q.z - z) < d / 2 + 0.3 + g) return true;
  }
  return false;
}

/**
 * If the camera has gone into something solid, back it straight out away from its
 * focus (as zooming out would) until it's clear.
 */
function keepCameraOutside(): void {
  const p = camera.position;
  if (!insideSolid(p)) return;
  const dir = p.clone().sub(controls.target);
  const dist = dir.length();
  if (dist < 1e-6) return;
  dir.divideScalar(dist);
  const probe = new THREE.Vector3();
  for (let step = 0.2; dist + step <= controls.maxDistance; step += 0.2) {
    probe.copy(controls.target).addScaledVector(dir, dist + step);
    if (!insideSolid(probe)) {
      p.copy(probe);
      return;
    }
  }
}
controls.addEventListener('change', clampCamera);
controls.maxDistance = 246;

/**
 * Keyboard moves, while keys are held and the panel doesn't have focus: W/S or ↑/↓ forward and
 * back across the ground, A/D or ←/→ sideways, Q/E turn left and right about the focus, R/F tilt
 * up and down, +/− zoom, Shift faster, Alt slower, Home back to the overview.
 */
const KEYS: Record<string, [keyof typeof keyMove, number]> = {
  KeyW: ['ahead', 1], ArrowUp: ['ahead', 1], KeyS: ['ahead', -1], ArrowDown: ['ahead', -1],
  KeyD: ['side', 1], ArrowRight: ['side', 1], KeyA: ['side', -1], ArrowLeft: ['side', -1],
  KeyQ: ['turn', 1], KeyE: ['turn', -1], KeyR: ['tilt', 1], KeyF: ['tilt', -1],
  Equal: ['zoom', -1], NumpadAdd: ['zoom', -1], Minus: ['zoom', 1], NumpadSubtract: ['zoom', 1],
};
const keyMove = { ahead: 0, side: 0, turn: 0, tilt: 0, zoom: 0 };
const held = new Map<string, [keyof typeof keyMove, number]>();
/** How fast, by the modifier keys held: Shift faster, Alt slower. */
let speed = 1;
const speedOf = (e: KeyboardEvent) => (e.shiftKey ? 3 : 1) * (e.altKey ? 0.25 : 1);
const panelFocused = () => !!document.activeElement?.closest('.hud');
addEventListener('keydown', (e) => {
  speed = speedOf(e);
  if (e.ctrlKey || e.metaKey || panelFocused() || cameraView === 'driver') return;
  if (e.code === 'Home') return resetCamera();
  const k = KEYS[e.code];
  if (!k) return;
  e.preventDefault();
  held.set(e.code, k);
  userMovedCamera = true;
  flight = null;
}, { signal: moduleListeners.signal });
addEventListener('keyup', (e) => {
  speed = speedOf(e);
  held.delete(e.code);
}, { signal: moduleListeners.signal });
addEventListener('blur', () => held.clear(), { signal: moduleListeners.signal });
addEventListener('focusin', () => panelFocused() && held.clear(), { signal: moduleListeners.signal });

/** Move the view by the held keys, over dt seconds; speeds scale with how far back the camera is. */
export function moveByKeys(dt: number): void {
  if (!held.size) return;
  for (const k of Object.keys(keyMove) as (keyof typeof keyMove)[]) keyMove[k] = 0;
  for (const [k, sign] of held.values()) keyMove[k] += sign;
  const rate = dt * speed;
  const t = controls.target;
  const offset = camera.position.clone().sub(t);
  const dist = offset.length();
  // Across the ground: ahead is where the camera faces, flattened
  const ahead = new THREE.Vector3(-offset.x, 0, -offset.z).normalize();
  const right = new THREE.Vector3(-ahead.z, 0, ahead.x);
  const step = ahead.multiplyScalar(keyMove.ahead).addScaledVector(right, keyMove.side).multiplyScalar(dist * 0.5 * rate);
  t.add(step);
  offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), keyMove.turn * 1.2 * rate);
  const sph = new THREE.Spherical().setFromVector3(offset);
  sph.phi = THREE.MathUtils.clamp(sph.phi + keyMove.tilt * 0.8 * rate, controls.minPolarAngle + 0.01, controls.maxPolarAngle);
  sph.radius = THREE.MathUtils.clamp(sph.radius * Math.exp(keyMove.zoom * 1.5 * rate), controls.minDistance, controls.maxDistance);
  camera.position.copy(t).add(offset.setFromSpherical(sph));
}

/**
 * Scrolling zooms about whatever fixed thing is under the cursor (ground, platform, building: not
 * the train), so it stays exactly where it is on screen: camera and focus are scaled about it,
 * then the focus slides along the line of sight back onto its surface, which changes nothing seen.
 * At a limit it stops, rather than being corrected afterwards (which would move the view).
 */
const zoomRay = new THREE.Raycaster();
zoomRay.camera = camera;
renderer.domElement.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (cameraView === 'driver') return widenBy(Math.exp(e.deltaY * 0.0015));
  if (walking()) return void (walkFov = THREE.MathUtils.clamp(walkFov * Math.exp(e.deltaY * 0.0015), DRIVER_FOV[0], DRIVER_FOV[1]));
  zoomRay.setFromCamera(pointerNdc(e), camera);
  const moving = new Set<THREE.Object3D>();
  for (const c of train.cars) c.obj.traverse((o) => moving.add(o));
  // (fixed, solid things only: not the train, the signs, falling snow (points) or rain (lines))
  const hit = zoomRay
    .intersectObjects(scene.children, true)
    .find((h) => h.object.visible && !moving.has(h.object) && !(h.object instanceof THREE.Sprite || h.object instanceof THREE.Points || h.object instanceof THREE.Line));
  // (over the sky: the point that far along the line of sight as the focus is)
  const about = hit?.point ?? zoomRay.ray.at(camera.position.distanceTo(controls.target), new THREE.Vector3());
  const t = controls.target;
  const p = camera.position;
  const look = t.clone().sub(p).normalize();
  /** Camera and focus after scaling by k about the point, if that keeps within every limit. */
  const zoomed = (k: number) => {
    const cam = about.clone().add(p.clone().sub(about).multiplyScalar(k));
    if (cam.y < groundHeight(cam.x, cam.z) + CAMERA_CLEARANCE || look.y > -1e-3) return null;
    // the focus: where the line of sight meets its surface (a few steps, as its height depends on x)
    let d = p.distanceTo(t) * k;
    for (let i = 0; i < 4; i++) d = (focusHeight(cam.x + look.x * d) - cam.y) / look.y;
    const focus = cam.clone().addScaledVector(look, d);
    const ok = d >= controls.minDistance && d <= controls.maxDistance && Math.hypot(focus.x, focus.z) <= focusReach();
    return ok ? { cam, focus } : null;
  };
  // (a wheel's lines or pages count as about 40 or 800 pixels)
  const pixels = e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1);
  // As far as asked, else as far as the limits allow
  let [lo, hi] = [1, Math.exp(pixels * 0.002)];
  if (!zoomed(hi)) {
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      if (zoomed(mid)) lo = mid;
      else hi = mid;
    }
    hi = lo;
  }
  const next = zoomed(hi);
  if (!next) return;
  p.copy(next.cam);
  t.copy(next.focus);
  userMovedCamera = true;
  flight = null;
  controls.update();
}, { passive: false, signal: moduleListeners.signal });

/** Points that must be on screen in the default view (set by buildWorld). */
let fitPoints: THREE.Vector3[] = [];
export function setFitPoints(v: typeof fitPoints): void {
  fitPoints = v;
}
/**
 * Viewing direction for the default shot: about 33° above the ground, swung 20°
 * round to the right of straight-on, so the lead-in runs diagonally from the
 * tunnel at the back left and the junction sits towards the right. (?reverse: from the far side, in
 * the picture shown mirrored, the layout seen as if mirrored front to back: the tunnel at the front left.)
 */
const VIEW_AZIMUTH = THREE.MathUtils.degToRad(20);
const VIEW_DIR = new THREE.Vector3(2.1 * Math.sin(VIEW_AZIMUTH), 1.35, 2.1 * Math.cos(VIEW_AZIMUTH) * (REVERSED ? -1 : 1)).normalize();
export let userMovedCamera = false;
export function setUserMovedCamera(v: typeof userMovedCamera): void {
  userMovedCamera = v;
}
controls.addEventListener('start', () => {
  userMovedCamera = true;
  flight = null; // grabbing the view cancels any camera flight
});

/**
 * The screen's safe area (clear of notches and rounded corners), as insets in pixels, read
 * from env(safe-area-inset-*) via a probe element. The scene is placed to fit within it.
 */
const safeProbe = document.createElement('div');
safeProbe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
document.body.append(safeProbe);
moduleListeners.signal.addEventListener('abort', () => safeProbe.remove()); // (hot reload: the next version adds its own)
export function safeInsets(): { l: number; r: number; t: number; b: number } {
  const cs = getComputedStyle(safeProbe);
  const [l, r] = [parseFloat(cs.paddingLeft) || 0, parseFloat(cs.paddingRight) || 0];
  // (?reverse: the picture's shown mirrored, so its left is the screen's right)
  return { l: REVERSED ? r : l, r: REVERSED ? l : r, t: parseFloat(cs.paddingTop) || 0, b: parseFloat(cs.paddingBottom) || 0 };
}
/** Centre the camera's view on the safe area: its middle is where the camera looks. */
function centreOnSafeArea(): void {
  const { l, r, t, b } = safeInsets();
  const w = viewWidth();
  const h = innerHeight;
  if (!l && !r && !t && !b) camera.clearViewOffset();
  else camera.setViewOffset(w + Math.abs(l - r), h + Math.abs(t - b), r > l ? r - l : 0, b > t ? b - t : 0, w, h);
  camera.updateProjectionMatrix();
}
/** Whether a projected point (normalised device coordinates) lies in the safe area, within the given fraction of it. */
function inSafeArea(p: THREE.Vector3, margin: number): boolean {
  const { l, r, t, b } = safeInsets();
  const x0 = -1 + (2 * l) / viewWidth();
  const x1 = 1 - (2 * r) / viewWidth();
  const y0 = -1 + (2 * b) / innerHeight;
  const y1 = 1 - (2 * t) / innerHeight;
  const sx = ((x1 - x0) / 2) * (1 - margin);
  const sy = ((y1 - y0) / 2) * (1 - margin);
  return p.z < 1 && p.x >= x0 + sx && p.x <= x1 - sx && p.y >= y0 + sy && p.y <= y1 - sy;
}

export function frameCamera(fly = false): void {
  centreOnSafeArea();
  const hi = overviewDistance();
  controls.maxDistance = Math.max(246, hi * 1.5);
  const pos = VIEW_DIR.clone().multiplyScalar(hi);
  const target = new THREE.Vector3(0, 0, 0);
  if (fly) return flyCamera(pos, target);
  controls.target.copy(target);
  camera.position.copy(pos);
  controls.update();
}

/** How far back the overview stands: just far enough that the whole layout fits (fitPoints). */
export function overviewDistance(): number {
  const savedPos = camera.position.clone();
  // No far limit while searching: a tall narrow screen needs the camera further back than the
  // far plane reaches until updateFog moves it out
  const savedFar = camera.far;
  camera.far = 1e6;
  camera.updateProjectionMatrix();
  const corners = fitPoints;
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
  let lo = 2.05;
  let hi = 2.05;
  while (!fits(hi) && hi < 10250) hi *= 2;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) hi = mid;
    else lo = mid;
  }
  // fits() moved the camera while searching; put it back
  camera.far = savedFar;
  camera.updateProjectionMatrix();
  camera.position.copy(savedPos);
  camera.lookAt(controls.target);
  camera.updateMatrixWorld();
  return hi;
}

// ---------------------------------------------------------------------------
// Camera flights
// ---------------------------------------------------------------------------

interface Flight {
  fromPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toPos: THREE.Vector3;
  toTarget: THREE.Vector3;
  t: number;
  duration: number;
}
export let flight: Flight | null = null;
export function setFlight(v: typeof flight): void {
  flight = v;
}
/** Called once when a camera flight lands (used by the recording). */
let onFlightLanded: (() => void) | null = null;
export function setOnFlightLanded(v: typeof onFlightLanded): void {
  onFlightLanded = v;
}
/** True while showing (or flying to) a station close-up; departure flies back out. */
export let inStationView = false;
export function setInStationView(v: typeof inStationView): void {
  inStationView = v;
}

const easeInOut = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2);

export function flyCamera(toPos: THREE.Vector3, toTarget: THREE.Vector3, duration = 2): void {
  flight = {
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
export function updateFlight(dt: number): void {
  if (!flight) return;
  flight.t += dt;
  if (skipRequested) flight.t = flight.duration;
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
    flight = null;
    onFlightLanded?.();
  }
}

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
  for (let deg = STATION_VIEW_LOWEST; deg <= 60; deg += 1) {
    const e = THREE.MathUtils.degToRad(deg);
    const dir = u.clone().multiplyScalar(Math.cos(e)).setY(Math.sin(e));
    const dist = fitDistance(dir);
    const pos = target.clone().addScaledVector(dir, dist);
    if (nameShows(-AIM_IN + dist * Math.cos(e), pos.y) || deg === 60) return { pos, target };
  }
  return { pos: target.clone(), target }; // unreachable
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

/**
 * How far the driver is leaning out of the side window: 0 seated, 1 head out. Eases
 * towards 1 while the train stands at a picked station, back to 0 when it moves.
 */
export let driverLean = 0;
export function setDriverLean(v: typeof driverLean): void {
  driverLean = v;
}
export const DRIVER_LEAN_TIME = 3; // seconds to lean out or back in
/** A trip asked for while leaning out: it departs once the driver is facing forward again. */
export let leanBackThen: (() => void) | null = null;
export function setLeanBackThen(v: typeof leanBackThen): void {
  leanBackThen = v;
}

/**
 * Driver's view: just ahead of the front vehicle's nose at eye height (on a steam loco, in
 * the cab's right front window), looking down the track; at a picked station, leaning out
 * of the side window to look back along the platform.
 */
/**
 * (driver's view) Looking round from the cab: turned and tilted from straight ahead, up to 60°
 * each way, by dragging or with Q/E and R/F held (as the other views turn and tilt); the field of
 * view widened or narrowed by scrolling or −/+; Home looks straight ahead again, as at first.
 */
const LOOK_LIMIT = Math.PI / 3;
/** The other views' field of view (the driver's starts the same), and how far the driver's can narrow or widen. */
export const BASE_FOV = camera.fov;
const DRIVER_FOV = [25, 100];
let driverFov = BASE_FOV;
const widenBy = (k: number) => (driverFov = THREE.MathUtils.clamp(driverFov * k, DRIVER_FOV[0], DRIVER_FOV[1]));
/** (driver's view) Where it looks and how wide, to carry over a hot reload; null to look straight ahead (a respawn). */
export const driverLook = () => ({ ...look, fov: driverFov });
export function setDriverLook(v: ReturnType<typeof driverLook> | null): void {
  Object.assign(look, v ? { yaw: v.yaw, pitch: v.pitch } : { yaw: 0, pitch: 0 });
  if (v) driverFov = v.fov;
}
/** Sets the camera's field of view, if it isn't already. */
export function useFov(fov: number): void {
  if (camera.fov === fov) return;
  camera.fov = fov;
  camera.updateProjectionMatrix();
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
  const [lo, hi] = [-LOOK_LIMIT * (1 - driverLean) - driverLean * 2 * (LEAN_BACK_YAW - Math.PI / 2), LOOK_LIMIT * (1 - driverLean)];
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
  if (cameraView !== 'driver' || e.ctrlKey || e.metaKey || panelFocused()) return;
  if (e.code === 'Home') {
    Object.assign(look, { yaw: 0, pitch: 0 });
    driverFov = BASE_FOV;
  } else if (LOOK_KEYS[e.code]) lookHeld.add(e.code);
  else if (e.code === 'Equal' || e.code === 'NumpadAdd') widenBy(1 / 1.15);
  else if (e.code === 'Minus' || e.code === 'NumpadSubtract') widenBy(1.15);
}, { signal: moduleListeners.signal });
addEventListener('keyup', (e) => lookHeld.delete(e.code), { signal: moduleListeners.signal });
addEventListener('blur', () => lookHeld.clear(), { signal: moduleListeners.signal });
let dragFrom: { x: number; y: number } | null = null;
renderer.domElement.addEventListener('pointerdown', (e) => (cameraView === 'driver' || walking()) && (dragFrom = { x: e.clientX, y: e.clientY }), { signal: moduleListeners.signal });
addEventListener('pointerup', () => (dragFrom = null), { signal: moduleListeners.signal });
addEventListener('pointermove', (e) => {
  if (!dragFrom || !(cameraView === 'driver' || walking())) return;
  // (dragging the scene round, so what's under the pointer stays with it: a screen's height of
  // drag turns the view by its field of view)
  const perPixel = THREE.MathUtils.degToRad(camera.fov) / innerHeight;
  const [dx, dy] = [(e.clientX - dragFrom.x) * perPixel * (REVERSED ? -1 : 1), (e.clientY - dragFrom.y) * perPixel];
  if (cameraView === 'driver') lookBy(-dx, dy);
  else turnWalk(-dx, -dy);
  dragFrom = { x: e.clientX, y: e.clientY };
}, { signal: moduleListeners.signal });

/**
 * (platform view, at the station) Standing on the platform: looking round about the eye (dragging,
 * Q/E or ←/→ turn, R/F tilt), zooming (scrolling, +/− held: the field of view) and walking along the
 * ground, up and down with it (W/S or ↑/↓ ahead and back, A/D sideways; Shift faster, Alt slower),
 * not through walls nor the people waiting.
 */
export const walking = () => cameraView === 'platform' && inStationView && !flight;
const walk = { yaw: 0, pitch: 0, on: false };
/** Walking pace (m/s): Alt held, as at an amble; normally three times that, Shift held three times that again. */
const WALK_SPEED = 1.5;
const walkPace = () => WALK_SPEED * (speed >= 3 ? 9 : speed < 1 ? 1 : 3);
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
  const rate = dt * speed;
  turnWalk(-move.turn * 1.2 * rate, -move.tilt * 0.8 * rate);
  stepWalk(move.ahead * walkPace() * dt, move.side * walkPace() * dt);
  walkFov = THREE.MathUtils.clamp(walkFov * Math.exp(move.zoom * 1.5 * rate), DRIVER_FOV[0], DRIVER_FOV[1]);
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

export function driverView(dt: number): void {
  // (driven from the back: the last car's back, its frame turned round)
  const back = trainReversed();
  const front = back ? train.cars.at(-1) : train.cars[0];
  if (!front) return;
  const out = state.winner && !state.run && !leanBackThen;
  const leanWas = driverLean;
  driverLean = THREE.MathUtils.clamp(driverLean + (out ? dt : -dt) / DRIVER_LEAN_TIME, 0, 1);
  // (leaning back in, the look comes round with the head: straight ahead once facing forwards)
  if (driverLean < leanWas) {
    const k = driverLean / leanWas;
    Object.assign(look, { yaw: look.yaw * k, pitch: look.pitch * k });
  }
  if (leanBackThen && driverLean === 0) {
    const then = leanBackThen;
    leanBackThen = null;
    then();
  }
  const k = easeInOut(driverLean);
  const frame = back ? front.obj.matrixWorld.clone().multiply(new THREE.Matrix4().makeRotationY(Math.PI)) : front.obj.matrixWorld;
  // (the platform's side: towards the loop's middle on the train's track, away from it on the
  // outer one; from whichever cab is driven, so changing direction at a station leans out of the
  // other cab on the same side as the platform)
  {
    const at = new THREE.Vector3().setFromMatrixPosition(frame);
    const side = new THREE.Vector3(0, 0, 1).transformDirection(frame);
    const near = loopNearest(at.x, at.z);
    const [ox, oz] = loopOut(near.d);
    const inward = -(ox * side.x + oz * side.z);
    const onOuter = near.o > TRACK_SPACING / 2;
    leanSide = Math.sign(inward) * (onOuter ? -1 : 1) || 1;
  }
  // Near plane close in, so a steam cab's boiler and the train's side beside a leaning head aren't sliced
  setCameraNear(0.25);
  // Leaning out (on the platform's side, leanSide): the head swings out on a circle facing
  // sideways, so it rounds the cab's corner rather than passing through its wall, then turns
  // on the spot to look back. The downward tilt blends over the whole move.
  const { x0, z0, r, eye } = back && front.localBox ? { ...driverPose(), x0: driverPose().x0 - consist.leadLength / 2 - front.localBox.min.x } : driverPose();
  const swing = (Math.PI / 2) * Math.min(1, k / 0.5);
  const pos = new THREE.Vector3(x0 - r + r * Math.cos(swing), eye, leanSide * (z0 + r * Math.sin(swing)));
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

/** The fog's distances for the current ring, before allowing for how far back the camera is. */
export let fogBase = { near: 102.5, far: 266.5 };
export function setFogBase(v: typeof fogBase): void {
  fogBase = v;
}
/**
 * Fog measured from the camera, so it starts beyond the far side of the ring however far
 * back the camera is (on a narrow portrait screen the overview backs off a long way).
 */
export function updateFog(): void {
  const fog = scene.fog as THREE.Fog;
  const back = camera.position.distanceTo(controls.target);
  fog.near = Math.max(fogBase.near, back + state.radius * 1.2);
  fog.far = Math.max(fogBase.far, fog.near + (fogBase.far - fogBase.near));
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
  if (!userMovedCamera && !inStationView) frameCamera();
}, { signal: moduleListeners.signal });

export function resetCamera(): void {
  flight = null;
  userMovedCamera = false;
  if (walking() && state.winner) {
    // Standing on the platform: back where the platform view stood, facing as it did
    const view = platformView(state.winner);
    camera.position.copy(view.pos);
    controls.target.copy(view.target);
    camera.lookAt(view.target);
    leaveWalk(); // (walking starts again from this facing)
  } else if (state.winner && !state.run) {
    // Someone is picked and the train is standing at their station: centre on it
    inStationView = true;
    const view = stationView(state.winner);
    camera.position.copy(view.pos);
    controls.target.copy(view.target);
    controls.update();
  } else {
    inStationView = false;
    frameCamera();
  }
}
/**
 * Camera view (?view=): 'aerial' (the overview, flying in to a close-up on arrival),
 * 'platform' (down on the picked station's platform for the arrival: see platformView)
 * or 'driver' (riding just in front of the driver's window, facing forward).
 */
type CameraView = 'aerial' | 'platform' | 'driver';
export const parseCameraView = (v: string | null): CameraView => (v === 'platform' || v === 'driver' ? v : 'aerial');
export let cameraView: CameraView = parseCameraView(new URLSearchParams(location.search).get('view'));
export function setCameraView(v: typeof cameraView): void {
  cameraView = v;
}

/**
 * Skip one step of the animation (Escape). While the train is moving it
 * arrives on the spot, and the camera flight to the station then starts from
 * its beginning; pressing again while the camera is flying lands it.
 */
let skipRequested = false;
export function setSkipRequested(v: typeof skipRequested): void {
  skipRequested = v;
}
export function skipAnimation(): void {
  if (state.run) state.run.t = state.run.duration;
  else if (flight) skipRequested = true;
}
