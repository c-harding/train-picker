import * as THREE from 'three';
import { TAU } from './util';
import type { TrainParts } from './trains/train';
import { LEAD_BED_TOP, tunnelMouthX } from './layout';
import { hemi, scene, STILL, sun } from './scene';
import { PUFF_EXTENT, smokeTexture } from './smokeTexture';

interface Particle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  life: number;
  max: number;
}

const PUFF_TEXTURES = [1, 2, 3, 4].map((seed) => smokeTexture(seed));
/** Sprite size (m) when a puff leaves the chimney, and when it has fully spread. */
const PUFF_SIZE = [0.8, 3.8] as const;
/**
 * A standing locomotive's thin, steady wisp from the fire's draught: puffs per second, their size and
 * density relative to a working puff, rise (m/s) and life (s); thin smoke disperses sooner.
 */
const IDLE = { rate: 6, size: 0.55, density: 0.3, rise: 0.9, life: 1.4 };
/** How long (s) a working puff lasts before it has dispersed, at low speed. */
const WORKING_LIFE = 2.0;
/** Speed (m/s) by which the wisp has become the full working exhaust. */
const WORKING_SPEED = 2;
/** The most track (m) between puffs, so that neighbouring new puffs overlap. */
const MAX_GAP = PUFF_SIZE[0] / 2;
/** Speed (m/s) at which a puff lives half as long and rises half as fast: a fast train's plume lies low and short. */
const PLUME_FLATTEN_SPEED = 15;
/** A chimney moving further than this (m) in one frame has jumped (a skip), and leaves no trail. */
const JUMP = 30;
const PUFF_FADE_IN = 0.08;
/** How quickly a puff's rise slows (per second). */
const PUFF_DRAG = 0.9;
const WIND = new THREE.Vector3(0.35, 0, 0.5);
const FULL_LIGHT = hemi.intensity + sun.intensity;

interface Puff {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  spin: number;
  life: number;
  max: number;
  size: number;
  density: number;
}

const puffs: Puff[] = Array.from({ length: 400 }, (_, i) => {
  const material = new THREE.SpriteMaterial({ map: PUFF_TEXTURES[i % PUFF_TEXTURES.length], transparent: true, opacity: 0, depthWrite: false });
  const sprite = new THREE.Sprite(material);
  sprite.name = 'puff';
  sprite.visible = false;
  scene.add(sprite);
  return { sprite, vel: new THREE.Vector3(), spin: 0, life: 0, max: 1, size: 1, density: 1 };
});
const chimneyState = new WeakMap<THREE.Object3D, { due: number; last: THREE.Vector3 }>();
const tipNow = new THREE.Vector3();

/**
 * Puffs of smoke from every chimney of the train (see Car.smokeFrom): a thin wisp when standing,
 * four beats per turn of the driving wheels when working, and close enough together at speed to merge into one plume.
 */
export function updateSteam(dt: number, parts: TrainParts): void {
  for (const { tip, beatLength } of parts.cars.flatMap((c) => c.smokeFrom ?? [])) {
    tip.getWorldPosition(tipNow);
    const state = chimneyState.get(tip) ?? { due: 0, last: tipNow.clone() };
    chimneyState.set(tip, state);
    let moved = tipNow.distanceTo(state.last);
    if (moved > JUMP) {
      state.last.copy(tipNow);
      moved = 0;
    }
    const speed = dt > 0 ? moved / dt : 0;
    const work = Math.min(1, speed / WORKING_SPEED);
    state.due += Math.max(dt * IDLE.rate * (1 - work), moved / beatLength, moved / MAX_GAP);
    const count = Math.floor(state.due);
    state.due -= count;
    const slow = 1 / (1 + speed / PLUME_FLATTEN_SPEED);
    for (let i = 0; i < count; i++) {
      const p = puffs.find((q) => q.life <= 0);
      if (!p) break;
      p.sprite.position.lerpVectors(state.last, tipNow, (i + 1) / count);
      p.size = THREE.MathUtils.lerp(IDLE.size, 1, work);
      p.density = THREE.MathUtils.lerp(IDLE.density, 1, work);
      p.sprite.position.y += (p.size * PUFF_SIZE[0] / 2) * PUFF_EXTENT; // its bottom edge at the chimney's top
      if (p.sprite.position.x < tunnelMouthX - 1.23) continue; // still in the tunnel
      p.vel.set((Math.random() - 0.5) * 0.615, THREE.MathUtils.lerp(IDLE.rise, 2.255 + Math.random() * 1.025, work) * slow, (Math.random() - 0.5) * 0.615);
      p.life = p.max = THREE.MathUtils.lerp(IDLE.life, WORKING_LIFE, work) * (1 + Math.random() * 0.5) * slow;
      p.spin = (Math.random() - 0.5) * 0.8;
      p.sprite.material.rotation = Math.random() * TAU;
      p.sprite.visible = true;
    }
    state.last.copy(tipNow);
  }
  const light = THREE.MathUtils.clamp((hemi.intensity + sun.intensity) / FULL_LIGHT, 0, 1);
  for (const p of puffs) {
    if (p.life <= 0) continue;
    p.life -= dt;
    const k = 1 - p.life / p.max;
    p.vel.y *= Math.exp(-PUFF_DRAG * dt);
    p.sprite.position.addScaledVector(p.vel, dt).addScaledVector(WIND, dt * k);
    p.sprite.scale.setScalar(p.size * (PUFF_SIZE[0] + (PUFF_SIZE[1] - PUFF_SIZE[0]) * k ** 0.7));
    const m = p.sprite.material;
    m.rotation += p.spin * dt;
    m.opacity = 0.9 * p.density * Math.min(1, k / PUFF_FADE_IN) * (1 - k) ** 0.8;
    m.color.setScalar((0.82 + 0.18 * k) * (0.6 + 0.4 * light));
    if (p.life <= 0) p.sprite.visible = false;
  }
}

const confettiGeo = new THREE.PlaneGeometry(0.246, 0.451);
const confettiColors = [0xe74c3c, 0xf1c40f, 0x2ecc71, 0x3498db, 0x9b59b6, 0xff7eb6];
const confetti: Particle[] = Array.from({ length: 220 }, (_, i) => {
  const m = new THREE.Mesh(
    confettiGeo,
    new THREE.MeshBasicMaterial({ color: confettiColors[i % confettiColors.length], side: THREE.DoubleSide, transparent: true }),
  );
  m.visible = false;
  scene.add(m);
  return { mesh: m, vel: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0, max: 1 };
});

export function burstConfetti(at: THREE.Vector3): void {
  if (STILL) return; // time is frozen: it would hang in the air
  for (const p of confetti) {
    p.mesh.position.copy(at).add(new THREE.Vector3((Math.random() - 0.5) * 1.23, 0, (Math.random() - 0.5) * 1.23));
    const a = Math.random() * TAU;
    const s = 2.05 + Math.random() * 7.175;
    p.vel.set(Math.cos(a) * s, 8.2 + Math.random() * 10.25, Math.sin(a) * s);
    p.spin.set(Math.random() * 10, Math.random() * 10, Math.random() * 10);
    p.life = p.max = 3 + Math.random() * 2;
    p.mesh.visible = true;
  }
}

export function updateConfetti(dt: number): void {
  for (const p of confetti) {
    if (p.life <= 0) continue;
    p.life -= dt;
    const pos = p.mesh.position;
    if (pos.y > LEAD_BED_TOP) {
      p.vel.y -= 14.35 * dt;
      p.vel.multiplyScalar(1 - 1.2 * dt);
      pos.addScaledVector(p.vel, dt);
      p.mesh.rotation.x += p.spin.x * dt;
      p.mesh.rotation.y += p.spin.y * dt;
      p.mesh.rotation.z += p.spin.z * dt;
    } else {
      pos.y = LEAD_BED_TOP;
      p.mesh.rotation.set(-Math.PI / 2, 0, p.mesh.rotation.z);
    }
    (p.mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(1, p.life);
    if (p.life <= 0) p.mesh.visible = false;
  }
}
