import * as THREE from 'three';
import { TAU } from './util';
import { camera, groundMat, hemi, scene, sun } from './scene';
import { forestLeafTiles } from './forest';
import { scenery } from './cameraState';

// Weather (?weather=snow|rain, or the Environment radio buttons). Snow: white
// ground, snow on the trees and roofs, an overcast sky and snow falling round the
// camera. Rain: a dull grey sky, dark wet grass and rain streaks.
export type Weather = 'clear' | 'snow' | 'rain';
export const parseWeather = (v: string | null): Weather => (v === 'snow' || v === 'rain' ? v : 'clear');
export let weather = parseWeather(new URLSearchParams(location.search).get('weather'));
export function setWeather(v: typeof weather): void {
  weather = v;
}
const LOOK: Record<Weather, { sky: number; ground: number; hemiGround: number; hemi: number; sun: number }> = {
  clear: { sky: 0xbfe3ff, ground: 0x7cc56b, hemiGround: 0x5a7d3a, hemi: 1.4, sun: 2.4 },
  snow: { sky: 0xd5dce3, ground: 0xe9eef3, hemiGround: 0xc9d2da, hemi: 1.5, sun: 1.5 },
  rain: { sky: 0x9fa9b3, ground: 0x5a8f4e, hemiGround: 0x46603a, hemi: 1.25, sun: 0.9 },
};
const FROST = new THREE.Color(0xdfe7ec);

/** Shows the current weather: colours, lights, snow-only objects, what's falling. */
export function showWeather(): void {
  const snowOn = weather === 'snow';
  const look = LOOK[weather];
  (scene.background as THREE.Color).setHex(look.sky);
  scene.fog!.color.setHex(look.sky);
  groundMat.color.setHex(look.ground);
  hemi.groundColor.setHex(look.hemiGround);
  hemi.intensity = look.hemi;
  sun.intensity = look.sun;
  scene.traverse((o) => {
    if (o.userData.snowOnly) o.visible = snowOn;
  });
  {
    const c = new THREE.Color();
    for (const t of forestLeafTiles) {
      t.colors.forEach((leaf, i) => t.mesh.setColorAt(i, snowOn ? c.copy(leaf).lerp(FROST, 0.3) : leaf));
      t.mesh.instanceColor!.needsUpdate = true;
    }
  }
  snowfall.visible = snowOn;
  rainfall.visible = weather === 'rain';
}

/**
 * Falling snow: flakes in a box that moves with the camera, wrapping round its edges. (Rain and
 * snow alike: none below the ground's surface, the hill's over the tunnel included, so none falls
 * in the bore.)
 */
const FLAKES = 14000;
const SNOW_BOX = { w: 60, h: 36 };
const flakeBase = new Float32Array(FLAKES * 3);
const flakePhase = new Float32Array(FLAKES);
for (let i = 0; i < FLAKES; i++) {
  flakeBase[i * 3] = Math.random() * SNOW_BOX.w;
  flakeBase[i * 3 + 1] = Math.random() * SNOW_BOX.h;
  flakeBase[i * 3 + 2] = Math.random() * SNOW_BOX.w;
  flakePhase[i] = Math.random() * TAU;
}
const snowfall = new THREE.Points(
  new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(FLAKES * 3), 3)),
  new THREE.PointsMaterial({
    size: 0.32,
    map: (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 32;
      const ctx = c.getContext('2d')!;
      const grad = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.5, 'rgba(255,255,255,0.8)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 32, 32);
      return new THREE.CanvasTexture(c);
    })(),
    transparent: true,
    depthWrite: false,
  }),
);
snowfall.frustumCulled = false;
snowfall.renderOrder = 10;
scene.add(snowfall);
let snowTime = 0;

/** Rain: short streaks (line segments) falling fast and slightly slanted, in a box round the camera. */
const DROPS = 10000;
const RAIN_BOX = { w: 44, h: 26 };
const DROP_LEN = 0.8;
const dropBase = new Float32Array(DROPS * 3);
for (let i = 0; i < DROPS * 3; i++) dropBase[i] = Math.random() * (i % 3 === 1 ? RAIN_BOX.h : RAIN_BOX.w);
const rainfall = new THREE.LineSegments(
  new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(DROPS * 6), 3)),
  new THREE.LineBasicMaterial({ color: 0xd8e2ea, transparent: true, opacity: 0.35, depthWrite: false }),
);
rainfall.frustumCulled = false;
rainfall.renderOrder = 10;
scene.add(rainfall);
const RAIN_VEL = new THREE.Vector3(1.2, -11, 0.6); // m/s
const rainDir = RAIN_VEL.clone().normalize().multiplyScalar(DROP_LEN);

export function updateRainfall(dt: number): void {
  if (weather !== 'rain') return;
  snowTime += dt;
  const arr = (rainfall.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
  const cam = camera.position;
  const { w, h } = RAIN_BOX;
  const wrap = (v: number, size: number) => ((v % size) + size) % size;
  for (let i = 0; i < DROPS; i++) {
    const x = cam.x - w / 2 + wrap(dropBase[i * 3] + RAIN_VEL.x * snowTime - cam.x, w);
    const y = cam.y - h / 2 + wrap(dropBase[i * 3 + 1] + RAIN_VEL.y * snowTime - cam.y, h);
    const z = cam.z - w / 2 + wrap(dropBase[i * 3 + 2] + RAIN_VEL.z * snowTime - cam.z, w);
    // (its bottom underground: none, a streak of no length)
    if (y < scenery.groundHeight(x, z)) arr.set([x, y, z, x, y, z], i * 6);
    else arr.set([x, y, z, x - rainDir.x, y - rainDir.y, z - rainDir.z], i * 6);
  }
  rainfall.geometry.getAttribute('position').needsUpdate = true;
}

export function updateSnowfall(dt: number): void {
  if (weather !== 'snow') return;
  snowTime += dt;
  const pos = snowfall.geometry.getAttribute('position') as THREE.BufferAttribute;
  const arr = pos.array as Float32Array;
  const cam = camera.position;
  const { w, h } = SNOW_BOX;
  const wrap = (v: number, size: number) => ((v % size) + size) % size;
  const fall = snowTime * 1.1; // m/s
  const drift = snowTime * 0.4; // a light breeze
  for (let i = 0; i < FLAKES; i++) {
    const ph = flakePhase[i];
    const sway = Math.sin(snowTime * 0.9 + ph) * 0.6;
    arr[i * 3] = cam.x - w / 2 + wrap(flakeBase[i * 3] + drift + sway - cam.x, w);
    arr[i * 3 + 1] = cam.y - h / 2 + wrap(flakeBase[i * 3 + 1] - fall * (0.8 + 0.4 * ((ph * 7) % 1)) - cam.y, h);
    arr[i * 3 + 2] = cam.z - w / 2 + wrap(flakeBase[i * 3 + 2] + Math.cos(snowTime * 0.7 + ph) * 0.6 - cam.z, w);
    // (underground: none, sent far below)
    if (arr[i * 3 + 1] < scenery.groundHeight(arr[i * 3], arr[i * 3 + 2])) arr[i * 3 + 1] = -1e5;
  }
  pos.needsUpdate = true;
}
