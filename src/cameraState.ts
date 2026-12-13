import * as THREE from 'three';
import { camera, moduleListeners, REVERSED, viewWidth } from './scene';

// ---------------------------------------------------------------------------
// What the camera modules share: which view is showing and what it's doing, what the layout
// tells them about the ground, and the screen's safe area.
// ---------------------------------------------------------------------------

/**
 * Camera view (?view=): 'aerial' (the overview, flying in to a close-up on arrival),
 * 'platform' (down on the picked station's platform for the arrival: see platformView)
 * or 'driver' (riding just in front of the driver's window, facing forward).
 */
export type CameraView = 'aerial' | 'platform' | 'driver';
export const parseCameraView = (v: string | null): CameraView => (v === 'platform' || v === 'driver' ? v : 'aerial');

interface Flight {
  fromPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toPos: THREE.Vector3;
  toTarget: THREE.Vector3;
  t: number;
  duration: number;
}

export const view = {
  mode: parseCameraView(new URLSearchParams(location.search).get('view')),
  /** The camera flight under way, if any. */
  flight: null as Flight | null,
  /** Called once when a camera flight lands (used by the recording). */
  onFlightLanded: null as (() => void) | null,
  /** True while showing (or flying to) a station close-up; departure flies back out. */
  inStation: false,
  /** Whether the view has been moved by hand since it was last put back (resize then leaves it). */
  userMoved: false,
  /** Escape pressed while a flight is under way: it lands this frame. */
  skipRequested: false,
  /** (dev: ?camera=) The overview's field of view as the query gave it, until the view is put back. */
  fov: null as number | null,
};

/** Standing on the platform, walking about (see walkView): the platform view, arrived. */
export const walking = () => view.mode === 'platform' && view.inStation && !view.flight;

/** Trees, as upright cylinders (set by makeForest): position, radius and top. */
type TreeCollider = { x: number; z: number; r: number; top: number };
export const TREE_CELL = 10;

/** What the current layout tells the camera (set by buildWorld and makeForest). */
export const scenery = {
  /** The ground's height, and the smooth surface the focus follows. */
  groundHeight: (() => 0) as (x: number, z: number) => number,
  focusHeight: (() => 0) as (x: number) => number,
  /** Points that must be on screen in the default view. */
  fitPoints: [] as THREE.Vector3[],
  /** The trees, bucketed by TREE_CELL-sized squares of ground so a check looks at only a handful. */
  treeGrid: new Map<string, TreeCollider[]>(),
  /** The fog's distances for the current ring, before allowing for how far back the camera is. */
  fogBase: { near: 102.5, far: 266.5 },
};

/** The other views' field of view (the driver's starts the same). */
export const BASE_FOV = camera.fov;
/** Sets the camera's field of view, if it isn't already. */
export function useFov(fov: number): void {
  if (camera.fov === fov) return;
  camera.fov = fov;
  camera.updateProjectionMatrix();
}

export const easeInOut = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2);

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
export function centreOnSafeArea(): void {
  const { l, r, t, b } = safeInsets();
  const w = viewWidth();
  const h = innerHeight;
  if (!l && !r && !t && !b) camera.clearViewOffset();
  else camera.setViewOffset(w + Math.abs(l - r), h + Math.abs(t - b), r > l ? r - l : 0, b > t ? b - t : 0, w, h);
  camera.updateProjectionMatrix();
}
/** Whether a projected point (normalised device coordinates) lies in the safe area, within the given fraction of it. */
export function inSafeArea(p: THREE.Vector3, margin: number): boolean {
  const { l, r, t, b } = safeInsets();
  const x0 = -1 + (2 * l) / viewWidth();
  const x1 = 1 - (2 * r) / viewWidth();
  const y0 = -1 + (2 * b) / innerHeight;
  const y1 = 1 - (2 * t) / innerHeight;
  const sx = ((x1 - x0) / 2) * (1 - margin);
  const sy = ((y1 - y0) / 2) * (1 - margin);
  return p.z < 1 && p.x >= x0 + sx && p.x <= x1 - sx && p.y >= y0 + sy && p.y <= y1 - sy;
}
