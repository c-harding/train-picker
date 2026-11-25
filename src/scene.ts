import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mat, shared } from './util';

export const renderer = new THREE.WebGLRenderer({ antialias: true });
/** Width kept clear at the window's right for the driving controls (the scene draws in the rest). */
let reservedRight = 0;
export const viewWidth = () => innerWidth - reservedRight;
export function setReservedRight(px: number): void {
  reservedRight = px;
  dispatchEvent(new Event('resize'));
}
/**
 * Draw at the display's pixel density (2× on Retina screens, 3× on most phones), and
 * follow it when the window moves to a screen with another density or the page is zoomed.
 */
function matchPixelRatio(): void {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 3));
  renderer.setSize(viewWidth(), innerHeight);
  const query = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
  query.addEventListener('change', matchPixelRatio, { once: true });
}
matchPixelRatio();
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.getElementById('app')!.appendChild(renderer.domElement);

export const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbfe3ff);
scene.fog = new THREE.Fog(0xbfe3ff, 102.5, 266.5);

/** The camera's usual near plane. */
export const CAMERA_NEAR = 1.025;
export const camera = new THREE.PerspectiveCamera(45, viewWidth() / innerHeight, CAMERA_NEAR, 820);
export function setCameraNear(near: number): void {
  if (camera.near === near) return;
  camera.near = near;
  camera.updateProjectionMatrix();
}
export const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.47;
controls.minDistance = 10.25;
// Pan across the ground rather than in screen space, so panning never drags the
// view's focus point up or down into the ground.
controls.screenSpacePanning = false;
controls.enableZoom = false; // (scrolling zooms about the point under the cursor: see camera.ts)

export const hemi = new THREE.HemisphereLight(0xffffff, 0x5a7d3a, 1.4);
scene.add(hemi);
export const sun = new THREE.DirectionalLight(0xfff4e0, 2.4);
sun.position.set(36.9, 61.5, 24.6);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.041;
scene.add(sun);

export const groundMat = shared(mat(0x7cc56b, { roughness: 1 }));
/** Lying snow (roofs, tree caps). */
export const snowWhite = shared(mat(0xf4f7fa, { roughness: 0.9 }));

/** Removes the app's window listeners when the dev server hot-swaps it. */
export const moduleListeners = new AbortController();

/**
 * Dev only (?still), for scripted screenshots: the train standing at the home station from the start,
 * time frozen, every run and camera flight over at once, and a frame drawn only when something changed.
 */
export const STILL = import.meta.env.DEV && new URLSearchParams(location.search).has('still');
let drawUntil = 0;
/** Still mode: keep drawing for the next half second (the scene or the page changed). */
export function redraw(): void {
  drawUntil = performance.now() + 500;
}
if (STILL) {
  for (const type of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'change', 'resize']) addEventListener(type, redraw, { capture: true, signal: moduleListeners.signal });
  document.fonts.addEventListener('loadingdone', redraw);
}
const lastView: number[] = [];
/** Whether to draw this frame: always, except in still mode when neither the camera nor `extra` has changed. */
export function frameWanted(cam: THREE.PerspectiveCamera | THREE.OrthographicCamera, extra = 0): boolean {
  if (!STILL) return true;
  const view = [...cam.position.toArray(), ...cam.quaternion.toArray(), cam.projectionMatrix.elements[0], cam.projectionMatrix.elements[5], extra];
  const changed = view.some((v, i) => v !== lastView[i]);
  lastView.splice(0, lastView.length, ...view);
  return changed || performance.now() < drawUntil;
}
