import * as THREE from 'three';
import { camera, controls, moduleListeners, pointerNdc, renderer, scene } from './scene';
import { state } from './state';
import { homeStation, BUILDING, stations } from './stations';
import { train } from './trains/train';
import { scenery, TREE_CELL, view, walking } from './cameraState';
import { resetCamera } from './camera';

// ---------------------------------------------------------------------------
// The orbiting view (overview and close-ups): kept within reach of the layout and out of solid
// things, moved by keys and zoomed by the wheel.
// ---------------------------------------------------------------------------

const CAMERA_CLEARANCE = 2.46;

/** How far from the ring's centre the focus may go: the layout, the tunnel included, and a margin. */
const focusReach = () => Math.max(state.radius * 2, ...scenery.fitPoints.map((f) => Math.hypot(f.x, f.z))) + 20.5;

/**
 * Keep the focus point on the hill's smooth surface within reach of the layout (the tunnel included), and the
 * camera above the terrain. Each correction moves camera and focus together, so the view slides
 * rather than turns.
 */
function clampCamera(): void {
  const t = controls.target;
  const p = camera.position;
  const was = t.clone();
  const maxR = focusReach();
  const r = Math.hypot(t.x, t.z);
  if (r > maxR) t.multiplyScalar(maxR / r);
  t.y = scenery.focusHeight(t.x); // (smooth: the ground itself steps at the cutting's sides and the portal wall)
  p.add(t.clone().sub(was));
  const lift = scenery.groundHeight(p.x, p.z) + CAMERA_CLEARANCE - p.y;
  if (lift > 0) {
    p.y += lift;
    t.y += lift;
  }
  // Manual moves only, not flights or the driver's view
  if (!view.flight && view.mode !== 'driver') keepCameraOutside();
}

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
      for (const t of scenery.treeGrid.get(`${cx + i},${cz + j}`) ?? []) {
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
controls.addEventListener('start', () => {
  view.userMoved = true;
  view.flight = null; // grabbing the view cancels any camera flight
});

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
/** The move keys held (by code), each with its move and sign (walking on the platform reads them too). */
export const held = new Map<string, [keyof typeof keyMove, number]>();
/** How fast, by the modifier keys held: Shift faster, Alt slower. */
export const keys = { speed: 1 };
const speedOf = (e: KeyboardEvent) => (e.shiftKey ? 3 : 1) * (e.altKey ? 0.25 : 1);
export const panelFocused = () => !!document.activeElement?.closest('.hud');
addEventListener('keydown', (e) => {
  keys.speed = speedOf(e);
  if (e.ctrlKey || e.metaKey || panelFocused() || view.mode === 'driver') return;
  if (e.code === 'Home') return resetCamera();
  const k = KEYS[e.code];
  if (!k) return;
  e.preventDefault();
  held.set(e.code, k);
  view.userMoved = true;
  view.flight = null;
}, { signal: moduleListeners.signal });
addEventListener('keyup', (e) => {
  keys.speed = speedOf(e);
  held.delete(e.code);
}, { signal: moduleListeners.signal });
addEventListener('blur', () => held.clear(), { signal: moduleListeners.signal });
addEventListener('focusin', () => panelFocused() && held.clear(), { signal: moduleListeners.signal });

/** Move the view by the held keys, over dt seconds; speeds scale with how far back the camera is. */
export function moveByKeys(dt: number): void {
  if (!held.size) return;
  for (const k of Object.keys(keyMove) as (keyof typeof keyMove)[]) keyMove[k] = 0;
  for (const [k, sign] of held.values()) keyMove[k] += sign;
  const rate = dt * keys.speed;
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
 * (The driver's view and walking on the platform zoom by their field of view: see firstPerson.ts.)
 */
const zoomRay = new THREE.Raycaster();
zoomRay.camera = camera;
renderer.domElement.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (view.mode === 'driver' || walking()) return;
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
    if (cam.y < scenery.groundHeight(cam.x, cam.z) + CAMERA_CLEARANCE || look.y > -1e-3) return null;
    // the focus: where the line of sight meets its surface (a few steps, as its height depends on x)
    let d = p.distanceTo(t) * k;
    for (let i = 0; i < 4; i++) d = (scenery.focusHeight(cam.x + look.x * d) - cam.y) / look.y;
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
  view.userMoved = true;
  view.flight = null;
  controls.update();
}, { passive: false, signal: moduleListeners.signal });
