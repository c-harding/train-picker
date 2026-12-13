import * as THREE from 'three';
import { TAU } from './util';
import { camera, groundMat, hemi, scene, sun } from './scene';
import { forestLeafTiles } from './forest';
import { scenery } from './cameraState';
import { setFogGlow, setSunSpread } from './tunnelLight';

// Weather (?weather=snow|rain|dusk, or the Environment radio buttons). Snow: white
// ground, snow on the trees and roofs, an overcast sky and snow falling round the
// camera. Rain: a dull grey sky, dark wet grass and rain streaks. Dusk: clear, the sun
// just over the horizon, an orange sky going deep blue overhead, the light dim and warm,
// so lamps (the train's too) show.
export type Weather = 'clear' | 'snow' | 'rain' | 'dusk';
export const parseWeather = (v: string | null): Weather => (v === 'snow' || v === 'rain' || v === 'dusk' ? v : 'clear');
export let weather = parseWeather(new URLSearchParams(location.search).get('weather'));
export function setWeather(v: typeof weather): void {
  weather = v;
}
/** Each weather's sky (and fog: at dusk, the horizon's colour), ground, sky light (its colour from overhead and from the ground, its strength) and sun (colour, strength). */
const LOOK: Record<Weather, { sky: number; ground: number; hemiSky: number; hemiGround: number; hemi: number; sunColor: number; sun: number }> = {
  clear: { sky: 0xbfe3ff, ground: 0x7cc56b, hemiSky: 0xffffff, hemiGround: 0x5a7d3a, hemi: 1.4, sunColor: 0xfff4e0, sun: 2.4 },
  // (overcast: a cool, weak sun, most of the light from the whole sky, so the snow stays as blue-grey as the
  // sky; the snow, white and lit by all of the sky, throwing back nearly as much as the sky gives, so what
  // faces down (the tunnel's roof by its mouth, under the arch) isn't left dark)
  snow: { sky: 0xd5dce3, ground: 0xe9eef3, hemiSky: 0xf4f8ff, hemiGround: 0xe9eef3, hemi: 2.1, sunColor: 0xeef3ff, sun: 0.8 },
  rain: { sky: 0x9fa9b3, ground: 0x5a8f4e, hemiSky: 0xffffff, hemiGround: 0x46603a, hemi: 1.25, sunColor: 0xfff4e0, sun: 0.9 },
  dusk: { sky: 0x8a7186, ground: 0x7cc56b, hemiSky: 0x8a86b0, hemiGround: 0x3a3a2c, hemi: 0.45, sunColor: 0xff8040, sun: 0.7 },
};
/** The sun by day (as the scene sets it), and at dusk: as far off the same way round, a few degrees up. */
const DAY_SUN = sun.position.clone();
const DUSK_SUN = (() => {
  const flat = new THREE.Vector3(DAY_SUN.x, 0, DAY_SUN.z).normalize();
  const up = THREE.MathUtils.degToRad(5);
  return flat.multiplyScalar(Math.cos(up)).setY(Math.sin(up)).multiplyScalar(DAY_SUN.length());
})();
/**
 * The dusk horizon (the fog's too: see setFogGlow): dusky mauve (LOOK's sky) away from the sun,
 * drawn towards orange round towards it, and yellow just round the sun itself.
 */
const DUSK_GLOW = new THREE.Color(0xf0a060);
const DUSK_GLOW_STRENGTH = 1;
const SUN_GLOW = new THREE.Color(0xffd27a);
const SUN_GLOW_STRENGTH = 0.7;
/**
 * The dusk sky, all round the view (equirectangular: across, the way round from +x; down, from
 * straight up to straight down): orange at the horizon, brightest and yellowest towards the sun,
 * going through pink to deep blue overhead; below the horizon, its colour (the ground hides it).
 */
const duskSky = (() => {
  const [W, H] = [512, 256];
  const c = Object.assign(document.createElement('canvas'), { width: W, height: H });
  const g = c.getContext('2d')!;
  const img = g.createImageData(W, H);
  const sunAz = Math.atan2(DUSK_SUN.z, DUSK_SUN.x);
  // (mixed as sRGB, as the fog mixes its colours: see setFogGlow; the canvas read as sRGB too)
  const srgb = (c: THREE.Color | number) => {
    const o = { r: 0, g: 0, b: 0 };
    (typeof c === 'number' ? new THREE.Color(c) : c).getRGB(o, THREE.SRGBColorSpace);
    return [o.r, o.g, o.b];
  };
  const mix = (p: number[], q: number[], t: number) => p.map((v, i) => v + (q[i] - v) * t);
  // (above the horizon's colour: pink, then violet, then deep blue overhead)
  const stops: [number, number[]][] = [
    [0, []],
    [0.15, srgb(0xb07c8c)],
    [0.4, srgb(0x6a66a0)],
    [1, srgb(0x2c3566)],
  ];
  const [away, glow, sunGlow] = [srgb(LOOK.dusk.sky), srgb(DUSK_GLOW), srgb(SUN_GLOW)];
  for (let y = 0; y < H; y++) {
    // (how high: 1 straight up, 0 at the horizon, below it as at it)
    const up = Math.max(0, Math.cos((y / (H - 1)) * Math.PI));
    let k = 1;
    while (k < stops.length - 1 && up > stops[k][0]) k++;
    for (let x = 0; x < W; x++) {
      // (round the way three samples it: atan(dir.z, dir.x))
      const az = (x / W) * 2 * Math.PI - Math.PI;
      const toSun = Math.max(0, Math.cos(az - sunAz));
      stops[0][1] = mix(away, glow, DUSK_GLOW_STRENGTH * toSun * toSun);
      const [[u0, c0], [u1, c1]] = [stops[k - 1], stops[k]];
      let col = mix(c0, c1, THREE.MathUtils.clamp((up - u0) / (u1 - u0), 0, 1));
      // (the glow just round the sun, low down)
      col = mix(col, sunGlow, SUN_GLOW_STRENGTH * toSun ** 16 * Math.max(0, 1 - up / 0.25));
      const i = (y * W + x) * 4;
      [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]] = [col[0] * 255, col[1] * 255, col[2] * 255, 255];
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
})();
const plainSky = scene.background as THREE.Color;
const FROST = new THREE.Color(0xdfe7ec);

/** Shows the current weather: colours, lights, snow-only objects, what's falling. */
export function showWeather(): void {
  const snowOn = weather === 'snow';
  const look = LOOK[weather];
  const dusk = weather === 'dusk';
  scene.background = dusk ? duskSky : plainSky.setHex(look.sky);
  scene.fog!.color.setHex(look.sky);
  groundMat.color.setHex(look.ground);
  hemi.color.setHex(look.hemiSky);
  hemi.groundColor.setHex(look.hemiGround);
  hemi.intensity = look.hemi;
  sun.color.setHex(look.sunColor);
  sun.intensity = look.sun;
  sun.position.copy(dusk ? DUSK_SUN : DAY_SUN);
  // (the sun's disc in a clear sky or at dusk; through cloud its light comes from much of the sky)
  setSunSpread(weather === 'snow' || weather === 'rain' ? 0.35 : 0.01);
  setFogGlow(dusk ? { color: DUSK_GLOW, strength: DUSK_GLOW_STRENGTH, sunColor: SUN_GLOW, sunStrength: SUN_GLOW_STRENGTH, sun: DUSK_SUN } : null);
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
// (three sizes points by distance alone, so zooming in or out left the flakes the same size on screen
// while everything else grew or shrank: their size scaled by the field of view too, as at 45° before)
{
  const m = snowfall.material as THREE.PointsMaterial;
  const before = m.onBeforeCompile.bind(m);
  const AT_45 = 1 / Math.tan(THREE.MathUtils.degToRad(45 / 2));
  m.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    const from = 'if ( isPerspective ) gl_PointSize *= ( scale / - mvPosition.z );';
    if (!shader.vertexShader.includes(from)) throw new Error('snowfall: points_vert has changed');
    shader.vertexShader = shader.vertexShader.replace(from, `if ( isPerspective ) gl_PointSize *= ( scale / - mvPosition.z ) * projectionMatrix[ 1 ][ 1 ] / ${AT_45.toFixed(6)};`);
  };
}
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
